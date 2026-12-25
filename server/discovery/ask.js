// « Demander à l'app » : une phrase en français → des critères vérifiables → 50 titres au plus.
// Lecture par règles (ask-parse.js), sans IA ni service nouveau : Deezer vérifie les artistes
// et fournit les titres, bpm.js donne le tempo mesuré. Sans état serveur, comme les mix.
// Chaque titre porte une raison vraie : la sélection ou l'artiste qui l'a fait entrer.
const deezer = require('./providers/deezer');
const { PAGES, pageSources } = require('./genre-pages');
const { GENRES } = require('./genres');
const { findDecade, loadDecadePool } = require('./decades');
const { loadPool, fetchRelated, likedWeights, weighTracks, normalizeMoodTrack, artistKey } = require('./moods');
const { UNPLAYABLE, NOEL, patient, inBatches, neighbours, likedTracksOf, uniqueSongs, songKey, arrange } = require('./mixes');
const { freshTracks } = require('./taste-mixes');
const { findStyle, findContext, datedSources } = require('./styles');
const P = require('./ask-parse');
const cache = require('./cache');

// Le fichier de tempos peut manquer (serveur plus ancien) : l'app masque alors « Par tempo ».
let bpm = null;
try { bpm = require('./bpm'); } catch (_) { /* pas de tempo sur ce serveur */ }
const setBpm = b => { bpm = b; };   // bouchon des tests
const hasBpm = () => !!bpm && bpm.size !== 0;

const LIMIT = 50;
const FEW = 10;                    // en dessous, on dit que la demande est étroite
const MIN_FANS = 2000;             // nom cité sans « comme » : un mot quelconque a souvent un homonyme sur Deezer
const MIN_FANS_ASKED = 100;
const MAX_LOOKUPS = 10;
const NEAR = 15;                   // artistes proches lus par artiste demandé
const HITS = 10;                   // « moins connu » pour un artiste : sans ses dix titres les plus écoutés
const WIDE = 10;                   // voisins dont on lit aussi les voisins, si la liste est courte
const MAX_FAMILIAR = 0.4;          // au plus 20 titres sur 50 d'artistes déjà écoutés, comme les ambiances
const OWN_ARTISTS = 14;
const RECENT_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

// ── Artistes cités ──────────────────────────────────────────────────
/** Nom exact d'un artiste, null s'il n'existe pas ; lève une erreur si Deezer ne répond pas. */
async function lookup(name, asked) {
  const id = `${asked ? 'c' : 'l'}|${P.keyOf(name)}`;
  const cached = cache.get('similar', id, 'ask-artist');
  if (cached) return cached.name;
  let hit = null;
  for (const n of new Set([name, name.replace(/\s(et|and)\s/i, ' & ')])) {
    const a = await patient(() => deezer.findArtist(n));
    const same = a && (artistKey(n) ? artistKey(a.name) === artistKey(n) : a.name.toLowerCase() === n.toLowerCase());
    if (same && a.nbFan >= (asked ? MIN_FANS_ASKED : MIN_FANS)) { hit = a.name; break; }
  }
  cache.set('similar', id, 'ask-artist', { name: hit }, { ttl: DAY_MS });
  return hit;
}

/** Lit la phrase, vérifie les noms possibles, la relit avec ceux qui existent. */
async function readAsk(text, { known = [], relative = false, find = lookup } = {}) {
  const artists = new Map(known.map(n => [P.keyOf(n), n]).filter(([k]) => k));
  const notes = [];
  let parsed = P.parseAsk(text, { artists, relative });
  let left = MAX_LOOKUPS;
  for (let round = 0; round < 3 && parsed.candidates.length && left > 0; round++) {
    const before = artists.size;
    for (const { names, asked } of parsed.candidates) {
      for (const name of names) {
        const k = P.keyOf(name);
        if (artists.has(k)) { if (artists.get(k)) break; continue; }
        if (left-- <= 0) break;
        let hit = null;
        try { hit = await find(name, asked); } catch (_) { notes.push(`Je n’ai pas pu vérifier « ${name} » pour l’instant`); left = 0; }
        artists.set(k, hit);
        if (hit) break;
      }
    }
    if (artists.size === before) break;
    parsed = P.parseAsk(text, { artists, relative });
  }
  return { ...parsed, notes: [...parsed.notes, ...notes] };
}

