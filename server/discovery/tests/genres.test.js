const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { GENRES, listGenres, findGenre, pickGenreBatch } = require('../genres');
const { artistKey, loadPool } = require('../moods');
const cache = require('../cache');

// Générateur déterministe : un test de tirage ne doit pas dépendre de la chance.
function seeded(seed) {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}
const mk = (artist, n) => ({ title: `t${n}`, artist, source: 1, normalizedKey: `${artist}|t${n}` });
const pool = Array.from({ length: 180 }, (_, i) => mk(`Artiste ${i % 60}`, i));
const keys = list => list.map(t => t.normalizedKey);

describe('radios par genre', () => {
  test('identifiants uniques, au moins 3 sources chacun, aucune source partagée', () => {
    assert.equal(new Set(listGenres().map(g => g.id)).size, GENRES.length);
    assert.ok(GENRES.every(g => g.sources.length >= 3));
    const all = GENRES.flatMap(g => g.sources);
    assert.equal(new Set(all).size, all.length);
    assert.equal(findGenre('jazz').label, 'Jazz');
    assert.equal(findGenre('inconnu'), null);
    assert.equal(findGenre(undefined), null);
  });

  test('artistes écartés : absents du vivier, quelle que soit la casse', async () => {
    cache.set('search', 'src-test', 'mood-playlist', [mk('Ben Klock', 1), mk('Steve Aoki', 2), mk('STEVE AOKI', 3)]);
    assert.deepEqual((await loadPool({ sources: ['src-test'], skip: ['Steve Aoki'] })).map(t => t.artist), ['Ben Klock']);
    assert.equal((await loadPool({ sources: ['src-test'] })).length, 3);
  });

  test('lots successifs : aucun titre répété tant qu’il en reste des neufs', () => {
    const played = [];
    for (let s = 1; s <= 6; s++) {
      const batch = pickGenreBatch(pool, {}, played, 20, seeded(s));
      assert.equal(batch.length, 20);
      assert.ok(keys(batch).every(k => !played.includes(k)));
      played.push(...keys(batch));
    }
  });

  test('source épuisée : la radio continue, sans les 20 derniers titres joués', () => {
    const played = keys(pool);
    const batch = pickGenreBatch(pool, {}, played, 20, seeded(3));
    assert.equal(batch.length, 20);
    const last = new Set(played.slice(-20));
    assert.ok(keys(batch).every(k => !last.has(k)));
  });

  test('goûts : les artistes aimés ressortent, un titre rejeté ne sort jamais', () => {
    const liked = new Map([0, 1, 2].map(i => [artistKey(`Artiste ${i}`), 1]));
    const dislikedKeys = new Set(keys(pool.slice(3, 40)));
    let withTaste = 0, without = 0;
    for (let s = 1; s <= 40; s++) {
      const isLiked = t => liked.has(artistKey(t.artist));
      const batch = pickGenreBatch(pool, { liked, dislikedKeys }, [], 20, seeded(s));
      assert.ok(keys(batch).every(k => !dislikedKeys.has(k)));
      withTaste += batch.filter(isLiked).length;
      without += pickGenreBatch(pool, {}, [], 20, seeded(s)).filter(isLiked).length;
    }
    assert.ok(withTaste > without * 1.5, `${withTaste} avec goûts, ${without} sans`);
  });

  test('aucune source disponible : lot vide, sans erreur', () => {
    assert.deepEqual(pickGenreBatch([], {}, ['a|b'], 20), []);
  });
});
