// « Demander à l'app » : du texte aux critères, par règles et vocabulaire (ask-words.js).
// Fonctions pures, sans réseau : les noms d'artistes possibles ressortent dans `candidates`,
// ask.js les vérifie, puis relit la phrase avec `artists` (nom écrit → nom exact).
// Rien n'est deviné en silence : un mot inconnu ressort dans `missed`, une demande
// comprise mais invérifiable dans `notes`.
const W = require('./ask-words');
const { STYLES, CONTEXTS, findStyle, findContext, datedSources } = require('./styles');
const { GENRES } = require('./genres');

const MAX_TEXT = 300;
const MAX_TITLES = 50;
const BPM_MIN = 40, BPM_MAX = 220;
const STEP = 10;                 // « plus rapide » sans tempo moyen connu : on décale d'autant
// Seuils choisis par SEVENZ : au-delà de 125, presque toute la house et la techno ; sous 90, les ballades.
const TEMPO_LIMITS = { vfast: { min: 140, max: null }, fast: { min: 125, max: null }, slow: { min: null, max: 90 }, vslow: { min: null, max: 75 } };
const OPPOSITES = [['calme', 'energie'], ['calme', 'soiree'], ['calme', 'sport'], ['triste', 'bonne-humeur'], ['dormir', 'energie'], ['anti-stress', 'energie']];

const fold = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/œ/g, 'oe').replace(/æ/g, 'ae');