// ── Viviers ─────────────────────────────────────────────────────────
const toTrack = t => ({
  title: t.title, artist: t.artist, artistId: t.artistId || null, album: t.album || null, duration: t.duration || null, image: t.image || null,
  normalizedKey: t.normalizedKey, deezerId: t.deezerId || t.ids?.deezer || null, rank: t.rank || null, source: t.source || null, date: t.date || null
});
const playable = t => !UNPLAYABLE.test(t.title) && !NOEL.test(t.title);

/** Un vivier : ses titres, et qui y joue (pour croiser « jazz » avec « années 60 »). */
function group(kind, id, label, tracks) {
  const artists = new Map();
  tracks.forEach(t => artists.set(artistKey(t.artist), (artists.get(artistKey(t.artist)) || 0) + 1));
  return { kind, id, label, tracks: tracks.map(toTrack).filter(playable), keys: new Set(tracks.map(t => t.normalizedKey)), artists };
}

/** `decades` : ajoute les sélections datées du genre, « rap des années 90 » en dépend. `wide` : toute la page du genre. */
async function loadGenre(id, decades = [], wide = false) {
  const g = findStyle(id);
  return group('genre', id, g.label, await loadPool({ ...g, sources: [...new Set([...g.sources, ...decades.flatMap(d => datedSources(id, d)), ...(wide ? pageSources(id) : [])])] }));
}

async function loadMood(id, crossed) {
  const c = findContext(id);
  return { ...group('mood', id, c.label, await loadPool({ sources: [...c.sources, ...(crossed ? c.taste : [])] })), minBpm: c.minBpm || null, stride: !!c.stride };
}

async function loadDecade(id, genres) {
  const d = findDecade(id);
  const dated = [...new Set(genres.flatMap(g => datedSources(g, id)))];
  const [own, base] = await Promise.all([dated.length ? loadPool({ sources: dated }) : [], d ? loadDecadePool(d) : []]);
  return group('decade', id, P.decadeLabel(id), [...own, ...base]);
}

// Genres où un tempo élevé fait vraiment bouger : à 150 bpm, un solo de jazz n'aide pas à courir.
const MOVING = ['rap-fr', 'rap-us', 'pop', 'afro', 'rock', 'electro', 'latino', 'house', 'techno', 'disco', 'k-pop'];
/** Vivier général, pour une demande sans genre : une sélection par genre, gardée 6 h. */
const loadGeneral = moving => inBatches(GENRES.filter(g => (moving ? MOVING.includes(g.id) : g.id !== 'classique')), 5, async g =>
  group('genre', g.id, g.label, await loadPool({ ...g, sources: g.sources.slice(0, 1) })));

/** Titres populaires des artistes les plus écoutés, pour « ce que j'aime ». */
async function loadOwn(taste, each = 15) {
  const lists = await inBatches(taste.slice(0, OWN_ARTISTS), 4, async ({ name }) => {
    try {
      const a = await neighbours(name);
      return a ? await topOf(a, each) : [];
    } catch (_) { return []; }
  });
  return group('own', 'own', '', lists.flat());
}

async function topOf(artist, limit) {
  const id = `${artist.id}|${limit}`;
  const cached = cache.get('search', id, 'ask-top');
  if (cached) return cached;
  const data = await patient(() => deezer.deezerGet(`/artist/${encodeURIComponent(artist.id)}/top?limit=${limit}`));
  const tracks = (data?.data || []).map(t => normalizeMoodTrack(t)).filter(t => t && artistKey(t.artist) === artistKey(artist.name)).map(toTrack).filter(playable);
  return cache.set('search', id, 'ask-top', tracks, { ttl: 6 * 60 * 60 * 1000 });
}

/** Titres d'un artiste au-delà de ses plus écoutés, autres versions de ceux-ci comprises. */
function beyondHits(tracks, n) {
  const songs = uniqueSongs(tracks);
  const hits = new Set(songs.slice(0, n).map(t => songKey(t.title, t.artist)));
  return songs.filter(t => !hits.has(songKey(t.title, t.artist)));
}

