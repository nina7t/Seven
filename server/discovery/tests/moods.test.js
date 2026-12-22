const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { MOODS, listMoods, findMood, normalizeMoodTrack, weighTracks, pickMoodTracks, spreadOut, loadTastePool, coverFor, artistKey } = require('../moods');
const cache = require('../cache');

// Générateur déterministe : un test de tirage ne doit pas dépendre de la chance.
function seeded(seed) {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}
const mk = (artist, n, source = 1) => ({ title: `t${n}`, artist, source, normalizedKey: `${artist}|t${n}` });
// 60 artistes, 3 titres chacun, répartis sur deux sources.
const pool = Array.from({ length: 180 }, (_, i) => mk(`Artiste ${i % 60}`, i, (i % 60) < 30 ? 1 : 2));

describe('playlists d’ambiance', () => {
  test('13 ambiances, identifiants uniques, chacune avec au moins 2 sources', () => {
    assert.equal(MOODS.length, 13);
    assert.equal(new Set(listMoods().map(m => m.id)).size, 13);
    assert.ok(MOODS.every(m => new Set(m.sources).size === m.sources.length && m.sources.length >= 2));
    assert.ok(MOODS.every(m => new Set([...m.sources, ...m.taste]).size === m.sources.length + m.taste.length), 'source en double');
    assert.equal(findMood('studieux').label, 'Studieux');
    assert.equal(findMood('inconnue'), null);
    assert.equal(findMood(undefined), null);
  });

  test('sélection : 50 titres distincts, 2 par artiste au plus, jamais le même de suite', () => {
    for (let s = 1; s <= 20; s++) {
      const out = pickMoodTracks(pool, {}, 50, seeded(s));
      assert.equal(out.length, 50);
      assert.equal(new Set(out.map(t => t.normalizedKey)).size, 50);
      const n = {};
      out.forEach(t => { n[t.artist] = (n[t.artist] || 0) + 1; });
      assert.ok(Object.values(n).every(v => v <= 2));
      for (let i = 1; i < out.length; i++) assert.notEqual(out[i].artist, out[i - 1].artist);
    }
  });

  test('goûts : les artistes aimés ressortent, sans dépasser 20 titres sur 50', () => {
    const few = new Map([0, 1, 2].map(i => [artistKey(`Artiste ${i}`), 1]));
    const many = new Map(Array.from({ length: 40 }, (_, i) => [artistKey(`Artiste ${i}`), 1]));
    let withTaste = 0, without = 0;
    for (let s = 1; s <= 40; s++) {
      const isFew = t => few.has(artistKey(t.artist));
      withTaste += pickMoodTracks(pool, { liked: few }, 50, seeded(s)).filter(isFew).length;
      without += pickMoodTracks(pool, {}, 50, seeded(s)).filter(isFew).length;
      const familiar = pickMoodTracks(pool, { liked: many }, 50, seeded(s)).filter(t => t.familiar).length;
      assert.ok(familiar <= 20, `${familiar} titres connus`);
    }
    assert.ok(withTaste > without * 1.5, `${withTaste} avec goûts, ${without} sans`);
  });

  test('la source la plus proche des goûts pèse plus que les autres', () => {
    const w = weighTracks(pool, { related: new Set([artistKey('Artiste 0'), artistKey('Artiste 1')]) });
    const plain = src => w.find(c => c.track.source === src && !['Artiste 0', 'Artiste 1'].includes(c.track.artist)).weight;
    assert.ok(plain(1) > plain(2));
  });

  test('sources de goût : seuls les artistes aimés et leurs proches entrent dans le vivier', async () => {
    cache.set('search', '-1', 'mood-playlist', [mk('PNL', 1, -1), mk('Laylow', 2, -1), mk('Inconnu', 3, -1), mk('PNL', 1, -1)]);
    const mood = { id: 'x', label: 'X', sources: [], taste: [-1] };
    const out = await loadTastePool(mood, { liked: new Map([[artistKey('PNL'), 1]]), related: new Set([artistKey('Laylow')]) });
    assert.deepEqual(out.map(t => t.artist), ['PNL', 'Laylow']);
    assert.ok(out.every(t => t.fromTaste));
    assert.equal((await loadTastePool(mood, { liked: new Map(), related: new Set() })).length, 0);
  });

  test('sources de goût : bien servies, mais la moitié des titres vient toujours de la base', () => {
    const extra = Array.from({ length: 120 }, (_, i) => ({ ...mk(`Proche ${i % 60}`, 1000 + i, 9), fromTaste: true }));
    const related = new Set(extra.map(t => artistKey(t.artist)));
    for (let s = 1; s <= 20; s++) {
      const n = pickMoodTracks([...pool, ...extra], { related }, 50, seeded(s)).filter(t => t.fromTaste).length;
      assert.ok(n >= 15 && n <= 25, `${n} titres de goût`);
    }
  });

  test('un titre rejeté ne sort jamais, un titre d’hier sort moins', () => {
    const disliked = new Set(pool.slice(0, 20).map(t => t.normalizedKey));
    const recent = new Set(pool.slice(20, 80).map(t => t.normalizedKey));
    let r = 0, base = 0;
    for (let s = 1; s <= 40; s++) {
      const out = pickMoodTracks(pool, { dislikedKeys: disliked, recentKeys: recent }, 50, seeded(s));
      assert.ok(out.every(t => !disliked.has(t.normalizedKey)));
      r += out.filter(t => recent.has(t.normalizedKey)).length;
      base += pickMoodTracks(pool, { dislikedKeys: disliked }, 50, seeded(s)).filter(t => recent.has(t.normalizedKey)).length;
    }
    assert.ok(r < base * 0.6, `${r} avec mémoire, ${base} sans`);
  });

  test('vivier trop petit : on rend ce qu’on a, sans boucler', () => {
    assert.equal(pickMoodTracks([], {}, 50).length, 0);
    assert.equal(pickMoodTracks([mk('A', 1), mk('A', 2), mk('A', 3)], {}, 50).length, 2);
    assert.equal(spreadOut([mk('A', 1), mk('A', 2)]).length, 2);
  });

  test('écarte Noël et les lives, garde les remasters', () => {
    const t = (title, artist = 'X') => normalizeMoodTrack({ id: 1, title, artist: { id: 9, name: artist } }, 1);
    assert.equal(t('Carol of the Bells (Electro Version)'), null);
    assert.equal(t('White Christmas'), null);
    assert.equal(t('Do You Hear What I Hear'), null);
    assert.equal(t('Au Revoir Santa (Original Mix)'), null);
    assert.equal(t('Bye (Live Session)'), null);
    assert.equal(t('Noëlle').title, 'Noëlle');
    assert.equal(t('So What (Live at Carnegie Hall)'), null);
    assert.equal(t('Mr. Beast Song', 'MrBeast'), null);
    assert.equal(normalizeMoodTrack({ title: 'Sans artiste' }, 1), null);
    assert.equal(t('Fly Me To The Moon (2008 Remastered)').artist, 'X');
    assert.equal(t('Live Your Life').title, 'Live Your Life');
  });

  test('couverture : saute les artistes sans photo, rend null si aucun n’en a', async (ctx) => {
    ['cov1', 'cov2', 'cov3'].forEach(id => cache.set('search', id, 'deezer-by-id', { id, picture: `https://cdn.test/${id}.jpg` }));
    const avecPhoto = new Set(['https://cdn.test/cov2.jpg', 'https://cdn.test/cov3.jpg']);
    ctx.mock.method(globalThis, 'fetch', async url => ({ status: avecPhoto.has(url) ? 200 : 302 }));
    const t = (artist, artistId, familiar) => ({ artist, artistId, familiar });
    const liked = new Map([[artistKey('Aimé'), 1]]);

    assert.equal(await coverFor([t('Sans', 'cov1'), t('Avec', 'cov2')], new Map()), 'https://cdn.test/cov2.jpg');
    assert.equal(await coverFor([t('Avec', 'cov2'), t('Aimé', 'cov3', true)], liked), 'https://cdn.test/cov3.jpg');
    avecPhoto.clear();
    assert.equal(await coverFor([t('Sans', 'cov1'), t('Avec', 'cov2')], new Map()), null);
  });
});
