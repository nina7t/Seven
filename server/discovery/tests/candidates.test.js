const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeCandidate, dedupeCandidates, lastfmSimilarTracks, similarArtistsTopTracks, fetchMoreCandidates } = require('../candidates');
const lastfm = require('../providers/lastfm');
const deezer = require('../providers/deezer');

describe('normalizeCandidate', () => {
  test('normalise les champs principaux', () => {
    const c = normalizeCandidate({
      title: '  Around the World  ',
      artist: 'Daft Punk ',
      source: 'lastfm',
      rank: 3,
      match: 0.5
    });
    assert.equal(c.title, 'Around the World');
    assert.equal(c.artist, 'Daft Punk');
    assert.equal(c.rank, 3);
    assert.equal(c.match, 0.5);
    assert.equal(c.sources[0], 'lastfm');
    assert.ok(c.normalizedKey);
  });
});

describe('dedupeCandidates', () => {
  test('fusionne les doublons par clé normalisée', () => {
    const a = normalizeCandidate({ title: 'Harder Better Faster Stronger', artist: 'Daft Punk', source: 'lastfm', rank: 1 });
    const b = normalizeCandidate({ title: 'Harder, Better, Faster, Stronger', artist: 'Daft Punk', source: 'deezer', rank: 2, ids: { deezer: '123' } });
    const c = normalizeCandidate({ title: 'One More Time', artist: 'Daft Punk', source: 'lastfm', rank: 5 });
    const result = dedupeCandidates([a, b, c]);
    assert.equal(result.length, 2);
    const merged = result.find(t => t.title === 'Harder Better Faster Stronger');
    assert.ok(merged.sources.includes('lastfm'));
    assert.ok(merged.sources.includes('deezer'));
    assert.equal(merged.ids.deezer, '123');
  });
});

describe('lastfmSimilarTracks safeCall', () => {
  test('conserve la provenance titre à la fusion avec un top artiste', async () => {
    const originals = { isConfigured: lastfm.isConfigured, getSimilarTracks: lastfm.getSimilarTracks };
    try {
      lastfm.isConfigured = () => true;
      lastfm.getSimilarTracks = async (artist, title, limit) => {
        assert.ok(limit >= 100);
        return [{ title: 'Glory Box', artist: 'Portishead', match: 0.7, rank: 4, source: 'lastfm' }];
      };
      const [direct] = await lastfmSimilarTracks({ artist: 'Massive Attack', title: 'Teardrop' });
      const [merged] = dedupeCandidates([direct, normalizeCandidate({ title: direct.title, artist: direct.artist, source: 'deezer', rank: 1, rawScores: { artistRelated: 1 } })]);
      assert.equal(merged.rawScores.trackSimilar, 1);
      assert.equal(merged.rawScores.artistRelated, 1);
      assert.equal(merged.match, 0.7);
    } finally { Object.assign(lastfm, originals); }
  });

  test('ne plante pas si Last.fm échoue', async () => {
    const originals = {
      isConfigured: lastfm.isConfigured,
      getSimilarTracks: lastfm.getSimilarTracks
    };
    try {
      lastfm.isConfigured = () => true;
      lastfm.getSimilarTracks = () => Promise.reject(new Error('Last.fm down'));
      const result = await lastfmSimilarTracks({ artist: 'Daft Punk', title: 'One More Time' });
      assert.deepEqual(result, []);
    } finally {
      Object.assign(lastfm, originals);
    }
  });
});

describe('réapprovisionnement ancré au titre', () => {
  test('ne cherche jamais les voisins des artistes découverts dans les lots précédents', async () => {
    const originals = { isConfigured: lastfm.isConfigured, getSimilarTracks: lastfm.getSimilarTracks,
      fetchSimilarArtists: lastfm.fetchSimilarArtists, getTopTracks: lastfm.getTopTracks, getTopTracksByTag: lastfm.getTopTracksByTag };
    const originalDeezer = { fetchSimilarArtistsById: deezer.fetchSimilarArtistsById, fetchTopTracks: deezer.fetchTopTracks };
    const calls = [];
    try {
      lastfm.isConfigured = () => true;
      lastfm.getSimilarTracks = async (artist, title) => {
        calls.push([artist, title]);
        return [{ title: 'Glory Box', artist: 'Portishead', match: 0.7, rank: 1, source: 'lastfm' }];
      };
      lastfm.fetchSimilarArtists = async artist => { assert.equal(artist, 'Massive Attack'); return []; };
      lastfm.getTopTracks = async () => [];
      lastfm.getTopTracksByTag = async () => [];
      deezer.fetchSimilarArtistsById = async () => [];
      deezer.fetchTopTracks = async () => [];
      const seed = { artist: 'Massive Attack', title: 'Teardrop', tags: [], ids: { artistDeezer: '1' } };
      const result = await fetchMoreCandidates(seed, { artists: ['Unrelated artist'], excludeKeys: ['portishead|glorybox'] });
      assert.deepEqual(calls, [['Massive Attack', 'Teardrop']]);
      assert.deepEqual(result, []);
      assert.equal(seed.trackSimilarityAvailable, true);
    } finally {
      Object.assign(lastfm, originals);
      Object.assign(deezer, originalDeezer);
    }
  });
});

