const test = require('node:test');
const assert = require('node:assert/strict');
const { indexArtists, tagsOf } = require('../artist-tags');
const { GENRES } = require('../genres');
const { MOODS } = require('../moods');

const many = (artist, n) => Array.from({ length: n }, (_, i) => ({ artist, title: `Titre ${i}` }));

test('genres marqués seulement, du plus au moins fréquent, puis ambiances', () => {
  const index = indexArtists([
    { id: 'soul-funk', tracks: many('Nina Simone', 4) },
    { id: 'jazz', tracks: many('Nina Simone', 6) },
    { id: 'pop', tracks: many('Nina Simone', 1) },
    { id: 'jazz-du-soir', tracks: many('Nina Simone', 9) }
  ]);
  assert.deepEqual(tagsOf('nina simone', index), ['jazz', 'soul-funk', 'jazz-du-soir']);
});

test('ambiance : deux titres au moins', () => {
  const index = indexArtists([{ id: 'studieux', tracks: many('Moby', 2) }, { id: 'dormir', tracks: many('Moby', 1) }]);
  assert.deepEqual(tagsOf('Moby', index), ['studieux']);
});

test('un groupe répond au nom de son meneur, sauf si celui-ci existe à part', () => {
  const index = indexArtists([
    { id: 'reggae', tracks: many('Bob Marley & The Wailers', 3) },
    { id: 'rock', tracks: [...many('Neil Young & Crazy Horse', 3), ...many('Earth & Fire', 1)] },
    { id: 'blues', tracks: many('Neil Young', 1) }
  ]);
  assert.deepEqual(tagsOf('Bob Marley', index), ['reggae']);
  assert.deepEqual(tagsOf('Neil Young', index), ['blues']);
  assert.deepEqual(tagsOf('Earth', index), []);
});

test('artiste inconnu ou nom vide : aucune étiquette', () => {
  assert.deepEqual(tagsOf('Personne', new Map()), []);
  assert.deepEqual(tagsOf('', new Map()), []);
});

test('genres et ambiances ne partagent aucun identifiant', () => {
  const ids = [...GENRES, ...MOODS].map(x => x.id);
  assert.equal(new Set(ids).size, ids.length);
});
