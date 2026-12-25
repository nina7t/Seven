const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const cache = require('../cache');
const { normalizeMoodTrack } = require('../moods');
const P = require('../ask-parse');
const A = require('../ask');
const { STYLES, CONTEXTS, DATED, findStyle } = require('../styles');
const { pageSources } = require('../genre-pages');

const ARTISTS = ['Angèle', 'Stromae', 'Drake', 'Daft Punk', 'Zaho de Sagazan', 'Jungle', 'Simon & Garfunkel', 'PNL', '2Pac', 'Tame Impala', 'Les Rita Mitsouko', 'Booba', 'The Weeknd', 'Pop Smoke', 'Miles Davis', 'Christine and the Queens', 'A$AP Rocky'];
const same = (a, b) => P.keyOf(a).replace(/\band\b|\s/g, '') === P.keyOf(b).replace(/\b(and|et)\b|\s/g, '');
const find = async name => ARTISTS.find(a => same(a, name)) || null;

/** Critères d'une phrase, sans les champs vides. */
async function read(text, previous = null, options = {}) {
  const parsed = await A.readAsk(text, { relative: !!previous, find });
  const { criteria: c, notes } = P.mergeAsk(previous, parsed, options);
  const out = {};
  for (const [k, v] of Object.entries(c)) {
    if (k === 'without') { for (const [w, l] of Object.entries(v)) if (l.length) out[`sans_${w}`] = l; }
    else if (Array.isArray(v) ? v.length : v) out[k] = v;
  }
  if (parsed.missed.length) out.missed = parsed.missed;
  return { out, notes: [...parsed.notes, ...notes] };
}

const PHRASES = [
  ['du jazz pour réviser', { genres: ['jazz'], moods: ['studieux'] }],
  ['Mets-moi du rap français des années 90', { genres: ['rap-fr'], decades: ['1990'] }],
  ['de la house entre 110 et 125 bpm', { genres: ['house'], bpm: { min: 110, max: 125 } }],
  ['techno 130bpm', { genres: ['techno'], bpm: { min: 126, max: 134 } }],
  ['110-125 bpm deep house', { genres: ['deep-house'], bpm: { min: 110, max: 125 } }],
  ['un son à 90 bpm minimum', { bpm: { min: 90, max: null } }],
  ['moins de 80 bpm, de la soul', { genres: ['soul'], bpm: { min: null, max: 80 } }],
  ['un truc rapide pour courir', { moods: ['courir'], bpm: { min: 140, max: 185 } }],
  ['pour courir à 160 bpm', { moods: ['courir'], bpm: { min: 156, max: 164 } }],
  ['quelque chose de lent', { bpm: { min: null, max: 90 } }],
  ['électro pas trop rapide', { genres: ['electro'], bpm: { min: null, max: 125 } }],
  ['des chansons tristes comme Angèle', { like: ['Angèle'], moods: ['triste'] }],
  ['une chanson triste', { moods: ['triste'] }],
  ['comme Angèle et Stromae mais plus calme', { like: ['Angèle', 'Stromae'], moods: ['calme'] }],
  ['comme Angèle, Stromae', { like: ['Angèle', 'Stromae'] }],
  ['dans le style de Daft Punk', { like: ['Daft Punk'] }],
  ['dans le style bossa', { genres: ['bossa-nova'] }],
  ['comme Jungle', { like: ['Jungle'] }],
  ['de la jungle', { genres: ['jungle'] }],
  ['artistes proches de Tame Impala, rapides', { like: ['Tame Impala'], bpm: { min: 125, max: null } }],
  ['du Stromae', { by: ['Stromae'] }],
  ['daft punk', { by: ['Daft Punk'] }],
  ['Pop Smoke', { by: ['Pop Smoke'] }],
  ['simon et garfunkel', { by: ['Simon & Garfunkel'] }],
  ['comme les Rita Mitsouko', { like: ['Les Rita Mitsouko'] }],
  ['du 2Pac', { by: ['2Pac'] }],
  ['mets zaho de sagazan', { by: ['Zaho de Sagazan'] }],
  ['christine and the queens', { by: ['Christine and the Queens'] }],
  ['du rap de Booba', { by: ['Booba'] }],
  ['du jazz et du Stromae', { genres: ['jazz'], by: ['Stromae'] }],
  ['de la soul sans rap ni reggae', { genres: ['soul'], sans_genres: ['rap', 'reggae'] }],
  ['pas de rap, du jazz', { genres: ['jazz'], sans_genres: ['rap'] }],
  ['sans rap et du jazz', { genres: ['jazz'], sans_genres: ['rap'] }],
  ['du rnb des années 2000 sans Drake', { genres: ['rnb'], decades: ['2000'], sans_artists: ['Drake'] }],
  ['du rock mais pas trop connu', { genres: ['rock'], popularity: -1 }],
  ['des tubes des années 80', { decades: ['1980'], popularity: 1 }],
  ['les classiques du jazz', { genres: ['jazz'], popularity: 1 }],
  ['du classique', { genres: ['classique'] }],
  ['électro que je ne connais pas', { genres: ['electro'], familiarity: 'new' }],
  ['fais-moi découvrir du funk', { genres: ['funk'], familiarity: 'new' }],
  ['des nouveautés rap', { genres: ['rap'], recent: true }],
  ['une heure de deep house', { genres: ['deep-house'], minutes: 60 }],
  ['1h30 de jazz tranquille', { genres: ['jazz'], moods: ['calme'], minutes: 90 }],
  ['une demi-heure de yoga', { moods: ['yoga'], minutes: 30 }],
  ['20 chansons pour une soirée', { moods: ['soiree'], count: 20 }],
  ['années 80 et 90', { decades: ['1980', '1990'] }],
  ['rock années 60, 70', { genres: ['rock'], decades: ['1960', '1970'] }],
  ['disco des années soixante-dix', { genres: ['disco'], decades: ['1970'] }],
  ['boom bap', { genres: ['boom-bap'] }],
  ['drum & bass', { genres: ['drum-and-bass'] }],
  ['R&B', { genres: ['rnb'] }],
  ['hip-hop jazzy', { genres: ['jazz-rap'] }],
  ['K-pop énergique', { genres: ['k-pop'], moods: ['energie'] }],
  ['du métal pour la muscu', { genres: ['metal'], moods: ['sport'] }],
  ['play some chill music for studying', { moods: ['calme', 'studieux'] }],
  ['surprends-moi', { open: true }],
  // Fautes, accents absents, majuscules
  ['reagge pour dormir', { genres: ['reggae'], moods: ['dormir'] }],
  ['REGAETON pr la soiree', { genres: ['reggaeton'], moods: ['soiree'] }],
  ['musique clasique pour etudier', { genres: ['classique'], moods: ['studieux'] }],
  ['tecnho annee 90', { genres: ['techno'], decades: ['1990'] }],
  ['electro melancoliqe', { genres: ['electro'], moods: ['triste'] }],
  // Rien, ou presque rien, de compris
  ['blorg zblurf', { missed: ['blorg zblurf'] }],
  ['asdkjh', { missed: ['asdkjh'] }],
  ['du jazz pour ma tortue', { genres: ['jazz'], missed: ['tortue'] }],
  ['comme Machinovitch', { missed: ['Machinovitch'] }],
  ['je sais pas trop, un truc cool', {}],
  ['?!…', {}],
  ['du <b>jazz</b> "zblurf"', { genres: ['jazz'], missed: ['b', 'b', 'zblurf'] }],
  ['', {}]
];

