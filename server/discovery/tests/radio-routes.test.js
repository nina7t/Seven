const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const seedProvider = require('../seed');
const candidatesProvider = require('../candidates');
const scoring = require('../scoring');

let initialCandidates = [];
let freshCandidates = [];
const seed = {
  title: 'Seed', artist: 'Seed Artist', tags: ['rock'], bpm: 100,
  ids: { deezer: '1' }, normalizedKey: 'seedartist|seed'
};

// Les fournisseurs sont simulés ; filtrage, sessions et séquenceur restent réels.
const originals = {
  resolveTrackSeed: seedProvider.resolveTrackSeed,
  fetchCandidates: candidatesProvider.fetchCandidates,
  fetchMoreCandidates: candidatesProvider.fetchMoreCandidates,
  rankCandidates: scoring.rankCandidates
};
seedProvider.resolveTrackSeed = async () => ({ ...seed });
candidatesProvider.fetchCandidates = async () => [...initialCandidates];
candidatesProvider.fetchMoreCandidates = async () => [...freshCandidates];
scoring.rankCandidates = candidates => candidates.map(c => ({ ...c, score: 1, familiar: true }));
const router = require('../routes/radio');
Object.assign(seedProvider, { resolveTrackSeed: originals.resolveTrackSeed });
Object.assign(candidatesProvider, {
  fetchCandidates: originals.fetchCandidates,
  fetchMoreCandidates: originals.fetchMoreCandidates
});
Object.assign(scoring, { rankCandidates: originals.rankCandidates });

function track(title, artist, bpm = 100) {
  return {
    title, artist, bpm, tags: ['rock'], sources: ['deezer'],
    normalizedKey: seedProvider.trackTitleKey(title, artist)
  };
}

async function api(t) {
  initialCandidates = [];
  freshCandidates = [];
  const app = express();
  app.use(express.json());
  app.use('/api/radio', router);
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise(resolve => {
    server.closeAllConnections();
    server.close(resolve);
  }));
  return async (path, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/radio/${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  };
}

test('radio/start exclut les titres déjà servis lors de la reprise de station', async t => {
  const post = await api(t);
  const old = track('Déjà servi', 'Old Artist');
  const fresh = track('Nouveau', 'New Artist');
  initialCandidates = [old, fresh];
  const result = await post('start', {
    title: seed.title, artist: seed.artist, playedKeys: [old.normalizedKey]
  });
  assert.deepEqual(result.tracks.map(t => t.normalizedKey), [fresh.normalizedKey]);
});

test('radio/next applique aussi les exclusions aux nouveaux candidats', async t => {
  const post = await api(t);
  const initial = track('Initial', 'Initial Artist');
  const rejected = track('Refusé', 'Rejected Artist');
  const allowed = track('Autorisé', 'Allowed Artist');
  initialCandidates = [initial];
  const station = await post('start', {
    title: seed.title, artist: seed.artist, dislikedKeys: [rejected.normalizedKey]
  });
  freshCandidates = [
    { ...seed, sources: ['deezer'] },
    track('Un titre (Live at Paris)', 'Live Artist'),
    rejected,
    allowed
  ];
  const result = await post('next', { radioId: station.radioId, playedKeys: [] });
  assert.deepEqual(result.tracks.map(t => t.normalizedKey), [allowed.normalizedKey]);
});

test('radio/next ne répète pas les lots précédents si le front compacte sa file', async t => {
  const post = await api(t);
  const a = track('Premier', 'Artist A');
  const b = track('Deuxième', 'Artist B');
  const c = track('Troisième', 'Artist C');
  initialCandidates = [a];
  const station = await post('start', { title: seed.title, artist: seed.artist });
  freshCandidates = [a, b];
  const second = await post('next', { radioId: station.radioId, playedKeys: [] });
  assert.deepEqual(second.tracks.map(t => t.normalizedKey), [b.normalizedKey]);
  freshCandidates = [a, b, c];
  const third = await post('next', { radioId: station.radioId, playedKeys: [] });
  assert.deepEqual(third.tracks.map(t => t.normalizedKey), [c.normalizedKey]);
});

