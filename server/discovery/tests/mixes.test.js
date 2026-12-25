const { test, describe, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const deezer = require('../providers/deezer');
const { songKey, uniqueSongs, pickMixTracks, arrange, relatedOf, buildMix } = require('../mixes');
const { artistKey } = require('../moods');

// Générateur déterministe : un test de tirage ne doit pas dépendre de la chance.
function seeded(seed) {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}
const mk = (artist, title, extra) => ({ title, artist, normalizedKey: `${artistKey(artist)}|${title}`, ...extra });
const list = (name, n, main = false) => ({ name, main, tracks: Array.from({ length: n }, (_, i) => mk(name, `t${i}`)) });
const noNeighbours = tracks => tracks.every((t, i) => !i || t.artist !== tracks[i - 1].artist);
const count = (tracks, artist) => tracks.filter(t => t.artist === artist).length;

// Faux Deezer : l'artiste « g » a 15 voisins, chacun 15 titres. Aucun appel réseau.
let nextId = 0;
function fakeDeezer(group) {
  const id = ++nextId * 1000; // les caches du module sont partagés entre les tests
  const names = [group, ...Array.from({ length: 15 }, (_, i) => `${group} voisin ${i + 1}`)];
  const calls = [];
  mock.method(deezer, 'findArtist', async n => {
    calls.push(n);
    const i = names.indexOf(n);
    return i < 0 ? null : { id: String(id + i), name: n, picture: i === 1 ? 'https://x/images/artist//1.jpg' : `https://x/images/artist/${i}/1.jpg` };
  });
  mock.method(deezer, 'fetchSimilarArtistsById', async aid => names
    .map((name, i) => ({ name, image: `https://x/images/artist/${i}/1.jpg`, ids: { deezer: String(id + i) } }))
    .filter(a => a.ids.deezer !== aid));
  mock.method(deezer, 'deezerGet', async path => {
    calls.push(path);
    const name = names[Number(path.match(/artist\/(\d+)/)[1]) - id];
    return { data: Array.from({ length: 20 }, (_, i) => ({
      title: i === 3 ? 'Titre 2 (Radio Edit)' : i === 4 ? 'Titre 1 (Live at Bercy)' : `Titre ${i}`,
      duration: 200, artist: { id: 1, name }, album: { title: 'A', cover_big: 'https://x/c.jpg' }
    })) };
  });
  return { names, calls };
}
afterEach(() => mock.restoreAll());

describe('mix personnels', () => {
  test('une chanson et ses variantes n’en font qu’une', () => {
    assert.equal(songKey('Get Lucky (Radio Edit - feat. Pharrell)', 'Daft Punk'), songKey('Get Lucky', 'Daft Punk'));
    assert.equal(songKey('Feeling Good - 2013 Remaster', 'Nina Simone'), songKey('Feeling Good', 'nina simone'));
    assert.notEqual(songKey('(Intro)', 'X'), songKey('(Outro)', 'X'));
    assert.notEqual(songKey('Enfant du destin - David (Acoustic)', 'Médine'), songKey('Enfant du destin - Daoud (Acoustic)', 'Médine'));
    assert.notEqual(songKey('Another Brick in the Wall (Pt. 1)', 'Pink Floyd'), songKey('Another Brick in the Wall (Pt. 2)', 'Pink Floyd'));
    assert.equal(uniqueSongs([mk('X', 'A'), mk('X', 'A (Remix)'), mk('Y', 'A')]).length, 2);
  });

  test('50 titres, l’artiste du mix en a 8, chaque artiste annoncé est présent, jamais deux de suite', () => {
    const lists = [list('Moi', 40, true), ...Array.from({ length: 15 }, (_, i) => list(`V${i}`, 15))];
    for (let s = 1; s <= 20; s++) {
      const out = pickMixTracks(lists, { kind: 'artist', rand: seeded(s) });
      assert.equal(out.length, 50);
      assert.equal(new Set(out.map(t => t.normalizedKey)).size, 50);
      assert.ok(count(out, 'Moi') >= 6 && count(out, 'Moi') <= 8);
      assert.equal(out[0].artist, 'Moi');
      assert.ok(lists.every(l => count(out, l.name) >= 1));
      assert.ok(noNeighbours(out));
    }
  });

  test('peu d’artistes : les quotas s’effacent plutôt que de raccourcir la liste', () => {
    const out = pickMixTracks([list('A', 40, true), list('B', 15), list('C', 15)], { rand: seeded(3) });
    assert.equal(out.length, 50);
    assert.ok(noNeighbours(out));
  });

  test('titres likés : présents, 20 au plus sur 50', () => {
    const lists = Array.from({ length: 10 }, (_, i) => {
      const l = list(`A${i}`, 20);
      l.tracks.slice(0, 8).forEach(t => { t.familiar = true; });
      return l;
    });
    for (let s = 1; s <= 20; s++) {
      const n = pickMixTracks(lists, { rand: seeded(s) }).filter(t => t.familiar).length;
      assert.ok(n > 5 && n <= 20, `${n} titres likés`);
    }
  });

  test('ordre : possible même quand un artiste occupe la moitié de la liste', () => {
    const tracks = [...list('A', 10).tracks, ...list('B', 5).tracks, ...list('C', 4).tracks];
    for (let s = 1; s <= 50; s++) assert.ok(noNeighbours(arrange(tracks, seeded(s))));
    assert.equal(arrange(list('A', 3).tracks, seeded(1)).length, 3);
    assert.deepEqual(arrange([]), []);
  });

  test('Mix d’artiste : variantes et lives écartés, bloqués et rejetés absents, liké repris', async () => {
    const { names } = fakeDeezer('Alpha');
    const mix = await buildMix('artist', {
      artists: ['Alpha'], blockedArtists: ['alpha voisin 1'], dislikedKeys: ['alpha|titre0'],
      likedTracks: [{ title: 'Rareté', artist: 'Alpha voisin 2', image: null }, { title: 'Ailleurs', artist: 'Inconnu' }],
      rand: seeded(5)
    });
    assert.equal(mix.tracks.length, 50);
    assert.equal(mix.cover, 'https://x/images/artist/0/1.jpg');
    assert.deepEqual(mix.artists.slice(0, 2), ['Alpha', 'Alpha voisin 2']);
    assert.equal(count(mix.tracks, names[1]), 0);
    assert.ok(!mix.tracks.some(t => t.normalizedKey === 'alpha|titre0' || /live/i.test(t.title) || t.artist === 'Inconnu'));
    assert.ok(noNeighbours(mix.tracks));
    assert.equal(new Set(mix.tracks.map(t => songKey(t.title, t.artist))).size, 50);
  });

  test('Daily Mix : tous les artistes de départ y sont, 16 listes de titres au plus', async () => {
    const { calls } = fakeDeezer('Beta');
    const mix = await buildMix('daily', { artists: ['Beta', 'Beta voisin 3', 'Beta voisin 7'], rand: seeded(2) });
    assert.equal(mix.tracks.length, 50);
    ['Beta', 'Beta voisin 3', 'Beta voisin 7'].forEach(n => assert.ok(count(mix.tracks, n) >= 1 && count(mix.tracks, n) <= 6));
    assert.deepEqual(mix.artists.slice(0, 3), ['Beta', 'Beta voisin 3', 'Beta voisin 7']);
    assert.ok(calls.filter(c => c.includes('/top')).length <= 16);
  });

  test('This Is : les titres populaires dans l’ordre, un seul artiste', async () => {
    fakeDeezer('Gamma');
    const mix = await buildMix('thisis', { artists: ['Gamma'], dislikedKeys: ['gamma|titre5'] });
    assert.deepEqual(mix.tracks.slice(0, 4).map(t => t.title), ['Titre 0', 'Titre 1', 'Titre 2', 'Titre 6']);
    assert.deepEqual(mix.artists, ['Gamma']);
  });

  test('artiste inconnu ou bloqué, genre de mix inconnu : null', async () => {
    fakeDeezer('Delta');
    assert.equal(await buildMix('artist', { artists: ['Personne'] }), null);
    assert.equal(await buildMix('thisis', { artists: ['Delta'], blockedArtists: ['Delta'] }), null);
    assert.equal(await buildMix('autre', { artists: ['Delta'] }), null);
    assert.equal(await buildMix('daily', {}), null);
  });

  test('un nom qui n’est pas celui trouvé par Deezer ne donne pas de mix', async () => {
    fakeDeezer('Eta');
    mock.method(deezer, 'findArtist', async () => ({ id: '1', name: 'Quelqu’un d’autre', picture: null }));
    assert.equal(await buildMix('artist', { artists: ['Eta Records'] }), null);
    assert.equal(await buildMix('thisis', { artists: ['Eta Records'] }), null);
  });

  test('voisins : mis en cache, sans photo factice, artiste introuvable signalé', async () => {
    const { calls } = fakeDeezer('Zeta');
    const first = await relatedOf(['Zeta', 'Zeta voisin 1', 'Personne']);
    assert.deepEqual(first.map(a => a.name), ['Zeta', 'Zeta voisin 1', null]);
    assert.equal(first[1].picture, null);
    assert.equal(first[0].related.length, 15);
    const before = calls.length;
    await relatedOf(['Zeta', 'Zeta voisin 1']);
    assert.equal(calls.length, before);
  });
});