/** Lettres et chiffres séparés (« 120bpm », « 80s ») ; `cut` : ponctuation forte avant le mot. */
function tokenize(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(/\p{L}[\p{L}\p{M}]*|\p{N}+|[&$]/gu)) {
    out.push({ n: m[0] === '&' ? 'and' : fold(m[0]), s: m.index, e: m.index + m[0].length, cut: out.length > 0 && /[,;:.!?\n()+/<>"«»]/.test(text.slice(last, m.index)) });
    last = m.index + m[0].length;
  }
  return out;
}
const keyOf = text => tokenize(text).map(t => t.n).join(' ');

// ── Lexique ─────────────────────────────────────────────────────────
const LEXICON = new Map();       // premier mot → [{ words, item }], du plus long au plus court
const SINGLE = new Map();        // mots seuls, pour rattraper une faute de frappe
function add(phrases, item) {
  for (const p of W.list(phrases)) {
    const words = tokenize(p).map(t => t.n);
    if (!words.length) continue;
    const it = typeof item === 'function' ? item(p) : item;
    if (!LEXICON.has(words[0])) LEXICON.set(words[0], []);
    LEXICON.get(words[0]).push({ words, item: it });
    if (words.length === 1 && words[0].length >= 5 && it.t !== 'mark') SINGLE.set(words[0], it);
  }
}
// À longueur égale, le premier ajouté gagne.
add(W.NOT_NEGATIVE, { t: 'mark', v: 'stop' });
Object.entries(W.DECADE_WORDS).forEach(([id, w]) => add(w, { t: 'decade', id }));
Object.entries(W.GENRE_WORDS).forEach(([id, w]) => add(w, p => ({ t: 'genre', id, loose: W.LOOSE[p] || null })));
Object.entries(W.CONTEXT_WORDS).forEach(([id, w]) => add(w, { t: 'mood', id }));
Object.entries(W.TEMPO).forEach(([v, w]) => add(w, { t: 'tempo', v }));
Object.entries(W.POPULAR).forEach(([v, w]) => add(w, { t: 'pop', v: Number(v) }));
Object.entries(W.FAMILIAR).forEach(([v, w]) => add(w, { t: 'fam', v }));
add(W.RECENT, { t: 'recent' });
W.UNSUPPORTED.forEach(([w, why]) => add(w, { t: 'no', why }));
add(W.SURPRISE, { t: 'open' });
add(W.REROLL, { t: 'reroll' });
add(W.HIS, { t: 'his' });
add(W.NEGATIVE, { t: 'mark', v: 'neg' });
add(W.LIKE, { t: 'mark', v: 'like' });
add(W.ADD, { t: 'mark', v: 'add' });
add(W.REPLACE, { t: 'mark', v: 'replace' });
LEXICON.forEach(l => l.sort((a, b) => b.words.length - a.words.length));

function matchAt(tokens, i, free) {
  return (LEXICON.get(tokens[i].n) || []).find(({ words }) => words.every((w, k) =>
    tokens[i + k]?.n === w && free(i + k) && (!k || !tokens[i + k].cut))) || null;
}

/** Une lettre de trop, de moins, changée ou inversée ; deux à partir de huit lettres. */
function closeTo(a, b) {
  const max = Math.min(a.length, b.length) >= 8 ? 2 : 1;
  if (a[0] !== b[0] || Math.abs(a.length - b.length) > max) return false;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length] <= max;
}
function fuzzy(word) {
  if (word.length < 5) return null;
  for (const [w, item] of SINGLE) if (closeTo(word, w)) return item;
  return null;
}

// ── Nombres : tempo, décennies, durée, quantité ─────────────────────
const NUM = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, douze: 12, quinze: 15, vingt: 20, trente: 30, quarante: 40, quarante_cinq: 45, cinquante: 50 };
const N = `(\\d{1,3}|${Object.keys(NUM).join('|')})`;
const toNumber = s => (/^\d/.test(s) ? Number(s) : NUM[s]);
const BPM = '(?:bpms?|battements?(?: par minute)?)';
const SONGS = '(?:titres?|chansons?|morceaux?|musiques?|sons?|tracks?|songs?)';
const bpmItem = (min, max) => ({ t: 'bpm', min, max });
const century = d => (d.length === 4 ? Number(d) : Number(d) >= 30 ? 1900 + Number(d) : 2000 + Number(d));
const around = n => bpmItem(n - 4, n + 4);
const NUMBERS = [
  [/annees? ((?:19|20)?\d0(?: (?:(?:et|ou|a|puis|and) )?(?:les )?(?:annees )?(?:19|20)?\d0(?! (?:bpm|titres|chansons|morceaux|min|minutes|mn|h|heures)))*)/, m =>
    m[1].match(/\d+/g).map(d => ({ t: 'decade', id: String(century(d)) }))],
  [/(?:(?:entre|de) )?((?:19[3-9]|20[0-2])\d) (?:(?:et|a) )?((?:19[3-9]|20[0-2])\d)/, m => {
    const [a, b] = [Number(m[1]), Number(m[2])].sort((x, y) => x - y);
    const out = [];
    // « De 1980 à 1990 » : les années 80, pas les années 90.
    for (let d = a - a % 10; d < b || d === a - a % 10; d += 10) out.push({ t: 'decade', id: String(d), year: a % 10 || b % 10 ? `${a}-${b}` : null });
    return out;
  }],
  [/(?:annee )?((?:19[3-9]|20[0-2])\d)/, m => [{ t: 'decade', id: String(Number(m[1]) - Number(m[1]) % 10), year: Number(m[1]) % 10 ? m[1] : null }]],
  [new RegExp(`(\\d{1,2}) ${BPM} (?:de |en )?(plus|moins)(?! de)`), m => [{ t: 'tempo', v: m[2] === 'plus' ? 'fast' : 'slow', step: Number(m[1]) }]],
  [new RegExp(`(?:entre |de )?(\\d{2,3}) (?:et |a |ou )?(\\d{2,3}) ${BPM}`), m => [bpmItem(Number(m[1]), Number(m[2]))]],
  [/(?:tempo|bpm) (?:entre |de )?(\d{2,3}) (?:et |a )?(\d{2,3})/, m => [bpmItem(Number(m[1]), Number(m[2]))]],
  [new RegExp(`(?:plus de|au dessus de|au moins|minimum|min|a partir de|superieur a|over|above) (\\d{2,3})(?: ${BPM})`), m => [bpmItem(Number(m[1]), null)]],
  [new RegExp(`(\\d{2,3}) ${BPM} (?:minimum|min|et plus|ou plus|au moins)`), m => [bpmItem(Number(m[1]), null)]],
  [new RegExp(`(?:moins de|en dessous de|sous les|sous|maximum|max|jusqu a|au plus|inferieur a|under|below) (\\d{2,3})(?: ${BPM})`), m => [bpmItem(null, Number(m[1]))]],
  [new RegExp(`(\\d{2,3}) ${BPM} (?:maximum|max|et moins|ou moins|au plus)`), m => [bpmItem(null, Number(m[1]))]],
  [new RegExp(`(?:a |autour de |environ |vers |aux alentours de )?(\\d{2,3}) ${BPM}`), m => [around(Number(m[1]))]],
  [/(?:tempo|bpm) (?:de |a |autour de |vers |environ )*(\d{2,3})/, m => [around(Number(m[1]))]],
  [new RegExp(`entre (\\d{2,3}) et (\\d{2,3})(?! (?:min|mn|h|heure|titres|chansons|morceaux|ans))`), m => [bpmItem(Number(m[1]), Number(m[2]))]],
  [new RegExp(`${N} (?:h|heures?) et demie?`), m => [{ t: 'minutes', v: toNumber(m[1]) * 60 + 30 }]],
  [/(\d) h(?:eures?)? (\d{1,2})(?: (?:min|minutes|mn))?/, m => [{ t: 'minutes', v: Number(m[1]) * 60 + Number(m[2]) }]],
  [/(?:une )?demi heure/, () => [{ t: 'minutes', v: 30 }]],
  [/(?:trois|3) quarts? d heure/, () => [{ t: 'minutes', v: 45 }]],
  [/(?:un )?quart d heure/, () => [{ t: 'minutes', v: 15 }]],
  [new RegExp(`${N} (?:h|heures?|hours?)`), m => [{ t: 'minutes', v: toNumber(m[1]) * 60 }]],
  [new RegExp(`${N} (?:min|mins|minutes?|mn)`), m => [{ t: 'minutes', v: toNumber(m[1]) }]],
  [new RegExp(`${N} ${SONGS}`), m => (/^une?$/.test(m[1]) ? null : [{ t: 'count', v: toNumber(m[1]) }])]
];

