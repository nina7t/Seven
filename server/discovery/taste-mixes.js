// Mix de l'accueil qui ne partent pas d'un seul artiste : « Mix Jazz », « Mix Années 1990 »,
// la playlist du moment de la journée et le Radar des sorties. Mêmes principes que mixes.js :
// goûts reçus avec la requête et jamais gardés, viviers en cache, 50 titres au plus.
const cache = require('./cache');
const deezer = require('./providers/deezer');
const { GENRES, findGenre } = require('./genres');
const { DECADES, findDecade, loadDecadePool } = require('./decades');
const { findMood, loadPool, loadTastePool, fetchRelated, likedWeights, pickMoodTracks, artistKey } = require('./moods');
const { trackTitleKey } = require('./seed');
const { LIMIT, MIN_TRACKS, UNPLAYABLE, NOEL, patient, inBatches, neighbours, uniqueSongs, songKey, arrange, likedTracksOf } = require('./mixes');

const KINDS = ['genre', 'decade', 'moment', 'radar'];

// ── Genres et décennies selon les goûts ─────────────────────────────
const INDEX_SOURCES = 3;          // sources lues par genre pour savoir qui y joue : 63 playlists au lieu de 105
const INDEX_PAUSE_MS = 400;       // quota Deezer de 50 appels par 5 s, partagé avec la lecture : on laisse de la place
const INDEX_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_GENRES = 4;
const MIN_FANS = { genre: 2, decade: 3 };   // artistes aimés qu'il faut retrouver dans le vivier
const NOW_DECADE = '2020';        // « Années 2020 » recouvrirait tous les autres mix

/** Qui joue dans quoi : { artists: Map(clé → { name, genre: Map, decade: Map }), tops: Map(« genre:jazz » → noms) }. */
function indexPools(pools) {
  const artists = new Map();
  const tops = new Map();
  for (const { kind, key, tracks } of pools) {
    const count = new Map();
    for (const t of tracks) {
      const k = artistKey(t.artist);
      if (!k) continue;
      if (!artists.has(k)) artists.set(k, { name: t.artist, genre: new Map(), decade: new Map() });
      const spots = artists.get(k)[kind];
      spots.set(key, (spots.get(key) || 0) + 1);
      count.set(t.artist, (count.get(t.artist) || 0) + 1);
    }
    tops.set(`${kind}:${key}`, [...count].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name]) => name));
  }
  return { artists, tops };
}

let pendingIndex = null;
function tasteIndex() {
  const cached = cache.get('search', 'all', 'mix-index');
  if (cached) return Promise.resolve(cached);
  pendingIndex = pendingIndex || (async () => {
    const pools = [];
    for (const g of GENRES) {
      pools.push({ kind: 'genre', key: g.id, tracks: await loadPool({ ...g, sources: g.sources.slice(0, INDEX_SOURCES) }) });
      await new Promise(r => setTimeout(r, INDEX_PAUSE_MS));
    }
    for (const d of DECADES.filter(d => d.id !== NOW_DECADE)) pools.push({ kind: 'decade', key: d.id, tracks: await loadDecadePool(d, { stable: true }) });
    const index = indexPools(pools);
    // Viviers incomplets (Deezer en panne) : on répond avec, mais on ne les retient pas.
    return pools.some(p => !p.tracks.length) ? index : cache.set('search', 'all', 'mix-index', index, { ttl: INDEX_TTL_MS });
  })().finally(() => { pendingIndex = null; });
  return pendingIndex;
}

/**
 * Genres et décennies que les goûts justifient, du plus au moins marqué. Un artiste se
 * partage entre ses genres au prorata de ses titres : présent partout, il ne pèse nulle part.
 */
function rankTastes(index, artists) {
  const groups = new Map();
  for (const { name, weight } of artists) {
    const found = index.artists.get(artistKey(name));
    if (!found) continue;
    for (const kind of ['genre', 'decade']) {
      const total = [...found[kind].values()].reduce((a, b) => a + b, 0);
      for (const [key, n] of found[kind]) {
        const id = `${kind}:${key}`;
        const g = groups.get(id) || { kind, key, score: 0, fans: [] };
        const w = Math.sqrt(weight) * n / total;   // racine : un artiste très écouté ne décide pas seul
        g.score += w;
        g.fans.push({ name, w, n });
        groups.set(id, g);
      }
    }
  }
  const ranked = [...groups.values()].filter(g => g.fans.length >= MIN_FANS[g.kind]).sort((a, b) => b.score - a.score);
  ranked.forEach(g => g.fans.sort((a, b) => b.w - a.w));
  return [...ranked.filter(g => g.kind === 'genre').slice(0, MAX_GENRES), ...ranked.filter(g => g.kind === 'decade').slice(0, 1)];
}

