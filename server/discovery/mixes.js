// Mix personnels de l'accueil : « Mix {artiste} », « Daily Mix » et « This Is {artiste} ».
// Deezer fournit les artistes proches et les titres populaires ; les titres likés arrivent
// avec la requête et ne sont pas gardés (sans état serveur, comme les ambiances).
// Rien n'est construit au chargement de l'accueil : seulement à l'ouverture d'un mix.
const cache = require('./cache');
const deezer = require('./providers/deezer');
const { trackTitleKey } = require('./seed');
const { normalizeForDedupe } = require('./normalize');
const { normalizeMoodTrack, artistKey } = require('./moods');

const LIMIT = 50;
const MIN_TRACKS = 10;            // en dessous, ce n'est plus une playlist
const MAX_ARTISTS = 16;           // artistes d'un mix : 16 listes de titres à demander, quota Deezer de 50 appels par 5 s
const MAX_MAIN = 5;               // artistes de départ d'un Daily Mix
const MAX_LIKED_SHARE = 0.4;      // au plus 20 titres déjà likés sur 50 ; choix SEVENZ, Spotify ne publie pas le sien
const MAIN_QUOTA = { artist: 8, daily: 6 };
const NEAR_QUOTA = 4;
const PARALLEL = 5;
const TRACKS_TTL_MS = 6 * 60 * 60 * 1000;
const NEAR_TTL_MS = 24 * 60 * 60 * 1000;
const KINDS = ['artist', 'thisis', 'daily'];

const wait = ms => new Promise(r => setTimeout(r, ms));

/** Deezer répond « quota dépassé » en HTTP 200 : on réessaie, le quota se libère en 5 s. */
async function patient(fn) {
  for (let attempt = 1; ; attempt++) {
    try { return await fn(); } catch (e) {
      if (attempt === 3) throw e;
      await wait(1200 * attempt);
    }
  }
}

async function inBatches(list, size, fn) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(...await Promise.all(list.slice(i, i + size).map(fn)));
  return out;
}

/** Deezer donne une adresse même aux artistes sans photo : « /artist// ». */
const photo = url => (url && !url.includes('/artist//') ? url : null);