/** Titres d'un artiste demandé, et de ses proches pour « comme X ». */
async function loadArtist(name, mode, recent, popularity) {
  const a = await neighbours(name);
  if (!a) return null;
  const cast = [{ id: a.id, name: a.name, main: true }, ...(mode === 'like' ? a.related.slice(0, NEAR) : [])];
  const day = ms => new Date(ms).toISOString().slice(0, 10);
  const lists = await inBatches(cast, 5, async x => {
    const tracks = recent
      ? await freshTracks(x, day(Date.now() - RECENT_DAYS * DAY_MS), day(Date.now()), x.main ? 12 : 3, () => true).then(l => l.filter(t => artistKey(t.artist) === artistKey(x.name)).map(toTrack)).catch(() => [])
      : await topOf(x, x.main ? 100 : popularity < 0 ? 50 : 15).catch(() => []);
    return popularity < 0 && !recent ? beyondHits(tracks, HITS * -popularity) : tracks;
  });
  return { ...group(mode, a.name, a.name, lists.flat()), name: a.name, near: new Set(cast.map(x => artistKey(x.name))), wide: new Set(), related: a.related };
}

/** Voisins des voisins : « comme X, en plus calme » n'a souvent aucun titre parmi les 15 premiers. */
async function widen(g) {
  const lists = await inBatches(g.related.slice(0, WIDE), 4, a => patient(() => deezer.fetchSimilarArtistsById(a.id)).catch(() => []));
  [...g.related, ...lists.flat()].forEach(a => { if (!g.near.has(artistKey(a.name))) g.wide.add(artistKey(a.name)); });
}

// ── Choix des titres ────────────────────────────────────────────────
const bpmFor = t => (t.deezerId && bpm ? bpm.bpmOf(t.deezerId) : null);

/**
 * Garde la part la moins (ou la plus) écoutée du vivier : 40 %, puis 20 % si on insiste.
 * Un tube réédité a peu d'écoutes sur sa nouvelle version : le meilleur titre de l'artiste compte aussi.
 */
function byPopularity(tracks, level) {
  const best = new Map();
  tracks.forEach(t => best.set(artistKey(t.artist), Math.max(best.get(artistKey(t.artist)) || 0, t.rank || 0)));
  const fame = t => (level < 0 ? Math.max(t.rank, 0.9 * best.get(artistKey(t.artist))) : t.rank);
  const ranked = tracks.filter(t => t.rank).sort((a, b) => (level < 0 ? fame(a) - fame(b) : fame(b) - fame(a)));
  return ranked.slice(0, Math.max(Math.ceil(ranked.length * (Math.abs(level) > 1 ? 0.2 : 0.4)), Math.min(FEW, ranked.length)));
}

/** Tirage pondéré par les goûts, `quota(titre)` titres par artiste ; le quota s'ouvre si la liste est courte. */
function draw(pool, { liked, related, recentKeys }, quota, limit, capFamiliar, rand) {
  const ranked = weighTracks(pool, { liked, related, recentKeys })
    .map(c => ({ ...c, draw: Math.pow(rand() || Number.EPSILON, 1 / c.weight) })).sort((a, b) => b.draw - a.draw);
  let out = [];
  for (const [extra, capped] of [[0, capFamiliar], [1, capFamiliar], [2, false], [6, false]]) {
    const count = new Map();
    let familiar = 0;
    out = [];
    for (const { track, familiar: f } of ranked) {
      if (out.length >= limit) break;
      const k = artistKey(track.artist);
      if ((count.get(k) || 0) >= quota(track) + extra || (capped && f && familiar >= limit * MAX_FAMILIAR)) continue;
      count.set(k, (count.get(k) || 0) + 1);
      if (f) familiar += 1;
      out.push({ ...track, familiar: f });
    }
    if (out.length >= Math.min(limit, 20)) break;
  }
  return out;
}

/** Coupe au plus près de la durée demandée. */
function cutTo(tracks, seconds) {
  const out = [];
  let total = 0;
  for (const t of tracks) {
    const d = t.duration || 210;
    if (total && Math.abs(seconds - total) <= Math.abs(seconds - total - d)) break;
    out.push(t);
    total += d;
  }
  return { tracks: out, total };
}

const of = name => (/^[aeiouyàâéèêëîïôöùûü]/i.test(name) ? `d’${name}` : `de ${name}`);
const median = list => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };

/** Titres répondant à tous les critères. null si Deezer n'a rien donné du tout. */
async function buildAsk(criteria, { taste = [], likedTracks = [], blockedArtists = [], dislikedKeys = [], recentKeys = [], rand = Math.random } = {}) {
  const c = P.cleanCriteria(criteria);
  const notes = [];
  const list = async (items, fn) => (await inBatches(items, 3, fn)).filter(Boolean);
  const crossed = !!(c.genres.length || c.like.length || c.by.length);

  // Dates : seules les nouveautés d'un genre et les sorties d'un artiste sont datées.
  const dated = id => (id === 'rap' ? ['rap-fr', 'rap-us'] : [id]).filter(g => PAGES[g]);
  let recent = c.recent;
  if (recent && (c.moods.length || c.decades.length || c.genres.some(id => !dated(id).length))) {
    recent = false;
    notes.push(`Je ne connais pas les dates de sortie pour ${[...c.genres.filter(id => !dated(id).length).map(id => findStyle(id).label), ...c.moods.map(id => findContext(id).label), ...c.decades.map(P.decadeLabel)].join(', ')} : « récent » n’est pas appliqué`);
  }
  const tempo = c.bpm && hasBpm() ? c.bpm : null;
  if (c.bpm && !tempo) notes.push('Je ne connais pas encore le tempo des titres : il n’est pas appliqué');

  const fresh = async id => group('genre', id, findStyle(id).label, await loadPool({ sources: dated(id).map(g => PAGES[g].fresh) }));
  const genres = await list(c.genres, recent ? fresh : id => loadGenre(id, c.decades, !!tempo));   // un tempo précis écarte neuf titres sur dix
  const artistOr = mode => n => loadArtist(n, mode, recent, c.popularity).catch(e => { console.warn('[ask] artiste', e.message); notes.push(`Deezer n’a pas répondu pour ${n}`); return null; });
  const like = await list(c.like, artistOr('like'));
  const by = await list(c.by, artistOr('by'));
  const moods = await list(c.moods, id => loadMood(id, crossed));
  const decades = await list(c.decades, id => loadDecade(id, c.genres));
  if (c.decades.includes('1950') && !c.genres.includes('jazz')) notes.push('Années 50 : je n’ai de sélection qu’en jazz');

  // Sans genre, artiste, ambiance ni décennie, ou quand un tempo peut faire l'affaire : vivier général.
  const pools = [...genres, ...like, ...by, ...moods, ...decades];
  const openEnded = !c.genres.length && !c.like.length && !c.by.length && !c.decades.length && (!c.moods.length || (tempo && moods.some(m => m.minBpm)));
  let general = [];
  if (openEnded || (tempo && (like.length || by.length))) {
    general = recent ? await list(Object.keys(PAGES), fresh) : await loadGeneral(moods.length > 0);
  }
  const own = openEnded && !recent && c.familiarity === 'known' ? [await loadOwn(taste)] : [];
  for (const g of recent ? [...like, ...by] : []) if (!g.tracks.length) notes.push(`Aucune sortie trouvée depuis un an pour ${g.name}`);
  const all = [...pools, ...general, ...own];
  // Un artiste sans sortie récente ou une décennie sans sélection n'est pas une panne ; des playlists vides, si.
  if (!all.some(g => g.tracks.length) && [...genres, ...moods, ...general, ...decades.filter(d => d.id !== '1950')].length) return null;

  // Titres à écarter.
  const out = await list(c.without.genres, id => loadGenre(id));
  const outMoods = await list(c.without.moods, id => loadMood(id, false));
  const blocked = new Set([...blockedArtists, ...c.without.artists].map(artistKey).filter(Boolean));
  const disliked = new Set(dislikedKeys);
  const liked = likedWeights(taste);
  const heard = new Set([...liked.keys(), ...likedTracks.map(t => artistKey(t.artist))]);
  const wanted = k => genres.reduce((n, g) => n + (g.artists.get(k) || 0), 0);
  const allowed = t => {
    const k = artistKey(t.artist);
    if (blocked.has(k) || disliked.has(t.normalizedKey)) return false;
    // Un artiste présent des deux côtés (soul et rap) reste s'il est surtout du côté demandé.
    if (out.some(g => (g.artists.get(k) || 0) > 0 && (g.artists.get(k) || 0) >= wanted(k))) return false;
    if (outMoods.some(g => g.keys.has(t.normalizedKey))) return false;
    if (c.familiarity === 'new' && heard.has(k)) return false;
    if (c.familiarity === 'known' && !heard.has(k)) return false;
    return true;
  };

  // Chaque famille de critères doit être satisfaite ; à l'intérieur d'une famille, une suffit.
  const inGenre = t => genres.find(g => g.keys.has(t.normalizedKey)) || genres.find(g => g.artists.has(artistKey(t.artist)));
  const inLike = t => like.find(g => g.near.has(artistKey(t.artist))) || like.find(g => g.wide.has(artistKey(t.artist)));
  const inBy = t => by.find(g => artistKey(g.name) === artistKey(t.artist));
  const inMood = t => moods.find(g => g.keys.has(t.normalizedKey)) || moods.find(g => g.minBpm && (!t.bpm ? !!tempo : g.stride ? bpm.lively(t.deezerId) && !!bpm.tempoIn(t.deezerId, g.minBpm) : t.bpm >= g.minBpm));   // tempo inconnu : écarté plus bas, et compté
  // « Pour courir » : même tirés d'une sélection de course, les titres mesurés trop calmes sortent.
  const tooCalm = t => !!t.bpm && moods.some(m => m.stride) && bpm.energyOf(t.deezerId) !== null && !bpm.lively(t.deezerId);
  const inDecade = t => decades.find(g => g.keys.has(t.normalizedKey));
  const who = both => t => {
    if (by.length && inBy(t)) return true;
    if (by.length && !genres.length && !like.length) return false;
    if (genres.length && like.length) return both ? !!inGenre(t) && !!inLike(t) : !!inGenre(t) || !!inLike(t);
    if (genres.length) return !!inGenre(t);
    if (like.length) return !!inLike(t);
    return true;
  };
  const universe = uniqueSongs([...all.flatMap(g => g.tracks), ...(c.familiarity === 'known' ? likedPool(all, likedTracks) : [])])
    .map(t => ({ ...t, bpm: bpmFor(t) }))
    .filter(t => allowed(t) && !tooCalm(t) && (!moods.length || inMood(t)) && (!decades.length || inDecade(t)));
  let pool = universe.filter(who(true));
  if (like.length && (moods.length || decades.length || genres.length) && pool.length < FEW * 2) {
    await inBatches(like, 1, widen);
    pool = universe.filter(who(true));
  }
  let mixed = by.length > 0 && genres.length > 0;
  if (genres.length && like.length && pool.length < FEW) {
    pool = universe.filter(who(false));
    mixed = true;
    notes.push(`Presque aucun titre à la fois proche ${of(c.like.join(', '))} et ${genres.map(g => g.label).join(', ')} : je mélange les deux`);
  }
  if (tempo) {
    const timed = pool.filter(t => t.bpm);
    const unknown = pool.length - timed.length;
    pool = timed.map(t => ({ ...t, tempo: bpm.tempoIn(t.deezerId, tempo.min ?? P.BPM_MIN, tempo.max ?? P.BPM_MAX) })).filter(t => t.tempo);
    if (unknown > timed.length) notes.push(`Tempo inconnu pour ${unknown} titres : ils sont écartés`);
  }
  if (c.popularity > 0) pool = byPopularity(pool, c.popularity);
  else if (c.popularity) {
    // Les titres des artistes cités sont déjà passés par beyondHits.
    const cited = t => !!(inBy(t) || like.some(g => g.keys.has(t.normalizedKey)));
    pool = [...pool.filter(cited), ...byPopularity(pool.filter(t => !cited(t)), c.popularity)];
  }

  // Une demande sur un artiste précis n'est pas plafonnée à deux titres de lui.
  const onlyBy = by.length > 0 && !genres.length && !like.length;
  const quota = t => (inBy(t) ? (onlyBy ? LIMIT : 8) : like.length ? (c.like.some(n => artistKey(n) === artistKey(t.artist)) ? 6 : 4) : 2);
  const related = taste.length && !onlyBy && !c.like.length ? await fetchRelated(taste) : new Set();
  const limit = c.count || LIMIT;
  const cap = !onlyBy && c.familiarity !== 'known' && !c.like.length;
  const tastes = { liked, related, recentKeys: new Set(recentKeys) };
  let tracks;
  if (mixed) {
    // Moitié artistes, moitié genre : sinon le vivier du genre, dix fois plus grand, prend toute la place.
    const cited = t => !!(inBy(t) || inLike(t));
    const a = draw(pool.filter(cited), tastes, quota, Math.ceil(limit / 2), false, rand);
    tracks = [...a, ...draw(pool.filter(t => !cited(t)), tastes, quota, limit - a.length, cap, rand)];
  } else tracks = draw(pool, tastes, quota, limit, cap, rand);
  tracks = arrange(tracks, rand, c.by[0] || c.like[0] || null);
  if (c.minutes) {
    const cut = cutTo(tracks, c.minutes * 60);
    if (cut.tracks.length === tracks.length && cut.total < c.minutes * 60 * 0.9) notes.push(`La liste s’arrête à ${Math.round(cut.total / 60)} min : ${tracks.length >= LIMIT ? `${LIMIT} titres au plus par demande` : 'pas assez de titres pour la durée demandée'}`);
    tracks = cut.tracks;
  }
  if (tracks.some(t => t.tempo && t.tempo !== t.bpm)) notes.push('Certains titres battent deux fois moins vite, 80 bpm pour 160 : on y fait deux pas par temps');
  if (tracks.length < Math.min(FEW, limit) && !c.minutes) notes.push(tracks.length ? 'Peu de titres réunissent tous ces critères : retire une puce pour élargir' : 'Aucun titre ne réunit tous ces critères : retire une puce pour élargir');

  const reason = t => {
    const k = artistKey(t.artist);
    const parts = [];
    const b = inBy(t), l = inLike(t), g = inGenre(t), d = inDecade(t), m = inMood(t);
    if (b) parts.push(`Titre ${of(b.name)}`);
    else {
      if (l) parts.push(artistKey(l.name) === k ? `Titre ${of(l.name)}` : l.near.has(k) ? `Artiste proche ${of(l.name)}` : `Dans l’entourage ${of(l.name)}`);
      if (g) parts.push(recent ? `Nouveautés ${g.label}` : g.keys.has(t.normalizedKey) ? g.label : `Artiste ${g.label}`);
      if (!l && !g && general.length && !m?.keys.has(t.normalizedKey) && !d) { const x = general.find(x => x.keys.has(t.normalizedKey)); if (x) parts.push(recent ? `Nouveautés ${x.label}` : x.label); }
    }
    if (d) parts.push(d.label);
    if (m && m.keys.has(t.normalizedKey)) parts.push(m.label);
    if (t.date) parts.push(`Sorti en ${new Date(t.date).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' })}`);
    if (!b && parts.length < 3) {
      if (t.familiar || heard.has(k)) parts.push('Tu l’écoutes déjà');
      else if (related.has(k)) parts.push('Proche de tes artistes');
    }
    return parts.slice(0, 3).join(', ') || null;
  };
  return {
    tracks: tracks.map(t => ({ title: t.title, artist: t.artist, album: t.album, duration: t.duration, image: t.image, normalizedKey: t.normalizedKey,
      familiar: heard.has(artistKey(t.artist)), deezerId: t.deezerId, bpm: t.bpm || null, tempo: t.tempo || t.bpm || null, reason: reason(t) })),
    notes, total: pool.length, medianBpm: median(tracks.map(t => t.tempo || t.bpm).filter(Boolean))
  };
}