function readNumbers(tokens, claim) {
  const starts = [];
  let line = '';
  tokens.forEach((t, i) => { if (i) line += ' '; starts.push(line.length); line += t.n; });
  for (const [re, make] of NUMBERS) {
    for (const m of line.matchAll(new RegExp(`(?<=^| )${re.source}(?= |$)`, 'g'))) {
      const i = starts.indexOf(m.index);
      const j = i + m[0].split(' ').length;
      const items = make(m);
      if (items) claim(i, j, items);
    }
  }
}

// ── Lecture d'une phrase ────────────────────────────────────────────
const JOIN = new Set(['et', 'ou', 'and', 'ni']);
const BRIDGE = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'the', 'of', 'et', 'and', 'n', 'y', 'e', 'a', 'to', 'in', 'on', 'my', 'from', 'aux', 'en']);
const ARTICLES = new Set(['du', 'de', 'des', 'd', 'la', 'le', 'les', 'l']);
const LIKE_STOP = new Set(['mais', 'sans', 'avec', 'en', 'pour', 'plus', 'moins', 'qui', 'que', 'dans', 'sauf', 'pas', 'plutot', 'ajoute', 'un', 'tres', 'trop', 'puis', 'par', 'annees', 'stp', 'svp', 'but', 'with', 'please']);
const DEGREE = new Set(['un', 'peu', 'beaucoup', 'encore', 'bien', 'bcp', 'nettement', 'legerement', 'tres', 'vraiment', 'si', 'aussi', 'assez', 'carrement', 'plus', 'moins', 'trop']);

/**
 * Lit une phrase. Rend les critères trouvés, `candidates` (groupes de noms d'artistes à
 * vérifier, du plus long au plus court), `missed` (morceaux non compris) et `notes`.
 */