/**
 * Mix à proposer sur l'accueil : [{ kind, key, artists: [3 noms], picture }]. Le premier artiste
 * donne la photo : de préférence un artiste qui n'a pas déjà son propre mix à côté (`shown`).
 */
async function pickTasteMixes({ artists = [], shown = [] } = {}) {
  if (!artists.length) return [];
  const index = await tasteIndex();
  const seen = shown.map(artistKey);
  const used = new Set();
  // Sans mix à lui d'abord, puis ceux dont la carte est la plus loin dans la rangée.
  const rank = n => (used.has(artistKey(n)) ? 100 : seen.includes(artistKey(n)) ? seen.length - seen.indexOf(artistKey(n)) : 0);
  const out = [];
  for (const g of rankTastes(index, artists)) {
    const fans = g.fans.map(f => f.name);
    // Parmi les plus représentatifs seulement : un artiste de passage dans le genre n'en est pas le visage.
    const main = g.fans.filter(f => f.n > 1 && f.w >= g.fans[0].w / 2);
    const order = (main.length ? main : g.fans).map(f => f.name).sort((a, b) => rank(a) - rank(b));   // tri stable
    let lead = order[0], picture = null;
    for (const name of order.slice(0, 3)) {
      const a = await neighbours(name).catch(() => null);
      if (a?.picture) { lead = name; picture = a.picture; break; }
    }
    used.add(artistKey(lead));
    const names = [], keys = new Set();
    for (const n of [lead, ...fans, ...index.tops.get(`${g.kind}:${g.key}`)]) {
      if (names.length < 3 && !keys.has(artistKey(n))) { keys.add(artistKey(n)); names.push(n); }
    }
    out.push({ kind: g.kind, key: g.key, artists: names, picture });
  }
  return out;
}

const clean = ({ title, artist, album, duration, image, normalizedKey, familiar, source, fromTaste }) =>
  ({ title, artist, album, duration, image, normalizedKey, familiar: !!familiar, source, fromTaste });

/**
 * Tirage dosé comme les ambiances (2 titres par artiste, 40 % d'artistes déjà aimés au plus),
 * où chaque artiste annoncé sur la carte garde une place ; le premier ouvre la liste.
 */
function drawTracks(pool, taste, announced = [], rand = Math.random) {
  const picked = pickMoodTracks(pool, taste, LIMIT, rand);
  const wanted = announced.map(artistKey).filter(Boolean);
  for (const k of wanted) {
    if (picked.some(t => artistKey(t.artist) === k)) continue;
    const t = pool.find(x => artistKey(x.artist) === k && !taste.dislikedKeys?.has(x.normalizedKey));
    if (!t) continue;
    const i = picked.length < LIMIT ? -1 : picked.findLastIndex(x => !wanted.includes(artistKey(x.artist)));
    picked.splice(i < 0 ? picked.length : i, i < 0 ? 0 : 1, { ...t, familiar: !!taste.liked?.has(k) });
  }
  return arrange(picked, rand, announced[0]);
}

/** Artistes à annoncer : ceux promis par la carte, puis les plus aimés, puis l'ordre de la liste. */
function announce(tracks, announced, liked) {
  const names = new Map();
  tracks.forEach(t => { const k = artistKey(t.artist); if (!names.has(k)) names.set(k, t.artist); });
  const known = [...names.keys()].filter(k => liked.has(k)).sort((a, b) => liked.get(b) - liked.get(a));
  return [...new Set([...announced.map(artistKey), ...known, ...names.keys()])].filter(k => names.has(k)).map(k => names.get(k)).slice(0, 16);
}

async function tasteOf({ taste, recentKeys, dislikedKeys }) {
  return {
    liked: likedWeights(taste),
    related: taste.length ? await fetchRelated(taste) : new Set(),
    recentKeys: new Set(recentKeys),
    dislikedKeys: new Set(dislikedKeys)
  };
}

function finish(kind, key, pool, taste, announced, blocked, rand) {
  const allowed = uniqueSongs(pool.map(clean).filter(t => !blocked.has(artistKey(t.artist)) && !UNPLAYABLE.test(t.title) && !NOEL.test(t.title)));
  const tracks = drawTracks(allowed, taste, announced, rand);
  if (tracks.length < MIN_TRACKS) return null;
  return { kind, key, cover: null, artists: announce(tracks, announced, taste.liked), tracks: tracks.map(({ source, fromTaste, ...t }) => t) };
}

/** Vivier précédé des titres likés de ses propres artistes. */
function withLiked(pool, likedTracks) {
  const inPool = new Set(pool.map(t => artistKey(t.artist)));
  const names = new Map(likedTracks.map(t => [artistKey(t.artist), t.artist]));
  return [...[...names].filter(([k]) => inPool.has(k)).flatMap(([, n]) => likedTracksOf(n, likedTracks)), ...pool];
}

