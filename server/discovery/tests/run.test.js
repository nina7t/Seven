const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../run');
const BPM = require('../bpm');
const cache = require('../cache');
const { normalizeMoodTrack } = require('../moods');
const { GENRES } = require('../genres');
const { pageSources } = require('../genre-pages');

const TYPES = Object.keys(R.TYPES);
const sum = (l, f) => l.reduce((n, x) => n + f(x), 0);
/** Tempo faux et prévisible : l'identifiant porte le bpm (milliers) et l'énergie (centaines : 0 = calme). */
const FAKE = {
  bpmOf: id => Math.floor(Number(id) / 10000) || null,
  energyOf: id => (Math.floor(Number(id) / 1000) % 10 ? 26 : 8),
  lively: id => FAKE.energyOf(id) >= 20,
  tempoIn: (id, min, max) => { const b = FAKE.bpmOf(id); return b >= min && b <= max ? b : min >= 134 && FAKE.lively(id) && b * 2 >= min && b * 2 <= max ? b * 2 : null; },
  LIVELY: 20
};

describe('courir : découpage de la séance', () => {
  it('durée respectée, rythme choisi = le plus soutenu, échauffement et retour au calme plus lents', () => {
    for (const type of TYPES) for (const minutes of [R.TYPES[type], 30, 45, 90]) {
      const p = R.planRun({ type, minutes, bpm: 160 });
      assert.ok(Math.abs(sum(p, x => x.seconds) - minutes * 60) <= p.length, `${type} ${minutes}`);
      assert.equal(Math.max(...p.map(x => x.bpm)), 160);
      assert.ok(p.every(x => x.effort === (x.bpm > 140)));
      assert.ok(!p[0].effort && !p.at(-1).effort && p.every(x => x.seconds >= 150), `${type} ${minutes}`);
    }
  });
  it('fractionné : un effort sur deux, jamais deux récupérations de suite', () => {
    const middle = R.planRun({ type: 'intervals', minutes: 45, bpm: 170 }).slice(1, -1);
    assert.ok(middle.length >= 7 && middle.every((p, i) => p.effort === (i % 2 === 0)));
  });
  it('réglages reçus de l’app : bornés, l’inconnu est remplacé', () => {
    assert.deepEqual(R.cleanRun({ type: 'constructor', minutes: 1e9, bpm: 12, genres: ['__proto__', 7], discovery: 'x' }), { type: 'steady', minutes: 90, bpm: 140, genres: [], discovery: 2 });
    assert.deepEqual(R.cleanRun({ type: 'intervals', minutes: 10, bpm: 165, genres: ['1980', 'pop', 'pop'], discovery: 4 }), { type: 'intervals', minutes: 20, bpm: 165, genres: ['pop', '1980'], discovery: 4 });
    assert.deepEqual(R.cleanRun(null), { type: 'steady', minutes: 30, bpm: 160, genres: [], discovery: 2 });
  });
});

describe('courir : tempo et énergie réels', () => {
  const ids = Object.keys(require('../data/bpm.json'));
  it('le demi-tempo ne sert que pour un rythme rapide et un titre qui bouge', () => {
    const at80 = ids.filter(id => BPM.bpmOf(id) === 80);
    const lively = at80.filter(id => BPM.lively(id)), calm = at80.filter(id => !BPM.lively(id));
    assert.ok(lively.length && calm.length);
    assert.equal(BPM.tempoIn(lively[0], 156, 164), 160);
    assert.equal(BPM.tempoIn(calm[0], 156, 164), null);
    assert.equal(BPM.tempoIn(lively[0], 100, 170), null);      // « autour de 135 » n'est pas une foulée doublée
    assert.equal(BPM.tempoIn(lively[0], 70, 90), 80);
    assert.equal(BPM.tempoIn('inconnu', 0, 300), null);
  });
  it('énergie mesurée pour la plupart des titres au rythme d’une foulée', () => {
    const stride = ids.filter(id => { const b = BPM.bpmOf(id); return (b >= 67 && b <= 95) || (b >= 134 && b <= 190); });
    assert.ok(stride.filter(id => BPM.energyOf(id) !== null).length > stride.length * 0.8);
  });
});