/** Titres likés des artistes présents dans les viviers : « ce que j'aime » les ajoute. */
function likedPool(groups, likedTracks) {
  const names = new Map(likedTracks.map(t => [artistKey(t.artist), t.artist]));
  return [...names].filter(([k]) => groups.some(g => g.artists.has(k))).flatMap(([, n]) => likedTracksOf(n, likedTracks)).map(toTrack);
}

/** Une demande entière. `previous` : critères de la réponse précédente ; `remove` : puce retirée. */
async function ask({ text = '', previous = null, remove = null, median: before = null, find, ...opts }) {
  const relative = !!previous && !P.isEmpty(P.cleanCriteria(previous));
  const known = [...(opts.taste || []).map(a => a.name), ...(opts.likedTracks || []).map(t => t.artist)];
  const parsed = text.trim() ? await readAsk(text, { known, relative, find }) : null;
  let { criteria, notes } = parsed ? P.mergeAsk(previous, parsed, { median: before }) : { criteria: P.cleanCriteria(previous), notes: [] };
  if (remove) criteria = P.removeCriterion(criteria, remove);
  const answer = { criteria, understood: P.describe(criteria), missed: parsed ? parsed.missed : [], notes: [...(parsed ? parsed.notes : []), ...notes], tracks: [], total: 0, medianBpm: null };
  // Affinage qui n'apporte rien de compris : on ne rejoue pas la même liste comme si de rien n'était.
  answer.changed = !parsed || parsed.reroll || JSON.stringify(criteria) !== JSON.stringify(P.cleanCriteria(previous));
  if ((P.isEmpty(criteria) && !criteria.minutes && !criteria.count) || !answer.changed) return answer;
  const built = await buildAsk(criteria, opts);
  if (!built) return null;
  return { ...answer, ...built, notes: [...answer.notes, ...built.notes] };
}

module.exports = { ask, MOVING, loadOwn, readAsk, buildAsk, beyondHits, byPopularity, cutTo, draw, hasBpm, setBpm, LIMIT };