describe('similarArtistsTopTracks Deezer artistId', () => {
  test('appelle /artist/{artistId}/related avec le vrai id artiste, pas le trackId', async () => {
    const calledIds = [];
    const originals = {
      fetchSimilarArtistsById: deezer.fetchSimilarArtistsById,
      fetchSimilarArtists: deezer.fetchSimilarArtists,
      fetchTopTracks: deezer.fetchTopTracks
    };
    try {
      deezer.fetchSimilarArtistsById = async (id) => {
        calledIds.push(id);
        return [{ name: 'Justice', ids: { deezer: '99' } }];
      };
      deezer.fetchSimilarArtists = async () => {
        throw new Error('fallback should not be used when artistId exists');
      };
      deezer.fetchTopTracks = async (id) => [
        { title: 'D.A.N.C.E.', artist: 'Justice', rank: 1, ids: { deezer: '100' } }
      ];

      const seed = {
        artist: 'Daft Punk',
        title: 'One More Time',
        artistMeta: { id: '27', name: 'Daft Punk' },
        ids: { deezer: '999', artistDeezer: '27' }
      };
      const result = await similarArtistsTopTracks(seed);

      assert.deepEqual(calledIds, ['27']);
      assert.equal(result.length, 1);
      assert.equal(result[0].title, 'D.A.N.C.E.');
      assert.equal(result[0].artist, 'Justice');
    } finally {
      Object.assign(deezer, originals);
    }
  });

  test('l’artiste du titre prime sur celui trouvé par nom (« SadeVEVO » → « Sadeedo »)', async t => {
    const asked = [];
    t.mock.method(lastfm, 'isConfigured', () => false);
    t.mock.method(deezer, 'fetchSimilarArtistsById', async id => { asked.push(id); return []; });
    await similarArtistsTopTracks({ title: 'Smooth Operator', artist: 'Sade', ids: { artistDeezer: '202' }, artistMeta: { id: '193680837', name: 'Sadeedo' } });
    assert.deepEqual(asked, ['202']);
  });

  test('un titre écarté laisse sa place au suivant de l’artiste ; Noël reste si la graine en est', async t => {
    const top = ['Last Christmas', 'Soul Cake', 'Un (Remastered)', 'Deux', 'Trois', 'Quatre', 'Cinq', 'Six', 'Sept'];
    t.mock.method(lastfm, 'isConfigured', () => false);
    t.mock.method(deezer, 'fetchSimilarArtistsById', async () => [{ name: 'Voisin', ids: { deezer: '1' } }]);
    t.mock.method(deezer, 'fetchTopTracks', async (id, limit) => top.slice(0, limit).map((title, i) => ({ title, artist: 'Voisin', rank: i + 1, ids: {} })));
    const titles = async title => (await similarArtistsTopTracks({ title, artist: 'Sade', ids: { artistDeezer: '202' } })).map(c => c.title);
    assert.deepEqual(await titles('Smooth Operator'), ['Deux', 'Trois', 'Quatre', 'Cinq', 'Six']);
    assert.deepEqual(await titles('Jingle Bells'), ['Last Christmas', 'Soul Cake', 'Deux', 'Trois', 'Quatre']);
  });

  test('utilise ids.artistDeezer quand artistMeta.id est absent', async () => {
    const calledIds = [];
    const originals = {
      fetchSimilarArtistsById: deezer.fetchSimilarArtistsById,
      fetchTopTracks: deezer.fetchTopTracks
    };
    try {
      deezer.fetchSimilarArtistsById = async (id) => {
        calledIds.push(id);
        return [{ name: 'Air', ids: { deezer: '42' } }];
      };
      deezer.fetchTopTracks = async () => [
        { title: 'Playground Love', artist: 'Air', rank: 1, ids: { deezer: '101' } }
      ];

      const seed = {
        artist: 'Daft Punk',
        title: 'One More Time',
        ids: { deezer: '999', artistDeezer: '27' }
      };
      const result = await similarArtistsTopTracks(seed);

      assert.deepEqual(calledIds, ['27']);
      assert.equal(result[0].title, 'Playground Love');
    } finally {
      Object.assign(deezer, originals);
    }
  });

  test('retombe sur recherche par nom si aucun artistId n\'est disponible', async () => {
    const calledNames = [];
    const originals = {
      fetchSimilarArtistsById: deezer.fetchSimilarArtistsById,
      fetchSimilarArtists: deezer.fetchSimilarArtists,
      fetchTopTracks: deezer.fetchTopTracks
    };
    try {
      deezer.fetchSimilarArtistsById = async () => {
        throw new Error('should not be called without id');
      };
      deezer.fetchSimilarArtists = async (name) => {
        calledNames.push(name);
        return [{ name: 'Justice', ids: { deezer: '99' } }];
      };
      deezer.fetchTopTracks = async () => [
        { title: 'D.A.N.C.E.', artist: 'Justice', rank: 1, ids: { deezer: '100' } }
      ];

      const seed = {
        artist: 'Daft Punk',
        title: 'One More Time',
        ids: { deezer: '999' }
      };
      const result = await similarArtistsTopTracks(seed);

      assert.deepEqual(calledNames, ['Daft Punk']);
      assert.equal(result[0].title, 'D.A.N.C.E.');
    } finally {
      Object.assign(deezer, originals);
    }
  });
});