function parseAsk(text, { artists = new Map(), relative = false } = {}) {
  const src = String(text || '').slice(0, MAX_TEXT);
  const tokens = tokenize(src);
  const owner = new Array(tokens.length).fill(null);
  const items = [];
  const candidates = [];
  const raw = (i, j) => src.slice(tokens[i].s, tokens[j - 1].e);
  const norm = (i, j) => tokens.slice(i, j).map(t => t.n).join(' ');
  const free = i => !owner[i];
  const claim = (i, j, list) => {
    if (i < 0 || !tokens.slice(i, j).every((_, k) => free(i + k))) return false;
    list.forEach(it => items.push({ ...it, i, j }));
    for (let k = i; k < j; k++) owner[k] = list[0] || { t: 'mark' };
    return true;
  };
  const strip = (i, j) => { const l = items.filter(it => it.i < j && it.j > i); l.forEach(it => { items.splice(items.indexOf(it), 1); for (let k = it.i; k < it.j; k++) owner[k] = null; }); };

  readNumbers(tokens, claim);
  // « Chanson » seul est le genre ; dans « une chanson triste », c'est un titre quelconque.
  if (norm(0, tokens.length) === 'chanson') claim(0, 1, [{ t: 'genre', id: 'chanson' }]);

  /** Nom d'artiste parmi des tranches [i, j), de la plus sûre à la moins sûre. */
  function tryArtist(spans, mode) {
    const seen = new Map(spans.map(([i, j]) => [norm(i, j), [i, j]]));
    for (const [k, [i, j]] of seen) {
      if (!artists.get(k)) continue;
      strip(i, j);
      claim(i, j, [{ t: 'artist', name: artists.get(k), mode }]);
      return j;
    }
    const open = [...seen].filter(([k]) => !artists.has(k)).map(([, [i, j]]) => raw(i, j));
    if (open.length) candidates.push({ names: open, asked: mode === 'like' });
    return 0;
  }

  /** « comme A et B » : le tout d'abord (« Simon et Garfunkel »), puis chaque nom. */
  function likeArtists(start) {
    let end = start;
    while (end < tokens.length && free(end) && !LIKE_STOP.has(tokens[end].n) && !(end > start && tokens[end].cut)) end++;
    if (end === start) return start;
    const spans = (a, b) => {
      let c = a;
      while (c < b - 1 && ARTICLES.has(tokens[c].n)) c++;
      const out = [];
      for (let j = Math.min(b, a + 6); j > c; j--) { out.push([a, j]); if (c > a) out.push([c, j]); }
      return out.filter(([i, j]) => !W.STOP.has(norm(i, j)) || j - i > 1 || artists.get(norm(i, j)));
    };
    const cuts = [];
    for (let k = start + 1; k < end - 1; k++) if (JOIN.has(tokens[k].n)) cuts.push(k);
    if (cuts.length) {
      const whole = artists.get(norm(start, end));
      if (whole) { claim(start, end, [{ t: 'artist', name: whole, mode: 'like' }]); return end; }
      if (!artists.has(norm(start, end))) candidates.push({ names: [raw(start, end)], asked: true });
    }
    let reached = start;
    [start, ...cuts.map(k => k + 1)].forEach((a, n) => {
      const b = cuts[n] ?? end;
      const got = tryArtist(spans(a, b), 'like');
      if (got) reached = Math.max(reached, got);
      // « dans le style bossa » : pas un artiste, le vocabulaire prendra la suite.
      else if (!tokens.slice(a, b).some((_, k) => W.STOP.has(tokens[a + k].n) || matchAt(tokens, a + k, free))) {
        claim(a, b, [{ t: 'missed', text: raw(a, b), artist: true }]);
        reached = b;
      }
    });
    return reached;
  }

  for (let i = 0; i < tokens.length;) {
    const m = free(i) && matchAt(tokens, i, free);
    if (!m) { i++; continue; }
    const j = i + m.words.length;
    claim(i, j, [m.item]);
    i = m.item.v === 'like' && m.item.t === 'mark' ? Math.max(j, likeArtists(j)) : j;
  }

  // Mots inconnus : un artiste cité sans « comme » (« du Stromae »), avec les mots voisins
  // qui peuvent faire partie de son nom (« Daft Punk »), sinon une faute de frappe.
  const unknown = i => i >= 0 && i < tokens.length && free(i) && !W.STOP.has(tokens[i].n);
  const word = i => i >= 0 && i < tokens.length && !tokens[i].cut && owner[i] && ['genre', 'mood', 'tempo', 'pop', 'no'].includes(owner[i].t);
  for (let i = 0; i < tokens.length; i++) {
    if (!unknown(i)) continue;
    let j = i + 1;
    for (;;) {
      if (unknown(j) && !tokens[j].cut) { j++; continue; }
      let k = j;
      while (k < tokens.length && k - j < 3 && !tokens[k].cut && free(k) && BRIDGE.has(tokens[k].n)) k++;
      if (k > j && unknown(k) && !tokens[k].cut) { j = k + 1; continue; }
      break;
    }
    const cuts = [];
    for (let k = i + 1; k < j - 1; k++) if (JOIN.has(tokens[k].n)) cuts.push(k);
    if (cuts.length && !artists.get(norm(i, j))) {
      if (!artists.has(norm(i, j))) candidates.push({ names: [raw(i, j)], asked: false });
      j = cuts[0];
    }
    let a = i, b = j;
    while (word(a - 1) && !tokens[a].cut && i - a < 2) a--;
    if (a > 0 && !tokens[a].cut && ['les', 'la', 'le', 'the', 'l'].includes(tokens[a - 1].n) && free(a - 1)) a--;
    while (word(b) && b - j < 2) b++;
    const spans = [];
    for (let len = b - a; len >= j - i; len--) for (let s = a; s + len <= b; s++) if (s <= i && s + len >= j) spans.push([s, s + len]);
    // « Stromae Angèle » ou un mot de trop collé au nom : on essaie aussi les débuts et fins.
    for (let len = Math.min(4, j - i - 1); len > 0; len--) for (const s of [i, j - len]) if (unknown(s) && unknown(s + len - 1)) spans.push([s, s + len]);
    if (tryArtist(spans.slice(0, 10), 'by')) { i--; continue; }
    for (let k = i; k < j; k++) {
      const it = unknown(k) && fuzzy(tokens[k].n);
      if (it) claim(k, k + 1, [{ ...it, typo: raw(k, k + 1) }]);
    }
    for (let k = i; k < j; k++) {
      if (!unknown(k)) continue;
      let e = k + 1;
      while (e < j && free(e)) e++;
      while (!unknown(e - 1)) e--;
      claim(k, e, [{ t: 'missed', text: raw(k, e) }]);
      k = e - 1;
    }
    i = j - 1;
  }

  return { ...readItems(items.sort((x, y) => x.i - y.i), tokens, relative), candidates };
}