describe('courir : choix des titres', () => {
  // Vivier fabriqué, posé en cache : aucun appel à Deezer.
  before(() => {
    const g = GENRES.find(x => x.id === 'metal');
    let n = 0;
    [...new Set([...g.sources, ...pageSources('metal')])].forEach(source => cache.set('search', String(source), 'mood-playlist', Array.from({ length: 40 }, () => {
      const i = n++, bpm = [140, 150, 160, 80, 75, 145, 155, 120][i % 8];
      return normalizeMoodTrack({ id: bpm * 10000 + (i % 5 ? 1000 : 0) + (i % 1000), title: `Titre ${i}`, duration: 170 + (i % 9) * 12, artist: { name: `Groupe ${i % 90}` } }, source);
    })));
    // Côté rap : un artiste surtout rap, qui passe aussi dans le vivier demandé.
    const rap = GENRES.filter(x => x.id.startsWith('rap')).flatMap(x => x.sources);
    rap.forEach((source, s) => cache.set('search', String(source), 'mood-playlist', s ? [] : Array.from({ length: 30 }, (_, i) =>
      normalizeMoodTrack({ id: 9000000 + i, title: `Rap ${i}`, duration: 200, artist: { name: 'Groupe 7' } }, source))));
    R.setBpm(FAKE);
  });
  after(() => R.setBpm(BPM));
  const build = (run, o) => R.buildRun({ genres: ['metal'], minutes: 30, bpm: 160, ...run }, o);

  it('chaque titre est au rythme de sa phase, jamais un titre calme pendant l’effort', async () => {
    for (const type of TYPES) {
      const r = await build({ type });
      assert.equal(r.phases.length, R.planRun(r.run).length);
      for (const p of r.phases) for (const t of p.tracks) {
        assert.ok(Math.abs(t.tempo - p.bpm) <= 12, `${type} ${p.label} ${t.tempo}`);
        assert.ok(t.tempo === t.bpm || t.tempo === 2 * t.bpm);
        if (p.effort) assert.ok(FAKE.lively(t.deezerId));
      }
    }
  });
  it('durée à deux minutes près, sans doublon ni artiste deux fois de suite', async () => {
    for (const type of TYPES) for (const minutes of [20, 45, 90]) {
      const r = await build({ type, minutes }), all = r.phases.flatMap(p => p.tracks);
      assert.ok(Math.abs(r.seconds - minutes * 60) <= 120, `${type} ${minutes} : ${Math.round(r.seconds / 60)}`);
      assert.equal(new Set(all.map(t => t.normalizedKey)).size, all.length);
      assert.ok(all.every((t, i) => !i || t.artist !== all[i - 1].artist));
    }
  });
  it('artistes bloqués et titres rejetés absents ; « découvertes » écarte les artistes écoutés', async () => {
    const known = Array.from({ length: 30 }, (_, i) => ({ name: `Groupe ${i}`, weight: 1 }));
    const r = await build({ minutes: 60 }, { blockedArtists: ['Groupe 31', 'Groupe 32'] });
    assert.ok(!r.phases.some(p => p.tracks.some(t => ['Groupe 31', 'Groupe 32'].includes(t.artist))));
    // Goûts en cache : ni recherche ni artistes proches chez Deezer.
    known.forEach(a => cache.set('similar', a.name, 'mood-related', []));
    const fresh = await build({ minutes: 60, discovery: 4 }, { taste: known });
    assert.ok(fresh.phases.every(p => p.tracks.every(t => !t.familiar)));
  });
  it('aucun rap choisi : un artiste surtout rap n’entre pas', async () => {
    for (let i = 0; i < 5; i++) {
      const r = await build({ minutes: 90 });
      assert.ok(!r.phases.some(p => p.tracks.some(t => t.artist === 'Groupe 7')));
    }
  });
  it('vivier trop court : la séance s’arrête plus tôt et le dit', () => {
    const phases = R.planRun({ type: 'steady', minutes: 60, bpm: 160 });
    const two = [1400000, 1601000].map((id, i) => ({ weight: 1, track: { deezerId: String(id), title: `x${i}`, artist: `y${i}`, duration: 200 } }));
    assert.deepEqual(R.fillRun(phases, two).map(p => p.label), ['Échauffement', 'Allure régulière']);
  });
});
