const { test, describe, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const deezer = require('../providers/deezer');
const { indexPools, rankTastes, pickTasteMixes, drawTracks, lastFriday, buildTasteMix, MOMENTS } = require('../taste-mixes');
const { findMood, artistKey } = require('../moods');

function seeded(seed) {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}
const mk = (artist, title, extra) => ({ title, artist, normalizedKey: `${artistKey(artist)}|${title}`, source: 1, ...extra });
const count = (tracks, artist) => tracks.filter(t => t.artist === artist).length;
const noNeighbours = tracks => tracks.every((t, i) => !i || t.artist !== tracks[i - 1].artist);
afterEach(() => mock.restoreAll());

// Faux Deezer : chaque playlist a 40 artistes de 3 titres ; pas d'artiste trouvé, donc pas de voisins.
function fakePlaylists(prefix) {
  mock.method(deezer, 'fetchSimilarArtists', async () => []);
  const list = { data: Array.from({ length: 120 }, (_, i) => ({
    title: `Titre ${i}`, duration: 200, artist: { id: i, name: `${prefix} ${i % 40}` }, album: { title: 'A', cover_big: 'https://x/c.jpg' }
  })) };
  mock.method(deezer, 'deezerGet', async () => list);
  mock.method(axios, 'get', async () => ({ data: list }));   // decades.js appelle axios directement
}

describe('genres et décennies selon les goûts', () => {
  const pool = (kind, key, ...names) => ({ kind, key, tracks: names.flatMap(n => [mk(n, 'a'), mk(n, 'b')]) });
  const index = indexPools([
    pool('genre', 'jazz', 'Billie', 'Etta', 'Miles'), pool('genre', 'soul-funk', 'Etta', 'Marvin'),
    pool('genre', 'rock', 'Radio', 'Miles'), pool('decade', '1990', 'Radio', 'Billie', 'Etta', 'Biggie'), pool('decade', '1960', 'Billie', 'Etta')
  ]);

  test('il faut deux artistes aimés pour un genre, trois pour une décennie', () => {
    const ranked = rankTastes(index, [{ name: 'Billie', weight: 9 }, { name: 'etta', weight: 4 }, { name: 'Radio', weight: 1 }, { name: 'Inconnu', weight: 50 }]);
    assert.deepEqual(ranked.map(g => `${g.kind}:${g.key}`), ['genre:jazz', 'decade:1990']);
    assert.deepEqual(ranked[0].fans.map(f => f.name), ['Billie', 'etta']);
  });

  test('photo : un artiste bien présent dans le genre, dont le mix n’est pas juste à côté', async () => {
    fakePlaylists('Pick');   // les 21 genres et les décennies ont les mêmes artistes, 3 titres chacun
    mock.method(deezer, 'findArtist', async n => ({ id: n.replace(/\D/g, '9'), name: n, picture: `https://x/images/artist/${n}/1.jpg` }));
    mock.method(deezer, 'fetchSimilarArtistsById', async () => []);
    mock.method(global, 'setTimeout', fn => setImmediate(fn));
    const artists = [1, 2, 3].map(i => ({ name: `Pick ${i}`, weight: 9 }));
    const mixes = await pickTasteMixes({ artists, shown: ['Pick 1', 'Pick 2'] });
    assert.deepEqual(mixes.map(m => m.kind), ['genre', 'genre', 'genre', 'genre', 'decade']);
    assert.deepEqual(mixes.slice(0, 3).map(m => m.artists[0]), ['Pick 3', 'Pick 2', 'Pick 1']);
    assert.ok(mixes.every(m => m.artists.length === 3 && m.picture.includes(m.artists[0])));
    assert.deepEqual(await pickTasteMixes({}), []);
  });

  test('sans goût reconnu : aucun mix', () => assert.deepEqual(rankTastes(index, [{ name: 'Personne', weight: 3 }]), []));
});

test('tirage : 50 titres, artistes annoncés présents, le premier ouvre la liste, 2 titres par artiste', () => {
  const pool = Array.from({ length: 60 }, (_, a) => ['x', 'y', 'z'].map(t => mk(`A${a}`, t))).flat();
  for (let s = 1; s <= 30; s++) {
    const out = drawTracks(pool, { liked: new Map([['a7', 1]]) }, ['A7', 'A58', 'A59', 'Absent'], seeded(s));
    assert.equal(out.length, 50);
    assert.equal(out[0].artist, 'A7');
    for (const n of ['A7', 'A58', 'A59']) assert.ok(count(out, n) >= 1);
    assert.ok(out.every(t => count(out, t.artist) <= 2));
    assert.ok(noNeighbours(out));
    assert.equal(new Set(out.map(t => t.normalizedKey)).size, 50);
  }
});

test('Mix Jazz : bloqués et rejetés absents, titre liké du genre repris, sans données internes', async () => {
  fakePlaylists('Jazz');
  const mix = await buildTasteMix('genre', 'jazz', {
    artists: ['Jazz 3', 'Jazz 4'], taste: [{ name: 'Jazz 3', weight: 5 }], blockedArtists: ['jazz 4', 'Jazz 5'],
    dislikedKeys: ['jazz6|titre6'], likedTracks: [{ title: 'Rareté', artist: 'Jazz 3' }, { title: 'Ailleurs', artist: 'Rockeur' }], rand: seeded(4)
  });
  assert.equal(mix.tracks.length, 50);
  assert.equal(mix.artists[0], 'Jazz 3');
  assert.equal(count(mix.tracks, 'Jazz 4') + count(mix.tracks, 'Jazz 5') + count(mix.tracks, 'Rockeur'), 0);
  assert.ok(!mix.tracks.some(t => t.normalizedKey === 'jazz6|titre6'));
  assert.ok(mix.tracks.every(t => !('source' in t) && !('fromTaste' in t)));
});

test('playlist du moment : une par tranche horaire, moment ou genre inconnu refusé', async () => {
  Object.values(MOMENTS).flat().forEach(id => assert.ok(findMood(id), id));
  fakePlaylists('Soir');
  const mix = await buildTasteMix('moment', 'soir', { rand: seeded(2) });
  assert.equal(mix.tracks.length, 50);
  assert.equal(mix.key, 'soir');
  for (const [kind, key] of [['moment', 'midi'], ['moment', 'constructor'], ['genre', 'polka'], ['decade', '1950'], ['autre', 'x']]) {
    assert.equal(await buildTasteMix(kind, key, {}), null);
  }
});

describe('Radar des sorties', () => {
  test('vendredi de la semaine', () => {
    assert.equal(lastFriday(new Date('2026-12-22T10:00:00Z')), '2026-12-18');
    assert.equal(lastFriday(new Date('2026-12-18T00:30:00Z')), '2026-12-18');
    assert.equal(lastFriday(new Date('2026-12-17T23:00:00Z')), '2026-12-11');
  });

  // L'artiste i a pour identifiant base+i ; sorties : [titre, date, type].
  let base = 5000;
  function fakeReleases(names, releases, related = []) {
    const id = base += 1000;
    const all = [...names, ...related];
    mock.method(deezer, 'findArtist', async n => (all.includes(n) ? { id: String(id + all.indexOf(n)), name: n, picture: 'https://x/images/artist/p/1.jpg' } : null));
    mock.method(deezer, 'fetchSimilarArtistsById', async () => related.map(n => ({ name: n, image: null, ids: { deezer: String(id + all.indexOf(n)) } })));
    mock.method(deezer, 'deezerGet', async path => {
      const n = Number(path.match(/\/(\d+)\//)[1]);
      if (path.startsWith('/artist/')) {
        return { data: releases(all[n - id]).map(([title, release_date, record_type = 'single'], i) => ({ id: n * 100 + i, title, release_date, record_type, cover_big: 'https://x/c.jpg' })) };
      }
      const artist = all[Math.floor(n / 100) - id], title = releases(artist)[n % 100][0];
      return { data: [{ title, duration: 100, rank: 5, artist: { name: artist } }, { title: `${title} (Live)`, rank: 9, artist: { name: artist } }] };
    });
  }
  // Les caches du module sont partagés entre les tests : des noms différents à chaque fois.
  const six = name => Array.from({ length: 6 }, (_, i) => `${name} ${i}`);
  const until = '2026-12-18';

  test('titres récents seulement, ni futurs, ni rééditions, ni lives ; liste stable', async () => {
    const names = six('Radar');
    fakeReleases(names, a => [[`${a} neuf`, '2026-12-18'], [`${a} bis`, '2026-12-01'], [`${a} demain`, '2026-12-25'],
      [`${a} (Remastered)`, '2026-12-10'], [`${a} best`, '2026-12-10', 'compile'], [`${a} vieux`, '2026-06-01']]);
    const radar = await buildTasteMix('radar', '', { artists: [...names, 'Radar 5', 'Introuvable'], until, blockedArtists: ['Radar 0'] });
    assert.equal(radar.tracks.length, 10);
    assert.equal(radar.until, until);
    assert.ok(radar.tracks.every(t => / (neuf|bis)$/.test(t.title) && t.artist !== 'Radar 0'));
    assert.ok(radar.tracks.slice(0, 5).every(t => t.date === '2026-12-18'));
    const again = await buildTasteMix('radar', '', { artists: names, until, blockedArtists: ['Radar 0'] });
    assert.deepEqual(again.tracks, radar.tracks);
  });

  test('artistes proches : un titre chacun, deux pour un titre de ses artistes au plus', async () => {
    const names = six('Aimé');
    const near = Array.from({ length: 12 }, (_, i) => `Proche ${i}`);
    fakeReleases(names, a => [[`${a} neuf`, '2026-12-11'], [`${a} encore`, '2026-12-04']].slice(0, a.startsWith('Proche') ? 2 : 1), near);
    const { tracks } = await buildTasteMix('radar', '', { artists: names, until });
    assert.equal(tracks.filter(t => t.artist.startsWith('Aimé')).length, 6);
    assert.ok(near.every(n => count(tracks, n) === 1));
  });

  test('pas assez de nouveautés de ses artistes : pas de radar', async () => {
    const names = six('Muet');
    fakeReleases(names, a => (a === 'Muet 1' || a.startsWith('Voisin') ? [[`${a} neuf`, '2026-12-11']] : []), Array.from({ length: 20 }, (_, i) => `Voisin ${i}`));
    assert.equal(await buildTasteMix('radar', '', { artists: names, until }), null);
    assert.equal(await buildTasteMix('radar', '', { until }), null);
  });
});