/** Sens de chaque mot trouvé selon ce qui le précède : « sans », « plus », « moins », « trop ». */
function readItems(items, tokens, relative) {
  const out = {
    genres: [], moods: [], decades: [], like: [], by: [], without: { genres: [], moods: [], artists: [] },
    popularity: null, familiarity: null, recent: false, tempo: null, minutes: null, count: null, open: false,
    add: false, replace: false, reroll: false, his: false, missed: [], notes: []
  };
  const put = (list, v) => { if (!list.includes(v)) list.push(v); };
  let neg = false, mark = '', previous = null;
  for (const it of items) {
    const between = previous ? tokens.slice(previous.j, it.i).map(t => t.n) : [];
    const cut = previous && tokens.slice(previous.j, it.i + 1).some(t => t.cut);
    // « sans rap ni reggae » continue ; « sans rap, du jazz », « sans rap et du jazz » non.
    if (cut || between.includes('mais')) neg = false;
    else if (neg && previous?.t !== 'mark' && !/^(ni|ou|et)( de| d)?$/.test(between.join(' '))) neg = false;
    let g = it.i - 1;
    const degrees = [];
    while (g >= 0 && !tokens[g + 1].cut && DEGREE.has(tokens[g].n)) degrees.push(tokens[g--].n);
    const less = degrees.includes('moins'), more = degrees.includes('plus'), too = degrees.includes('trop') && !neg;
    const before = previous;
    previous = it;
    const quote = tokens.slice(it.i, it.j).map(t => t.n).join(' ');

    if (it.t === 'mark') {
      if (it.v === 'neg') { neg = true; mark = quote; }
      if (it.v === 'add') out.add = true;
      if (it.v === 'replace') out.replace = true;
      continue;
    }
    if (it.typo && it.t !== 'no') out.notes.push(`J’ai lu « ${it.typo} » comme « ${labelOf(it)} »`);
    if (it.t === 'missed') out.missed.push(it.text);
    else if (it.t === 'no') { if (!out.notes.includes(it.why)) out.notes.push(it.why); }
    else if (it.t === 'genre') {
      const off = neg || less || too;
      put(off ? out.without.genres : out.genres, it.id);
      if (off && (less || /moins/.test(mark))) out.notes.push(`Je ne sais pas doser : « moins de ${findStyle(it.id).label.toLowerCase()} » le retire`);
      else if (it.loose && !off) out.notes.push(`Pas de sélection « ${it.loose} » : j’ai pris ${findStyle(it.id).label}, le plus proche`);
    }
    else if (it.t === 'mood') put(neg || less || too ? out.without.moods : out.moods, it.id);
    else if (it.t === 'decade') {
      if (neg) { out.notes.push(`Je ne sais pas exclure une décennie (${quote})`); continue; }
      put(out.decades, it.id);
      if (it.year) out.notes.push(`Je trie par décennie, pas par année (${it.year})`);
    }
    else if (it.t === 'artist') {
      // « Comme Angèle, Stromae » : le second aussi.
      if (it.mode === 'by' && before?.t === 'artist' && before.mode === 'like' && between.every(w => JOIN.has(w))) it.mode = 'like';
      put(neg ? out.without.artists : out[it.mode], it.name);
      // « Du rap de Booba » : ses titres à lui, pas du rap en général.
      if (!neg && it.mode === 'by' && before?.t === 'genre' && /^(de|d|des|du|by)$/.test(between.join(' '))) out.genres = out.genres.filter(id => id !== before.id);
    }
    else if (it.t === 'pop') out.popularity = { v: neg || less || too ? -it.v : it.v, relative: more || less || too };
    else if (it.t === 'fam') out.familiarity = neg ? (it.v === 'new' ? 'known' : 'new') : it.v;
    else if (it.t === 'recent') { if (neg || less) out.notes.push('Je ne connais pas la date exacte des titres : précise plutôt une décennie'); else out.recent = true; }
    else if (it.t === 'bpm') {
      const [lo, hi] = it.min && it.max && it.min > it.max ? [it.max, it.min] : [it.min, it.max];
      if ([lo, hi].some(n => n !== null && (n < BPM_MIN || n > BPM_MAX))) out.notes.push(`Ce tempo sort de l’échelle (${BPM_MIN} à ${BPM_MAX} bpm)`);
      else out.tempo = { min: lo, max: hi };
    }
    else if (it.t === 'tempo') {
      const flip = neg || less || too;
      const quick = it.v === 'fast' || it.v === 'vfast';
      if (it.step || (relative && (more || less || too))) out.tempo = { shift: quick !== flip ? 1 : -1, step: it.step || null };
      // « Pas trop rapide » n'est pas « lent » : seulement la borne opposée.
      else if (neg) out.tempo = quick ? { min: null, max: TEMPO_LIMITS.fast.min } : { min: TEMPO_LIMITS.slow.max, max: null };
      else out.tempo = { ...TEMPO_LIMITS[flip ? (quick ? 'slow' : 'fast') : it.v], word: true };
    }
    else if (it.t === 'minutes') out.minutes = Math.min(Math.max(it.v, 5), 300);
    else if (it.t === 'count') {
      out.count = Math.min(Math.max(it.v, 1), MAX_TITLES);
      if (it.v > MAX_TITLES) out.notes.push(`${MAX_TITLES} titres au plus par demande`);
    }
    else if (it.t === 'open') out.open = true;
    else if (it.t === 'reroll') out.reroll = true;
    else if (it.t === 'his') out.his = true;
  }
  out.notes = [...new Set(out.notes)];
  return out;
}

