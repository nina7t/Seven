const test = require('node:test');
const assert = require('node:assert');
const { getCredits, mapRecording, mergePeople, pickDeezerTrack, pickRecording, titleKey, _cache } = require('../credits');

const recording = {
  title: 'Get Lucky',
  relations: [
    { type: 'instrument', attributes: ['guitar'], artist: { name: 'Nile Rodgers' } },
    { type: 'instrument', attributes: ['theremin'], artist: { name: 'Inconnu' } },
    { type: 'vocal', attributes: [], artist: { name: 'Daft Punk' } },
    { type: 'producer', attributes: [], artist: { name: 'Thomas Bangalter' } },
    { type: 'mix', attributes: [], artist: { name: 'Thomas Bangalter' } },
    { type: 'producer', attributes: ['executive'], artist: { name: 'Autre' } },
    { type: 'performance', work: { title: 'Get Lucky', relations: [
      { type: 'composer', artist: { name: 'Nile Rodgers' } },
      { type: 'lyricist', artist: { name: 'Nile Rodgers' } },
      { type: 'medley', work: { title: 'Autre œuvre' } }
    ] } }
  ]
};
const track = { id: 1, title: 'Get Lucky (feat. Nile Rodgers)', isrc: 'US1', duration: 367, artist: { name: 'Daft Punk' },
  album: { id: 9, title: 'RAM', cover_big: 'c' }, contributors: [{ name: 'Daft Punk', picture_big: 'https://x/images/artist//500.jpg' }, { name: 'Nile Rodgers', picture_big: 'p' }] };
const deezer = calls => async path => {
  calls?.push(path);
  if (path.startsWith('/track/')) return track;
  if (path.startsWith('/album/')) return { label: 'Columbia', record_type: 'album' };
  return { data: [{ id: 1, title: track.title, artist: { name: 'Daft Punk' } }] };
};

test('mapRecording range les rôles et regroupe une même personne', () => {
  const r = mapRecording(recording);
  assert.deepStrictEqual(r.writing, [{ name: 'Nile Rodgers', roles: ['Composition', 'Paroles'] }]);
  assert.deepStrictEqual(r.production, [{ name: 'Thomas Bangalter', roles: ['Production', 'Mixage'] }, { name: 'Autre', roles: ['Production exécutive'] }]);
  assert.deepStrictEqual(r.performers.map(p => p.roles[0]), ['Guitare', 'Instruments', 'Voix']);
});

test('mapRecording sans relation : rubriques vides', () => {
  assert.deepStrictEqual(mapRecording({}), { performers: [], writing: [], production: [] });
});

test('mergePeople ignore les entrées sans nom ni rôle', () => {
  assert.deepStrictEqual(mergePeople([{ name: '', role: 'x' }, { name: 'A', role: undefined }]), []);
});

test('titleKey ignore « feat. » mais garde la version', () => {
  assert.strictEqual(titleKey('Get Lucky (feat. Pharrell Williams)'), titleKey('Get Lucky'));
  assert.notStrictEqual(titleKey('Get Lucky (Radio Edit)'), titleKey('Get Lucky'));
  assert.strictEqual(titleKey('Get Lucky (Radio Edit - feat. Pharrell Williams)'), titleKey('Get Lucky (Radio Edit)'));
});

test('pickDeezerTrack refuse un autre artiste ou une autre version', () => {
  const list = [{ id: 1, title: 'Hello', artist: { name: 'Autre' } }, { id: 2, title: 'Hello (Live)', artist: { name: 'Adele' } }, { id: 3, title: 'Hello', artist: { name: 'Adele' } }];
  assert.strictEqual(pickDeezerTrack(list, 'adele', 'Hello').id, 3);
  assert.strictEqual(pickDeezerTrack(list, 'Lionel Richie', 'Hello'), null);
});

test('pickRecording exige la même durée', () => {
  const r = { id: 'a', title: 'Hello', length: 295000, 'artist-credit': [{ name: 'Adele' }] };
  assert.strictEqual(pickRecording([r], { artist: 'Adele', title: 'Hello', durationSec: 297 }), r);
  assert.strictEqual(pickRecording([r], { artist: 'Adele', title: 'Hello', durationSec: 340 }), null);
});

test('getCredits réunit Deezer et MusicBrainz, puis garde la réponse', async () => {
  _cache.clear();
  const calls = [];
  const mbGet = async path => { calls.push(path); return path.startsWith('isrc/') ? { recordings: [{ id: 'rec' }] } : recording; };
  const c = await getCredits({ artist: 'Daft Punk', title: 'Get Lucky' }, { deezerGet: deezer(calls), mbGet });
  assert.deepStrictEqual(c.artists.map(a => [a.name, a.picture]), [['Daft Punk', null], ['Nile Rodgers', 'p']]);
  assert.deepStrictEqual(c.artists[1].roles, ['Artiste-interprète', 'Guitare']);
  assert.strictEqual(c.label, 'Columbia');
  assert.deepStrictEqual(c.sources.map(s => s.name), ['Deezer', 'MusicBrainz']);
  assert.strictEqual(c.partial, undefined);
  const n = calls.length;
  assert.strictEqual(await getCredits({ artist: 'daft punk', title: 'Get Lucky' }, { deezerGet: deezer(calls), mbGet }), c);
  assert.strictEqual(calls.length, n);
});

test('MusicBrainz en panne ou trop lent : interprètes seuls, réponse partielle', async () => {
  _cache.clear();
  const down = await getCredits({ id: '1' }, { deezerGet: deezer(), mbGet: async () => { throw new Error('busy'); } });
  assert.strictEqual(down.partial, true);
  assert.deepStrictEqual(down.sources.map(s => s.name), ['Deezer']);
  assert.deepStrictEqual(down.writing, []);
  _cache.clear();
  const slow = await getCredits({ id: '1' }, { deezerGet: deezer(), budgetMs: 10, mbGet: path => new Promise(r => setTimeout(r, 25, path.startsWith('isrc/') ? { recordings: [{ id: 'rec' }] } : recording)) });
  assert.strictEqual(slow.partial, true);
  await new Promise(r => setTimeout(r, 90));
  const later = await getCredits({ id: '1' }, { deezerGet: deezer() });
  assert.strictEqual(later.partial, undefined);
  assert.strictEqual(later.writing.length, 1);
});

test('titre inconnu de Deezer : null', async () => {
  _cache.clear();
  assert.strictEqual(await getCredits({ artist: 'X', title: 'Y' }, { deezerGet: async () => ({ data: [] }) }), null);
});
