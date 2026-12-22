const { test } = require('node:test');
const assert = require('node:assert/strict');
const { dedupeReleases } = require('../../artist-albums');

const R = (title, extra = {}) => ({ title, type: 'album', fans: 0, releaseDate: '2020-01-01', ...extra });
const titles = list => dedupeReleases(list).map(r => r.title);

test('une réédition du même album ne compte qu’une fois, la plus écoutée reste', () => {
  const out = dedupeReleases([R('Nonante-Cinq La Suite', { id: 1, fans: 5 }), R('Nonante Cinq, la suite', { id: 2, fans: 9 })]);
  assert.deepEqual(out.map(r => r.id), [2]);
});

test('à écoutes égales, la sortie la plus ancienne reste', () => {
  const out = dedupeReleases([R('X&Y', { id: 1, releaseDate: '2015-01-01' }), R('X&Y', { id: 2, releaseDate: '2005-06-07' })]);
  assert.deepEqual(out.map(r => r.id), [2]);
});

test('les albums dont le titre est un symbole restent tous', () => {
  const list = ['+', '=', '-', '?', '- (Deluxe)', '÷ (Deluxe)', 'x (Deluxe)'];
  assert.deepEqual(titles(list.map(t => R(t))), list);
});

test('les titres en alphabet non latin restent tous', () => {
  const list = ['初恋', '一期一会', 'ألبوم', '사랑'];
  assert.deepEqual(titles(list.map(t => R(t))), list);
});

test('un single plus écouté ne remplace pas l’album du même nom', () => {
  const out = dedupeReleases([R('Everyday Life', { fans: 10 }), R('Everyday Life', { type: 'single', fans: 900 })]);
  assert.deepEqual(out.map(r => r.type), ['album', 'single']);
});