// ── Critères ────────────────────────────────────────────────────────
const empty = () => ({
  genres: [], moods: [], decades: [], like: [], by: [], without: { genres: [], moods: [], artists: [] },
  popularity: 0, familiarity: null, recent: false, bpm: null, minutes: null, count: null, open: false
});

/** Critères reçus de l'app : on ne garde que ce qu'on connaît. */
function cleanCriteria(c) {
  const out = empty();
  if (!c || typeof c !== 'object') return out;
  const ids = (v, ok, max) => [...new Set(Array.isArray(v) ? v.map(String).filter(ok) : [])].slice(0, max);
  const names = v => [...new Set((Array.isArray(v) ? v : []).filter(n => typeof n === 'string' && n.trim() && n.length < 200).map(n => n.trim()))].slice(0, 5);
  const range = (v, lo, hi) => (Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v) : null);
  out.genres = ids(c.genres, id => !!findStyle(id), 6);
  out.moods = ids(c.moods, id => !!findContext(id), 4);
  out.decades = ids(c.decades, id => /^(19[5-9]0|20[0-2]0)$/.test(id), 7);
  out.like = names(c.like);
  out.by = names(c.by);
  out.without = { genres: ids(c.without?.genres, id => !!findStyle(id), 6), moods: ids(c.without?.moods, id => !!findContext(id), 4), artists: names(c.without?.artists) };
  out.popularity = range(c.popularity, -2, 2) || 0;
  out.familiarity = ['new', 'known'].includes(c.familiarity) ? c.familiarity : null;
  out.recent = c.recent === true;
  const min = range(c.bpm?.min, BPM_MIN, BPM_MAX), max = range(c.bpm?.max, BPM_MIN, BPM_MAX);
  out.bpm = min === null && max === null ? null : { min: min !== null && max !== null ? Math.min(min, max) : min, max: min !== null && max !== null ? Math.max(min, max) : max };
  out.minutes = range(c.minutes, 5, 300);
  out.count = range(c.count, 1, MAX_TITLES);
  out.open = c.open === true;
  return out;
}