describe('demander à l’app : lecture d’une phrase', () => {
  for (const [text, expected] of PHRASES) {
    it(`« ${text} »`, async () => assert.deepEqual((await read(text)).out, expected));
  }

  it('ce qui est compris mais invérifiable est dit, pas appliqué', async () => {
    for (const [text, why] of [['du rock en français', null], ['chansons en français', /langue/], ['du jazz instrumental', /paroles/], ['techno ou trap', /« trap »/], ['chants de Noël', /Noël/],
      ['en 1985', /par décennie/], ['à 400 bpm', /échelle/], ['80 titres de jazz', /50 titres au plus/], ['moins de rap', /doser/]]) {
      const { notes } = await read(text);
      if (why) assert.match(notes.join(' '), why, text); else assert.deepEqual(notes, [], text);
    }
  });

  it('une faute rattrapée est annoncée', async () => {
    assert.match((await read('du clasique')).notes.join(), /clasique.*Classique/);
  });

  it('Deezer en panne : le nom reste non compris, et c’est dit', async () => {
    const r = await A.readAsk('comme Angèle', { find: async () => { throw new Error('quota'); } });
    assert.deepEqual([r.like, r.missed], [[], ['Angèle']]);
    assert.match(r.notes.join(), /pas pu vérifier/);
  });

  it('un texte très long ou piégé ne bloque pas', async () => {
    const t0 = Date.now();
    await read(`${'années 80 '.repeat(200)}`);
    await read('a '.repeat(5000));
    await read('zz '.repeat(120));
    assert.ok(Date.now() - t0 < 1500);
  });
});