test('radio/next conserve les contraintes artiste et tempo à la frontière des lots', async t => {
  const post = await api(t);
  initialCandidates = [track('Fin du premier lot', 'Artist A', 100)];
  const station = await post('start', { title: seed.title, artist: seed.artist });
  const sameArtist = track('Même artiste', 'Artist A', 100);
  const tooFast = track('Trop rapide', 'Artist B', 145);
  const compatible = track('Transition douce', 'Artist C', 105);
  freshCandidates = [sameArtist, tooFast, compatible];
  const result = await post('next', { radioId: station.radioId, playedKeys: [] });
  assert.equal(result.tracks[0]?.normalizedKey, compatible.normalizedKey);
  assert.ok(!result.tracks.some(t => t.normalizedKey === tooFast.normalizedKey));
});

test('radio/start sert 49 titres avec l’artiste de départ toutes les 5 places, puis /next garde le rythme', async t => {
  const post = await api(t);
  const own = Array.from({ length: 15 }, (_, i) => track(`Seed hit ${i}`, seed.artist));
  const others = [];
  for (let a = 0; a < 12; a++) for (let i = 0; i < 6; i++) others.push(track(`T${a}-${i}`, `Artist ${a}`));
  initialCandidates = [...own, ...others];
  const station = await post('start', { title: seed.title, artist: seed.artist });
  assert.equal(station.tracks.length, 49);
  const ownPositions = list => list.map((tr, i) => (tr.artist === seed.artist ? i : -1)).filter(i => i >= 0);
  // Index dans la réponse + 1 = position dans la radio (la graine est en 0).
  assert.deepEqual(ownPositions(station.tracks).map(i => i + 1), [5, 10, 15, 20, 25, 30, 35, 40, 45]);
  const next = await post('next', { radioId: station.radioId, playedKeys: [] });
  assert.equal(next.meta.startPosition, 50);
  assert.deepEqual(ownPositions(next.tracks).map(i => i + 50), [50, 55, 60, 65].filter(p => p - 50 < next.tracks.length));
});

test('radio/feedback note aussi un titre absent du vivier (la graine) grâce à artiste et titre', async t => {
  const post = await api(t);
  initialCandidates = [track('Autre', 'Other Artist')];
  const station = await post('start', { title: seed.title, artist: seed.artist });
  const result = await post('feedback', {
    radioId: station.radioId,
    feedback: [{ trackKey: seed.normalizedKey, type: 'listen80', artist: seed.artist, title: seed.title }]
  });
  assert.equal(result.applied, 1);
  assert.ok(result.weights.artist.seedartist > 0);
});

test('radio/start réalimente un premier lot trop court, en gardant le rythme', async t => {
  const post = await api(t);
  const own = Array.from({ length: 12 }, (_, i) => ({ ...track(`Own ${i}`, 'Seed Artist'), rawScores: { seedArtist: 1 } }));
  const few = Array.from({ length: 4 }, (_, a) => Array.from({ length: 3 }, (_, i) => track(`A${a} ${i}`, `Artist ${a}`))).flat();
  initialCandidates = [...own, ...few];
  freshCandidates = Array.from({ length: 12 }, (_, a) => Array.from({ length: 4 }, (_, i) => track(`F${a} ${i}`, `Fresh ${a}`))).flat();
  const result = await post('start', { title: seed.title, artist: seed.artist });
  assert.equal(result.tracks.length, 49);
  result.tracks.forEach((tr, i) => {
    const isSeedArtist = tr.artist === 'Seed Artist';
    assert.equal(isSeedArtist, (i + 1) % 5 === 0, `place ${i + 1} : ${tr.artist}`);
  });
  const next = await post('next', { radioId: result.radioId });
  assert.equal(next.meta.startPosition, 50);
});

test('une chanson servie ne revient pas dans une autre version', async t => {
  const post = await api(t);
  const others = Array.from({ length: 60 }, (_, i) => track(`Titre ${i}`, `Artiste ${i % 20}`));
  initialCandidates = [track('Kiss from a Rose (Acoustic)', 'Seal'), ...others.slice(0, 20)];
  freshCandidates = [track('Kiss from a Rose', 'Seal'), track('Kiss from a Rose (Live)', 'Seal'), ...others.slice(20)];
  const start = await post('start', { title: 'Seed', artist: 'Seed Artist' });
  const next = await post('next', { radioId: start.radioId });
  const roses = [...start.tracks, ...next.tracks].filter(x => x.title.startsWith('Kiss from a Rose'));
  assert.equal(roses.length, 1, roses.map(x => x.title).join(' ; '));
});