const LISTS = ['genres', 'moods', 'decades', 'like', 'by'];
const isEmpty = c => !LISTS.some(k => c[k].length) && !Object.values(c.without).some(l => l.length) &&
  !c.popularity && !c.familiarity && !c.recent && !c.bpm && !c.open;

function shiftTempo(before, { shift, step }, median) {
  const clamp = n => (n === null ? null : Math.min(Math.max(n, BPM_MIN), BPM_MAX));
  if (step && before) return { min: before.min && clamp(before.min + shift * step), max: before.max && clamp(before.max + shift * step) };
  // Une moitié de la liste précédente était au-dessus du tempo médian : on ne garde que ce côté.
  const pivot = median ? Math.round(median) : shift > 0 ? (before?.min ?? TEMPO_LIMITS.fast.min - STEP) : (before?.max ?? TEMPO_LIMITS.slow.max + STEP);
  return shift > 0 ? { min: clamp(pivot + (step || 5)), max: null } : { min: null, max: clamp(pivot - (step || 5)) };
}

/** Critères d'une demande, seule ou venant affiner la précédente. */
function mergeAsk(previous, parsed, { median = null } = {}) {
  const c = cleanCriteria(previous);
  const notes = [];
  const union = (a, b) => [...new Set([...a, ...b])];
  const minus = (a, b) => a.filter(x => !b.includes(x));
  const same = (a, b) => fold(a) === fold(b);
  const isNew = !previous || isEmpty(c);

  if (parsed.his) {
    if (c.like.length || c.by.length) { c.by = union(c.by, c.like); c.like = []; c.genres = []; }
    else notes.push('Je ne sais pas de quel artiste tu parles');
  }
  if (parsed.replace) {
    // « Plutôt du jazz » remplace le genre et les artistes, pas la durée ni le tempo.
    if (parsed.genres.length || parsed.by.length || parsed.like.length) { c.genres = []; c.like = []; c.by = []; }
    if (parsed.moods.length) c.moods = [];
  }
  c.genres = union(minus(c.genres, parsed.without.genres), parsed.genres);
  // Une nouvelle ambiance ou décennie prend la place de l'ancienne, sauf « ajoute… ».
  if (parsed.moods.length) c.moods = parsed.add ? union(c.moods, parsed.moods) : parsed.moods;
  c.moods = minus(c.moods, parsed.without.moods);
  for (const [a, b] of OPPOSITES) for (const [x, y] of [[a, b], [b, a]]) {
    if (parsed.moods.includes(x) && !parsed.moods.includes(y)) c.moods = minus(c.moods, [y]);
  }
  if (parsed.decades.length) c.decades = parsed.add ? union(c.decades, parsed.decades) : parsed.decades;
  const gone = parsed.without.artists;
  const keep = l => l.filter(n => !gone.some(g => same(g, n)));
  c.like = union(keep(c.like), parsed.like).slice(0, 5);
  c.by = union(keep(c.by), parsed.by).slice(0, 5);
  c.without = {
    genres: union(minus(c.without.genres, parsed.genres), parsed.without.genres),
    moods: union(minus(c.without.moods, parsed.moods), parsed.without.moods),
    artists: union(c.without.artists.filter(n => ![...parsed.like, ...parsed.by].some(x => same(x, n))), gone).slice(0, 5)
  };
  if (parsed.popularity) {
    const { v, relative } = parsed.popularity;
    c.popularity = relative && !isNew ? Math.min(Math.max(Math.sign(c.popularity) === v ? c.popularity + v : v, -2), 2) : v;
  }
  if (parsed.familiarity) c.familiarity = parsed.familiarity;
  if (parsed.recent) c.recent = true;
  // « Pour courir » apporte son tempo, affiché et retirable comme les autres critères.
  const own = parsed.moods.map(id => findContext(id).bpm).find(Boolean);
  if (parsed.tempo?.shift) c.bpm = shiftTempo(c.bpm, parsed.tempo, median);
  else if (parsed.tempo?.word && own && (parsed.tempo.min || 0) <= own.max && parsed.tempo.max === null) c.bpm = { min: Math.max(parsed.tempo.min, own.min), max: own.max };
  else if (parsed.tempo) c.bpm = parsed.tempo;
  else if (own && (!c.bpm || isNew)) c.bpm = { ...own };
  if (parsed.minutes) { c.minutes = parsed.minutes; c.count = null; }
  if (parsed.count) { c.count = parsed.count; c.minutes = null; }
  if (parsed.open) c.open = true;
  return { criteria: cleanCriteria(c), notes };
}