describe('demander à l’app : affiner', () => {
  const base = { genres: ['rap'], like: ['Booba'], bpm: { min: 90, max: 120 }, popularity: -1, decades: ['2000'], minutes: 60 };
  const cases = [
    ['plus rapide', { bpm: { min: 115, max: null } }],
    ['un peu plus lent', { bpm: { min: null, max: 105 } }],
    ['10 bpm de plus', { bpm: { min: 100, max: 130 } }],
    ['moins connu', { popularity: -2 }],
    ['plus connu', { popularity: 1 }],
    ['ajoute du jazz', { genres: ['rap', 'jazz'] }],
    ['sans Drake', { sans_artists: ['Drake'] }],
    ['sans Booba', { like: undefined, sans_artists: ['Booba'] }],
    ['plutôt de la techno', { genres: ['techno'], like: undefined }],
    ['enlève le rap', { genres: undefined, sans_genres: ['rap'] }],
    ['années 80', { decades: ['1980'] }],
    ['ajoute les années 90', { decades: ['2000', '1990'] }],
    ['juste ses titres récents', { by: ['Booba'], like: undefined, genres: undefined, recent: true }],
    ['30 minutes', { minutes: 30 }],
    ['Make it more upbeat', { moods: ['bonne-humeur'] }],
    ['Play some artists I haven’t heard before', { familiarity: 'new' }],
    ['just his recent stuff', { by: ['Booba'], like: undefined, genres: undefined, recent: true }]
  ];
  for (const [text, change] of cases) {
    it(`« ${text} »`, async () => {
      const expected = { ...base, ...change };
      Object.keys(expected).forEach(k => expected[k] === undefined && delete expected[k]);
      assert.deepEqual((await read(text, base, { median: 110 })).out, expected);
    });
  }

  it('« plus calme » prend la place de « énergique »', async () => {
    assert.deepEqual((await read('plus calme', { moods: ['energie'] })).out, { moods: ['calme'] });
  });

  it('chaque puce se retire', async () => {
    const full = P.cleanCriteria({ ...base, by: ['Angèle: live'], moods: ['calme'], familiarity: 'new', recent: true, open: true, count: 10, without: { genres: ['pop'], moods: ['triste'], artists: ['Drake'] } });
    let c = full;
    const chips = P.describe(full);
    assert.equal(chips.length, 15);
    for (const { key } of chips) c = P.removeCriterion(c, key);
    assert.deepEqual(P.describe(c), []);
  });

  it('critères reçus de l’app : l’inconnu et le faux sont écartés', () => {
    const c = P.cleanCriteria({ genres: ['jazz', 'xx', '__proto__'], decades: ['1984', '1980'], by: [3, ' PNL '], bpm: { min: 130, max: 90 }, popularity: 9, without: 'x', minutes: 1e9 });
    assert.deepEqual([c.genres, c.decades, c.by, c.bpm, c.popularity, c.minutes], [['jazz'], ['1980'], ['PNL'], { min: 90, max: 130 }, 0, null]);
    assert.deepEqual(P.removeCriterion(null, '__proto__:x').genres, []);
    assert.deepEqual(P.removeCriterion({}, 'without').without, { genres: [], moods: [], artists: [] });
  });
});

describe('demander à l’app : données', () => {
  it('styles et ambiances : identifiants uniques, sources présentes', () => {
    for (const l of [STYLES, CONTEXTS]) {
      assert.equal(new Set(l.map(s => s.id)).size, l.length);
      l.forEach(s => assert.ok(s.label && s.sources.length && s.sources.every(Number.isInteger), s.id));
    }
    Object.keys(DATED).forEach(id => assert.ok(findStyle(id), id));
  });
});