/** « Get Lucky (Radio Edit) », « Get Lucky - Remastered » et « Get Lucky » : un seul titre. */
function songKey(title, artist) {
  const base = String(title || '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\s[-–]\s.*$/, ' ');
  return `${artistKey(artist)}|${normalizeForDedupe(base) || normalizeForDedupe(title)}`;
}

function uniqueSongs(tracks) {
  const seen = new Set();
  return tracks.filter(t => {
    const k = songKey(t.title, t.artist);
    return seen.has(k) ? false : seen.add(k);
  });
}

/**
 * Artiste Deezer portant bien ce nom. La recherche renvoie toujours quelqu'un, même pour
 * une chaîne YouTube ou un label : sans ce contrôle, le mix porterait un autre nom.
 */
async function resolveArtist(name) {
  const found = await patient(() => deezer.findArtist(name));
  if (!found) return null;
  const same = artistKey(name) ? artistKey(found.name) === artistKey(name) : found.name.trim().toLowerCase() === name.trim().toLowerCase();
  return same ? found : null;
}

/** Artiste, sa photo et ses voisins Deezer, gardés un jour. null = introuvable. */
async function neighbours(name) {
  const cached = cache.get('similar', name, 'mix-near');
  if (cached) return cached;
  const found = await resolveArtist(name);
  if (!found) return null;
  const near = await patient(() => deezer.fetchSimilarArtistsById(found.id));
  return cache.set('similar', name, 'mix-near', {
    id: found.id, name: found.name, picture: photo(found.picture),
    related: near.map(a => ({ id: a.ids.deezer, name: a.name, picture: photo(a.image) })).filter(a => a.id)
  }, { ttl: NEAR_TTL_MS });
}

/**
 * Artistes proches de plusieurs artistes, pour regrouper les Daily Mix et remplir les
 * sous-titres. Introuvable : { query, name: null } ; en panne : absent, l'app redemandera.
 */
async function relatedOf(names) {
  const list = await inBatches(names, 3, async query => {
    try {
      const a = await neighbours(query);
      if (!a) return { query, name: null, picture: null, related: [] };
      return { query, name: a.name, picture: a.picture, related: a.related.map(({ name, picture }) => ({ name, picture })) };
    } catch (e) {
      console.warn('[mixes] voisins', e.message);
      return null;
    }
  });
  return list.filter(Boolean);
}

async function topTracks(artist, limit) {
  const id = `${artist.id}|${limit}`;
  const cached = cache.get('search', id, 'mix-top');
  if (cached) return cached;
  const data = await patient(() => deezer.deezerGet(`/artist/${encodeURIComponent(artist.id)}/top?limit=${limit}`));
  return cache.set('search', id, 'mix-top', data?.data || [], { ttl: TRACKS_TTL_MS });
}

const UNPLAYABLE = /karaoke|slowed|sped up|nightcore|8d audio|\bcommentary\b/i;
// Complète le filtre des ambiances, qui ne connaît que les titres de Noël en anglais.
const NOEL = /vive le vent|petit papa|mon beau sapin|douce nuit/i;
/** This Is : les succès tels quels, chansons de Noël comprises. */
function popularTrack(t) {
  if (!t?.title || !t.artist?.name || UNPLAYABLE.test(t.title)) return null;
  return {
    title: t.title, artist: t.artist.name, album: t.album?.title || null, duration: t.duration || null,
    image: t.album?.cover_big || t.album?.cover_medium || t.album?.cover || null,
    normalizedKey: trackTitleKey(t.title, t.artist.name)
  };
}

/**
 * Choix des titres. `lists` : un artiste par entrée, du plus proche au plus lointain,
 * { name, main, tracks }. Chaque artiste place d'abord un titre (ceux annoncés sur la
 * carte y sont donc toujours), puis on tourne jusqu'à `limit`. Quand les quotas ne
 * suffisent pas à remplir la liste, ils s'effacent.
 */
function pickMixTracks(lists, { kind = 'artist', recentKeys = new Set(), limit = LIMIT, rand = Math.random } = {}) {
  const maxLiked = Math.round(limit * MAX_LIKED_SHARE);
  const queues = lists.map(({ main, tracks }) => ({
    quota: main ? MAIN_QUOTA[kind] || NEAR_QUOTA : NEAR_QUOTA,
    perTurn: main ? 2 : 1,
    taken: 0,
    // Titre liké d'abord, puis les plus populaires ; ceux de la veille passent derrière.
    tracks: tracks
      .map((t, i) => ({ t, w: (t.familiar ? 3 : 1 / (1 + i * 0.12)) * (recentKeys.has(t.normalizedKey) ? 0.25 : 1) }))
      .map(c => ({ ...c, draw: Math.pow(rand() || Number.EPSILON, 1 / c.w) }))
      .sort((a, b) => b.draw - a.draw)
      .map(c => c.t)
  }));
  const picked = [];
  let liked = 0;
  // Quotas et part de likés d'abord ; s'il manque des titres, le quota tombe, puis la part.
  for (const [quota, cap] of [[true, true], [false, true], [false, false]]) {
    for (let moved = true; moved && picked.length < limit;) {
      moved = false;
      for (const q of queues) {
        for (let n = 0; n < (quota ? q.perTurn : 1) && picked.length < limit; n++) {
          if (quota && q.taken >= q.quota) break;
          const i = q.tracks.findIndex(t => !cap || !t.familiar || liked < maxLiked);
          if (i < 0) break;
          const [t] = q.tracks.splice(i, 1);
          q.taken += 1;
          if (t.familiar) liked += 1;
          picked.push(t);
          moved = true;
        }
      }
    }
  }
  return arrange(picked, rand, lists[0]?.name);   // l'artiste du mix ouvre la liste
}

/**
 * Mélange sans deux titres de suite du même artiste, tant que c'est possible : dès qu'un
 * artiste occupe plus de la moitié du reste, il passe tout de suite.
 */
function arrange(tracks, rand = Math.random, first = null) {
  const byArtist = new Map();
  tracks.forEach(t => {
    const k = artistKey(t.artist);
    byArtist.set(k, [...(byArtist.get(k) || []), t]);
  });
  const out = [];
  let last = null;
  for (let rest = tracks.length; rest > 0; rest--) {
    const open = [...byArtist].filter(([k, l]) => l.length && k !== last);
    const all = open.length ? open : [...byArtist].filter(([, l]) => l.length);
    let choice = all.find(([, l]) => l.length * 2 > rest) || (!out.length && all.find(([k]) => k === artistKey(first)));
    if (!choice) {
      // Au hasard, au prorata des titres restants.
      let draw = rand() * all.reduce((n, [, l]) => n + l.length, 0);
      choice = all.find(([, l]) => (draw -= l.length) < 0) || all[all.length - 1];
    }
    const [k, list] = choice;
    out.push(list.splice(Math.floor(rand() * list.length), 1)[0]);
    last = k;
  }
  return out;
}

/** Titres likés de l'auditeur pour un artiste, au format du mix. */
function likedTracksOf(name, liked) {
  const k = artistKey(name);
  return liked.filter(t => artistKey(t.artist) === k)
    .map(t => ({ ...t, normalizedKey: trackTitleKey(t.title, t.artist), familiar: true }));
}

async function buildThisIs(name, blocked, disliked) {
  const artist = await resolveArtist(name);
  if (!artist || blocked.has(artistKey(artist.name))) return null;
  const tracks = uniqueSongs((await topTracks(artist, 100)).map(popularTrack).filter(Boolean))
    .filter(t => !disliked.has(t.normalizedKey) && !blocked.has(artistKey(t.artist)))
    .slice(0, LIMIT);
  return { name: artist.name, cover: photo(artist.picture), artists: [artist.name], tracks };
}

async function buildFromArtists(kind, names, { liked, blocked, disliked, recentKeys, rand }) {
  const found = (await inBatches(names.slice(0, kind === 'daily' ? MAX_MAIN : 1), 3,
    n => neighbours(n).catch(() => null))).filter(a => a && !blocked.has(artistKey(a.name)));
  if (!found.length) return null;

  // Artistes de départ, puis leurs voisins à tour de rôle : le premier voisin de chacun d'abord.
  const known = new Set(found.map(a => artistKey(a.name)));
  const near = [];
  for (let i = 0; i < Math.max(...found.map(a => a.related.length)); i++) {
    for (const a of found) {
      const r = a.related[i];
      const k = r && artistKey(r.name);
      if (!k || known.has(k) || blocked.has(k)) continue;
      known.add(k);
      near.push(r);
    }
  }
  const cast = [...found.map(a => ({ ...a, main: true })), ...near].slice(0, MAX_ARTISTS);
  const lists = await inBatches(cast, PARALLEL, async a => {
    const top = await topTracks(a, a.main ? 40 : 15).catch(() => []);
    const own = top.filter(t => !UNPLAYABLE.test(t?.title || '') && !NOEL.test(t?.title || '')).map(t => normalizeMoodTrack(t))
      .filter(t => t && artistKey(t.artist) === artistKey(a.name))
      .map(({ source, artistId, ...t }) => t);
    const tracks = uniqueSongs([...likedTracksOf(a.name, liked), ...own]).filter(t => !disliked.has(t.normalizedKey));
    return { name: a.name, main: a.main, tracks };
  });
  const tracks = pickMixTracks(lists, { kind, recentKeys, rand });
  const present = new Set(tracks.map(t => artistKey(t.artist)));
  return {
    name: found[0].name,
    cover: found.map(a => a.picture).find(Boolean) || null,
    artists: lists.map(l => l.name).filter(n => present.has(artistKey(n))),
    tracks
  };
}

/** Un mix complet, ou null si l'artiste est introuvable ou trop peu fourni. */
async function buildMix(kind, { artists = [], likedTracks = [], blockedArtists = [], dislikedKeys = [], recentKeys = [], rand = Math.random } = {}) {
  if (!KINDS.includes(kind) || !artists.length) return null;
  const blocked = new Set(blockedArtists.map(artistKey).filter(Boolean));
  const disliked = new Set(dislikedKeys);
  const mix = kind === 'thisis'
    ? await buildThisIs(artists[0], blocked, disliked)
    : await buildFromArtists(kind, artists, { liked: likedTracks, blocked, disliked, recentKeys: new Set(recentKeys), rand });
  return mix && mix.tracks.length >= (kind === 'thisis' ? 1 : MIN_TRACKS) ? { kind, ...mix } : null;
}

module.exports = { KINDS, LIMIT, MIN_TRACKS, UNPLAYABLE, NOEL, patient, inBatches, neighbours, likedTracksOf, songKey, uniqueSongs, pickMixTracks, arrange, relatedOf, buildMix };