const decadeLabel = id => `Années ${Number(id) < 2000 ? id.slice(2) : id}`;
const labelOf = it => ({ genre: () => findStyle(it.id).label, mood: () => findContext(it.id).label, decade: () => decadeLabel(it.id),
  tempo: () => (/fast/.test(it.v) ? 'rapide' : 'lent'), pop: () => (it.v > 0 ? 'connu' : 'peu connu'), fam: () => (it.v === 'new' ? 'à découvrir' : 'ce que tu écoutes'), recent: () => 'récent' }[it.t] || (() => '…'))();

function bpmLabel({ min, max }) {
  if (min !== null && max !== null) return max - min <= 8 ? `Autour de ${Math.round((min + max) / 2)} bpm` : `${min} à ${max} bpm`;
  return min !== null ? `${min} bpm et plus` : `${max} bpm et moins`;
}
function minutesLabel(m) {
  const h = Math.floor(m / 60), r = m % 60;
  return `Environ ${h ? `${h} h${r ? ` ${String(r).padStart(2, '0')}` : ''}` : `${r} min`}`;
}

/** Critères en clair : une puce par critère, `key` sert à la retirer. */
function describe(c) {
  const out = [];
  const each = (list, kind, label) => list.forEach(v => out.push({ key: `${kind}:${v}`, label: label(v) }));
  each(c.by, 'by', v => v);
  each(c.like, 'like', v => `Comme ${v}`);
  each(c.genres, 'genres', v => findStyle(v).label);
  each(c.moods, 'moods', v => findContext(v).label);
  each(c.decades, 'decades', decadeLabel);
  if (c.bpm) out.push({ key: 'bpm', label: bpmLabel(c.bpm) });
  if (c.recent) out.push({ key: 'recent', label: 'Sorties récentes' });
  if (c.popularity) out.push({ key: 'popularity', label: { '-2': 'Encore moins connus', '-1': 'Moins connus', 1: 'Plus connus', 2: 'Les plus connus' }[c.popularity] });
  if (c.familiarity) out.push({ key: 'familiarity', label: c.familiarity === 'new' ? 'Artistes à découvrir' : 'Artistes que tu écoutes' });
  if (c.open) out.push({ key: 'open', label: 'Au hasard' });
  each(c.without.genres, 'without.genres', v => `Sans ${findStyle(v).label.replace(/^(?!R&B)./, l => l.toLowerCase())}`);
  each(c.without.moods, 'without.moods', v => `Sauf ${findContext(v).label.toLowerCase()}`);
  each(c.without.artists, 'without.artists', v => `Sans ${v}`);
  if (c.minutes) out.push({ key: 'minutes', label: minutesLabel(c.minutes) });
  if (c.count) out.push({ key: 'count', label: `${c.count} titre${c.count > 1 ? 's' : ''}` });
  return out;
}

/** Retire une puce. */
function removeCriterion(criteria, key) {
  const c = cleanCriteria(criteria);
  const [path, ...rest] = String(key).split(':');
  const value = rest.join(':');
  const [a, b] = path.split('.');
  if (b && c[a]?.[b]) c[a][b] = c[a][b].filter(v => v !== value);
  else if (Array.isArray(c[a])) c[a] = c[a].filter(v => v !== value);
  else if (a in c && a !== 'without') c[a] = empty()[a];
  return c;
}

module.exports = { parseAsk, mergeAsk, cleanCriteria, removeCriterion, describe, isEmpty, keyOf, tokenize, bpmLabel, decadeLabel, GENRES, STYLES, CONTEXTS, datedSources, MAX_TITLES, BPM_MIN, BPM_MAX };