describe('demander à l’app : choix des titres', () => {
  const bpmOf = id => (Number(id) % 3 ? 100 + (Number(id) % 60) : null);
  const TEMPO = { bpmOf, tempoIn: (id, lo, hi) => (bpmOf(id) >= lo && bpmOf(id) <= hi ? bpmOf(id) : null) };
  // Viviers fabriqués, posés en cache : aucun appel à Deezer.
  const put = (genre, make) => [...findStyle(genre).sources, ...pageSources(genre)].forEach((id, s) =>
    cache.set('search', String(id), 'mood-playlist', Array.from({ length: 30 }, (_, i) => normalizeMoodTrack({ id: s * 1000 + i + 1, title: `T${s}-${i}`, rank: 1000 * (i + 1), duration: 200, artist: { name: make(s, i) } }, id))));
  before(() => {
    put('techno', (s, i) => `Techno ${s}-${i >> 1}`);
    put('grunge', (s, i) => (i < 6 ? 'Techno 0-1' : `Grunge ${i}`));
    A.setBpm(TEMPO);
  });
  after(() => A.setBpm(null));
  const build = (c, o) => A.buildAsk(c, o);

  it('tempo : seulement des titres au tempo connu et dans les bornes', async () => {
    const r = await build({ genres: ['techno'], bpm: { min: 110, max: 125 } });
    assert.ok(r.tracks.length > 5);
    assert.ok(r.tracks.every(t => t.bpm >= 110 && t.bpm <= 125 && t.reason === 'Techno'));
    assert.ok(r.medianBpm >= 110 && r.medianBpm <= 125);
  });

  it('sans fichier de tempos : le critère n’est pas appliqué, et c’est dit', async () => {
    A.setBpm(null);
    const r = await build({ genres: ['techno'], bpm: { min: 110, max: 125 } });
    A.setBpm(TEMPO);
    assert.ok(r.tracks.length && r.tracks.every(t => t.bpm === null));
    assert.match(r.notes.join(), /tempo/);
  });

  it('50 titres au plus, deux par artiste, bloqués et rejetés absents', async () => {
    const r = await build({ genres: ['techno'] }, { blockedArtists: ['Techno 0-3'], dislikedKeys: ['techno12|t14'] });
    assert.equal(r.tracks.length, 50);
    const n = {};
    r.tracks.forEach(t => { n[t.artist] = (n[t.artist] || 0) + 1; });
    assert.ok(Math.max(...Object.values(n)) <= 2);
    assert.ok(!n['Techno 0-3'] && !r.tracks.some(t => t.normalizedKey === 'techno12|t14'));
  });

  it('exclusion : un artiste surtout présent côté demandé reste', async () => {
    const r = await build({ genres: ['techno'], without: { genres: ['grunge'] } });
    assert.ok(!r.tracks.some(t => t.artist.startsWith('Grunge')));
    const g = await build({ genres: ['grunge'], without: { genres: ['techno'] } });
    assert.ok(g.tracks.length > 5 && g.tracks.every(t => t.artist.startsWith('Grunge') || t.artist === 'Techno 0-1'));
  });

  it('à découvrir et déjà écoutés, d’après les goûts reçus', async () => {
    const taste = [{ name: 'Grunge 10', weight: 5 }, { name: 'Grunge 11', weight: 1 }];
    cache.set('similar', 'Grunge 10', 'mood-related', []); cache.set('similar', 'Grunge 11', 'mood-related', []);
    assert.ok(!(await build({ genres: ['grunge'], familiarity: 'new' }, { taste })).tracks.some(t => /Grunge 1[01]$/.test(t.artist)));
    const known = await build({ genres: ['grunge'], familiarity: 'known' }, { taste });
    assert.deepEqual(known.tracks.map(t => t.artist).sort(), ['Grunge 10', 'Grunge 11']);
    assert.match(known.notes.join(), /retire une puce/);
    assert.match(known.tracks[0].reason, /Tu l’écoutes déjà/);
  });

  it('moins connus : la part la moins écoutée ; un tube réédité n’en est pas un', () => {
    const t = (artist, rank) => ({ artist, title: `${artist}${rank}`, rank });
    const pool = [t('A', 900), t('A', 10), ...Array.from({ length: 30 }, (_, i) => t(`B${i}`, 100 + i))];
    const low = A.byPopularity(pool, -1);
    assert.equal(low.length, 13);
    assert.ok(!low.some(x => x.artist === 'A'));
    assert.equal(A.byPopularity(pool, 1)[0].rank, 900);
    assert.equal(A.byPopularity(pool, -2).length, 10);
  });

  it('moins connus d’un artiste : sans ses plus écoutés ni leurs autres versions', () => {
    const l = ['Tube', 'Autre tube', 'Face B', 'Tube (Acoustic)', 'Rare'].map(title => ({ title, artist: 'X' }));
    assert.deepEqual(A.beyondHits(l, 2).map(t => t.title), ['Face B', 'Rare']);
  });

  it('durée : au plus près', () => {
    const l = Array.from({ length: 30 }, () => ({ duration: 200 }));
    assert.equal(A.cutTo(l, 3600).tracks.length, 18);
    assert.equal(A.cutTo(l.slice(0, 2), 3600).total, 400);
  });

  it('rien compris : aucune liste, aucun critère', async () => {
    const r = await A.ask({ text: 'blorg zblurf', find });
    assert.deepEqual([r.understood, r.missed, r.tracks], [[], ['blorg zblurf'], []]);
  });

  it('affinage non compris : changed est faux, la liste d’avant reste à l’écran', async () => {
    const r = await A.ask({ text: 'blorg', previous: { genres: ['techno'] }, find });
    assert.deepEqual([r.changed, r.understood.map(u => u.label), r.tracks], [false, ['Techno'], []]);
  });

  it('puce retirée et « d’autres titres » relancent la liste', async () => {
    const r = await A.ask({ previous: { genres: ['techno'], popularity: 1 }, remove: 'popularity', find });
    assert.deepEqual(r.understood.map(u => u.key), ['genres:techno']);
    assert.equal(r.tracks.length, 50);
    assert.ok((await A.ask({ text: 'd’autres titres', previous: { genres: ['techno'] }, find })).tracks.length);
  });
});