async function buildGroup(kind, key, opts, blocked) {
  const group = kind === 'genre' ? findGenre(key) : findDecade(key);
  if (!group) return null;
  let pool = await (kind === 'genre' ? loadPool(group) : loadDecadePool(group));
  // Pas pour une décennie : rien ne dit de quand datent les titres likés.
  if (kind === 'genre') pool = withLiked(pool, opts.likedTracks);
  return finish(kind, key, pool, await tasteOf(opts), opts.artists, blocked, opts.rand);
}

// ── Playlist du moment ──────────────────────────────────────────────
// Ambiances réunies pour chaque moment. Le poids des sources selon les goûts fait le reste :
// qui aime la soul en a davantage le soir, qui aime le jazz aussi.
const MOMENTS = {
  matin: ['dimanche-matin', 'bonne-humeur'],
  'apres-midi': ['bonne-humeur', 'sur-la-route', 'jazz-hip-hop'],
  soir: ['soul-douce', 'jazz-du-soir', 'coin-du-feu'],
  nuit: ['lo-fi', 'jazz-du-soir', 'soul-douce']
};

async function buildMoment(slot, opts, blocked) {
  const moods = Object.hasOwn(MOMENTS, slot) ? MOMENTS[slot].map(findMood) : null;
  if (!moods) return null;
  const all = field => [...new Set(moods.flatMap(m => m[field]))];
  const base = await loadPool({ sources: all('sources') });
  const taste = await tasteOf(opts);
  const own = opts.taste.length ? await loadTastePool({ taste: all('taste') }, taste) : [];
  return finish('moment', slot, [...base, ...own], taste, [], blocked, opts.rand);
}

// ── Radar des sorties ───────────────────────────────────────────────
const DAY_MS = 24 * 60 * 60 * 1000;
const RADAR_DAYS = 28;
const RADAR_DAYS_WIDE = 56;       // semaine creuse : on remonte plus loin, pour les artistes aimés seulement
const RADAR_ARTISTS = 20;         // autant que la route en accepte
const RADAR_NEAR = 24;            // artistes proches, « singles sélectionnés »
const RADAR_OWN_MAX = 3;          // titres par artiste aimé ; un seul par artiste proche
const MIN_OWN = 5;                // sans actualité de ses propres artistes, ce ne serait pas son radar
const OLD_NEWS = /remaster|deluxe|anniversary|anniversaire|\blive\b|best of|greatest hits|collection|karaoke|instrumental|\bdemos?\b|expanded|edition/i;

/** Vendredi de la semaine en cours, « AAAA-MM-JJ ». */
function lastFriday(now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 2) % 7);
  return d.toISOString().slice(0, 10);
}
const daysBefore = (day, n) => new Date(Date.parse(day) - n * DAY_MS).toISOString().slice(0, 10);

async function releasesOf(id) {
  const cached = cache.get('search', String(id), 'mix-releases');
  if (cached) return cached;
  const data = await patient(() => deezer.deezerGet(`/artist/${encodeURIComponent(id)}/albums?limit=200`));
  const list = (data?.data || [])
    .filter(al => al.release_date && al.record_type !== 'compile' && al.record_type !== 'compilation' && !OLD_NEWS.test(al.title || ''))
    .map(al => ({ id: al.id, title: al.title, date: al.release_date, image: al.cover_big || al.cover_medium || null, single: al.record_type === 'single' }))
    .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12);
  return cache.set('search', String(id), 'mix-releases', list, { ttl: 6 * 60 * 60 * 1000 });
}

/** Titres d'une sortie par cet artiste, le plus écouté d'abord. */
async function releaseTracks(release, artist) {
  const id = String(release.id);
  let list = cache.get('search', id, 'mix-release');
  if (!list) {
    const data = await patient(() => deezer.deezerGet(`/album/${encodeURIComponent(id)}/tracks?limit=50`));
    list = cache.set('search', id, 'mix-release', (data?.data || []).filter(t => t?.title && t.artist?.name)
      .map(t => ({ title: t.title, artist: t.artist.name, duration: t.duration || null, rank: t.rank || 0, deezerId: t.id ? String(t.id) : null })), { ttl: 24 * 60 * 60 * 1000 });
  }
  const fine = list.filter(t => !UNPLAYABLE.test(t.title) && !NOEL.test(t.title) && !OLD_NEWS.test(t.title));
  const own = fine.filter(t => artistKey(t.artist) === artistKey(artist));
  // Single à deux : Deezer ne nomme que le premier artiste, mais range la sortie chez les deux.
  return (own.length || !release.single ? own : fine)
    .sort((a, b) => b.rank - a.rank)
    .map(({ rank, ...t }) => ({ ...t, album: release.title, image: release.image, date: release.date, normalizedKey: trackTitleKey(t.title, t.artist) }));
}

