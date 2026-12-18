const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { buildQueue, primaryArtistNorm } = require('../sequencer');
const { coherentCandidates } = require('../scoring');

// Rythme relevé sur Spotify Android le 18/12/2026 : graine en position 0,
// artiste de départ aux positions 5, 10, 15… et nulle part ailleurs.

function pool({ seedTracks = 12, others = 12, perOther = 4 } = {}) {
  const out = [];
  for (let i = 0; i < seedTracks; i++) {
    out.push({ title: `Seed ${i}`, artist: 'Seed Artist', album: `S${i}`, score: 0.5, familiar: true, normalizedKey: `seedartist|seed${i}` });
  }
  for (let a = 0; a < others; a++) {
    for (let i = 0; i < perOther; i++) {
      out.push({ title: `T${a}-${i}`, artist: `Artist ${a}`, album: `A${a}-${i}`, score: 0.5, familiar: a % 2 === 0, normalizedKey: `artist${a}|t${i}` });
    }
  }
  return out;
}

function seedPositions(tracks, startPosition = 1) {
  return tracks
    .map((t, i) => (primaryArtistNorm(t.artist) === 'seedartist' ? startPosition + i : null))
    .filter(p => p !== null);
}

describe('places réservées à l’artiste de départ', () => {
  test('premier lot de 49 : l’artiste de départ aux positions 5, 10… 45 uniquement', () => {
    for (let run = 0; run < 20; run++) {
      const tracks = buildQueue(pool(), { batchSize: 49, seedArtist: 'Seed Artist', startPosition: 1 });
      assert.equal(tracks.length, 49);
      assert.deepEqual(seedPositions(tracks), [5, 10, 15, 20, 25, 30, 35, 40, 45]);
    }
  });

  test('le rythme continue d’un lot à l’autre grâce à startPosition', () => {
    const candidates = pool({ seedTracks: 20, others: 20 });
    const first = buildQueue(candidates, { batchSize: 49, seedArtist: 'Seed Artist', startPosition: 1 });
    const rest = candidates.filter(c => !first.includes(c));
    const second = buildQueue(rest, { batchSize: 20, seedArtist: 'Seed Artist', startPosition: 50, existingQueue: first.slice(-1) });
    assert.deepEqual(seedPositions(second, 50), [50, 55, 60, 65]);
  });

  test('sans titre de l’artiste de départ, la place revient à un artiste proche', () => {
    const tracks = buildQueue(pool({ seedTracks: 2 }), { batchSize: 20, seedArtist: 'Seed Artist', startPosition: 1 });
    assert.equal(tracks.length, 20);
    assert.deepEqual(seedPositions(tracks), [5, 10]);
  });

  test('jamais deux fois de suite le même artiste principal', () => {
    for (let run = 0; run < 20; run++) {
      const tracks = buildQueue(pool(), { batchSize: 49, seedArtist: 'Seed Artist' });
      for (let i = 1; i < tracks.length; i++) {
        assert.notEqual(primaryArtistNorm(tracks[i].artist), primaryArtistNorm(tracks[i - 1].artist));
      }
    }
  });

  test('un featuring de l’artiste de départ compte comme lui en artiste principal', () => {
    assert.equal(primaryArtistNorm('Daft Punk feat. Julian Casablancas'), primaryArtistNorm('Daft Punk'));
    assert.notEqual(primaryArtistNorm('Earth, Wind & Fire'), primaryArtistNorm('Earth'));
  });

  test('sur 49 titres, un artiste proche peut revenir jusqu’à 5 fois (2 sur un lot de 20)', () => {
    const candidates = pool({ seedTracks: 12, others: 3, perOther: 10 });
    const big = buildQueue(candidates, { batchSize: 49, seedArtist: 'Seed Artist' });
    const counts = {};
    big.forEach(t => { counts[t.artist] = (counts[t.artist] || 0) + 1; });
    assert.ok(Math.max(...Object.entries(counts).filter(([a]) => a !== 'Seed Artist').map(([, n]) => n)) <= 5);
    const small = buildQueue(candidates, { batchSize: 20 });
    const smallCounts = {};
    small.forEach(t => { smallCounts[t.artist] = (smallCounts[t.artist] || 0) + 1; });
    assert.ok(Math.max(...Object.values(smallCounts)) <= 2);
  });

  test('sans seedArtist, le comportement reste celui d’avant (aucune place réservée)', () => {
    const tracks = buildQueue(pool(), { batchSize: 20 });
    assert.equal(tracks.length, 20);
  });
});

describe('garde-fou de cohérence et artiste de départ', () => {
  const seed = { artist: 'Seed Artist', tags: ['dream pop'], genres: ['pop'], eras: [2010] };

  test('les titres de l’artiste de départ passent même sans appui ni genre commun', () => {
    const own = { title: 'Own', artist: 'Seed Artist', genres: ['jazz'], eras: [1960], rawScores: { seedArtist: 1 } };
    const similar = { title: 'Sim', artist: 'Other', match: 0.5, rawScores: { trackSimilar: 1 } };
    const out = coherentCandidates([own, similar], seed);
    assert.ok(out.includes(own));
    assert.ok(out.includes(similar));
  });

  test('ils ne bloquent pas le repli sur les artistes proches', () => {
    const own = { title: 'Own', artist: 'Seed Artist', rawScores: { seedArtist: 1 } };
    const related = { title: 'Rel', artist: 'Other', tags: [], rawScores: { artistRelated: 1 } };
    const out = coherentCandidates([own, related], seed);
    assert.ok(out.includes(related), 'le repli artistRelated doit rester actif');
  });
});