/** Nouveautés d'un artiste entre deux dates, une par sortie d'abord. */
async function freshTracks(artist, since, until, max, allowed) {
  const recent = (await releasesOf(artist.id)).filter(r => r.date >= since && r.date <= until).slice(0, max);
  const lists = [];
  for (const r of recent) lists.push((await releaseTracks(r, artist.name)).filter(allowed));
  const out = [], seen = new Set();
  for (let i = 0; out.length < max && lists.some(l => l[i]); i++) {
    for (const l of lists) {
      const k = l[i] && songKey(l[i].title, l[i].artist);
      if (k && !seen.has(k) && out.length < max) { seen.add(k); out.push(l[i]); }
    }
  }
  return out;
}

/** Sans hasard : la même semaine donne la même liste, même si le téléphone la redemande. */
async function buildRadar(opts, blocked) {
  const until = opts.until || lastFriday();
  const skip = new Set(opts.dislikedKeys);
  const allowed = t => !skip.has(t.normalizedKey) && !blocked.has(artistKey(t.artist));
  const safe = fn => a => fn(a).catch(e => { console.warn('[mixes] radar', e.message); return null; });
  const mine = (await inBatches(opts.artists.slice(0, RADAR_ARTISTS), 4, safe(neighbours))).filter(a => a && !blocked.has(artistKey(a.name)));
  const gather = days => inBatches(mine, 4, safe(a => freshTracks(a, daysBefore(until, days), until, RADAR_OWN_MAX, allowed)));
  const total = lists => lists.reduce((n, l) => n + (l?.length || 0), 0);
  let own = await gather(RADAR_DAYS);
  if (total(own) < MIN_TRACKS) own = await gather(RADAR_DAYS_WIDE);
  if (total(own) < MIN_OWN) return null;

  const known = new Set(mine.map(a => artistKey(a.name)));
  const near = [];
  for (let i = 0; i < 12 && near.length < RADAR_NEAR; i++) {
    for (const a of mine) {
      const r = a.related[i], k = r && artistKey(r.name);
      if (!k || known.has(k) || blocked.has(k) || near.length >= RADAR_NEAR) continue;
      known.add(k);
      near.push(r);
    }
  }
  const others = (await inBatches(near, 4, safe(a => freshTracks(a, daysBefore(until, RADAR_DAYS), until, 1, allowed)))).filter(l => l?.length);

  // Un titre par artiste aimé, le plus neuf d'abord, puis les suivants ; un artiste proche s'intercale tous les deux titres.
  const queue = [];
  for (let i = 0; i < RADAR_OWN_MAX; i++) queue.push(...own.map(l => l?.[i]).filter(Boolean).sort((a, b) => b.date.localeCompare(a.date)));
  // Et jamais plus de deux titres d'artistes proches pour un titre de ses artistes.
  const extra = others.flat().slice(0, queue.length * 2);
  const tracks = queue.flatMap((t, i) => (i % 2 && extra.length ? [t, extra.shift()] : [t]));
  tracks.push(...extra);
  const list = uniqueSongs(tracks).slice(0, LIMIT);
  if (list.length < MIN_TRACKS) return null;
  return {
    kind: 'radar', key: 'semaine', until,
    cover: mine.find(a => artistKey(a.name) === artistKey(list[0].artist))?.picture || list[0].image,
    artists: [...new Map(list.map(t => [artistKey(t.artist), t.artist])).values()].slice(0, 16),
    tracks: list
  };
}

/** Un de ces mix, ou null s'il est inconnu ou trop peu fourni. */
async function buildTasteMix(kind, key, { artists = [], taste = [], likedTracks = [], blockedArtists = [], dislikedKeys = [], recentKeys = [], until = null, rand = Math.random } = {}) {
  const blocked = new Set(blockedArtists.map(artistKey).filter(Boolean));
  const open = list => list.filter(a => !blocked.has(artistKey(a.name || a)));
  const opts = { artists: open(artists), taste: open(taste), likedTracks, dislikedKeys, recentKeys, until, rand };
  if (kind === 'genre' || kind === 'decade') return buildGroup(kind, key, opts, blocked);
  if (kind === 'moment') return buildMoment(key, opts, blocked);
  if (kind === 'radar') return buildRadar(opts, blocked);
  return null;
}

module.exports = { KINDS, MOMENTS, indexPools, rankTastes, pickTasteMixes, drawTracks, lastFriday, freshTracks, buildTasteMix };
