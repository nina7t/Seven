// Playlists d'ambiance (« Studieux », « Au coin du feu »…) : 50 titres tirés dans
// des playlists d'éditeurs Deezer choisies à la main, puis dosés selon les goûts
// de l'auditeur. Même principe que Spotify : des humains composent le vivier,
// l'algorithme choisit dedans. Le BPM n'est pas utilisé : Deezer ne le donne que
// pour un titre sur quatre, et il est souvent faux.
// Sans état serveur : les goûts arrivent avec la requête et ne sont pas gardés.
const CONFIG = require('./config');
const cache = require('./cache');
const { trackTitleKey } = require('./seed');
const { normalizeForDedupe, songKey } = require('./normalize');
const deezer = require('./providers/deezer');

const LIMIT = 50;
const MAX_PER_ARTIST = 2;
// Au plus 20 titres sur 50 d'artistes déjà aimés : le reste est de la découverte.
// Choix SEVENZ, Spotify ne publie pas son dosage.
const MAX_FAMILIAR_SHARE = 0.4;
// Au plus la moitié des titres vient des sources de goût : la base garde l'ambiance.
const MAX_TASTE_SHARE = 0.5;
const SOURCE_TTL_MS = 6 * 60 * 60 * 1000;
// Artistes de l'auditeur dont on cherche les voisins. Deux appels Deezer chacun,
// pour un quota de 50 appels par 5 s partagé avec la radio : on reste à 16.
const RELATED_SEEDS = 8;
const RELATED_BUDGET_MS = 2500;
const COVER_TRIES = 4;

// Sources relues artiste par artiste le 22/12/2026 : le nom d'une playlist ne
// suffit pas (« No Stress » contient « 24K Magic »).
// `taste` : sélections d'autres genres, elles aussi faites par des éditeurs et
// compatibles avec l'ambiance. On n'y prend que les artistes aimés de l'auditeur et
// leurs proches. Sans elles, qui aime le rap ou la chanson ne retrouvait presque
// rien de ses goûts. Deezer ne dit pas si un titre est calme : ne pas piocher dans
// les succès d'un artiste, et laisser vide quand rien ne convient (« Chill Rap FR »
// est du rap à texte musclé, pas du coin du feu).
const MOODS = [
  { id: 'studieux', label: 'Studieux', sources: [8749343942, 2269069702, 8749345882, 2394170302, 4590807924], taste: [1950541822, 1976462802, 1673880511] },
  { id: 'anti-stress', label: 'Anti-stress', sources: [1195092841, 1910344822, 803334081], taste: [1950541822, 5826991102, 4590807924] },
  { id: 'coin-du-feu', label: 'Au coin du feu', sources: [1083721131, 10502187102, 1904124402, 1595665625], taste: [1010522191, 848507881, 759282441, 5416038362, 1914376522, 9346933942, 3181211662] },
  { id: 'dimanche-matin', label: 'Dimanche matin', sources: [1996320602, 707390125, 1295770586], taste: [1010522191, 759282441, 3196481502, 7437750224, 959141815, 1303907905, 9087294502] },
  { id: 'jour-de-pluie', label: 'Jour de pluie', sources: [8606837642, 1075547691, 1911334042, 685514175], taste: [3811279542, 14828568903, 15094099483, 1910358422, 8962764402] },
  { id: 'dormir', label: 'Pour dormir', sources: [733113466, 1673882381, 8763295642], taste: [1950541822, 5826991102, 1323023495, 4590807924] },
  { id: 'bonne-humeur', label: 'Bonne humeur', sources: [1203212111, 1934257882, 2268939442, 7456464544, 4485213484], taste: [1626235655, 944669465, 10567515462, 6121176884, 6121165824, 7524846162] },
  { id: 'sur-la-route', label: 'Sur la route', sources: [2251726662, 9340615062, 3277213862, 3126664682], taste: [9087294502, 1924111242, 962293895, 7524846162, 6121165824] },
  { id: 'jazz-hip-hop', label: 'Jazz × hip-hop', sources: [3033941182, 13830732741, 1807219322], taste: [6056381684, 1840772682] },
  { id: 'jazz-du-soir', label: 'Jazz du soir', sources: [7391033164, 1914526462, 1311336155, 5898527324], taste: [1721215521, 3530284002, 1976462802] },
  { id: 'soul-douce', label: 'Soul douce', sources: [1907881662, 3798764802, 6102526944, 763487421], taste: [1914376522, 5416038362, 1840772682, 7393760844, 14828568903, 12735700741] },
  { id: 'lo-fi', label: 'Lo-fi', sources: [3338949242, 962277335, 1306085715, 10783752422], taste: [] },
  { id: 'bossa-nova', label: 'Bossa nova', sources: [5923153024, 14267984501], taste: [] }
];

// Les éditeurs glissent des titres de Noël dans leurs listes calmes, et un live
// se résout mal sur YouTube. Les remasters restent : c'est l'essentiel du jazz.
const UNWANTED_TITLE = /christmas|xmas|\bno[eë]l\b|\bsanta\b|jingle bell|carol of|silent night|holy night|let it snow|winter wonderland|do you hear what i hear|feliz navidad|\(live\b|\blive (at|from|in|à)\b|karaoke/i;
const UNWANTED_ARTISTS = new Set(['mrbeast']);

const artistKey = name => normalizeForDedupe(name || '');

function listMoods() {
  return MOODS.map(({ id, label }) => ({ id, label }));
}

function findMood(id) {
  return MOODS.find(m => m.id === String(id)) || null;
}

function normalizeMoodTrack(t, source) {
  if (!t?.title || !t.artist?.name) return null;
  if (UNWANTED_TITLE.test(t.title) || UNWANTED_ARTISTS.has(artistKey(t.artist.name))) return null;
  return {
    title: t.title,
    artist: t.artist.name,
    artistId: t.artist.id ? String(t.artist.id) : null,
    album: t.album?.title || null,
    duration: t.duration || null,
    image: t.album?.cover_big || t.album?.cover_medium || t.album?.cover || null,
    normalizedKey: trackTitleKey(t.title, t.artist.name),
    deezerId: t.id ? String(t.id) : null,   // retrouve le tempo mesuré (bpm.js)
    rank: t.rank || null,                   // écoutes sur Deezer, pour « moins connu »
    source
  };
}

async function fetchSource(id) {
  const cached = cache.get('search', String(id), 'mood-playlist');
  if (cached) return cached;
  // Deezer répond « quota dépassé » en HTTP 200 (50 appels par 5 s) : on réessaie.
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const data = await deezer.deezerGet(`/playlist/${id}/tracks?limit=200`);
      const tracks = (data?.data || []).map(t => normalizeMoodTrack(t, id)).filter(Boolean);
      return tracks.length ? cache.set('search', String(id), 'mood-playlist', tracks, { ttl: SOURCE_TTL_MS }) : [];
    } catch (e) {
      if (attempt === 3) console.warn(`[moods] playlist/${id}:`, e.message);
      else await new Promise(r => setTimeout(r, 1500 * attempt));
    }
  }
  return [];
}

// Demandes en cours : deux ambiances ouvertes coup sur coup ne posent pas deux
// fois les mêmes questions à Deezer.
const pendingRelated = new Map();
function relatedNames(name) {
  const cached = cache.get('similar', name, 'mood-related');
  if (cached) return cached;
  if (!pendingRelated.has(name)) {
    pendingRelated.set(name, deezer.fetchSimilarArtists(name)
      .then(list => cache.set('similar', name, 'mood-related', list.map(a => artistKey(a.name))))
      .finally(() => pendingRelated.delete(name)));
  }
  return pendingRelated.get(name);
}

/** Artistes proches de ceux de l'auditeur. Budget court : un bonus, jamais une attente. */
async function fetchRelated(artists) {
  const related = new Set();
  const work = Promise.all(artists.slice(0, RELATED_SEEDS).map(async ({ name }) => {
    try {
      (await relatedNames(name)).forEach(n => related.add(n));
    } catch (_) { /* artiste introuvable ou Deezer lent : on s'en passe */ }
  }));
  let timer;
  await Promise.race([work, new Promise(r => { timer = setTimeout(r, RELATED_BUDGET_MS); })]);
  clearTimeout(timer);
  return new Set(related); // copie : les réponses tardives ne changent plus le tirage
}

/**
 * Poids de chaque titre selon les goûts : artiste aimé, artiste proche, puis
 * parenté de la source entière. Ce dernier point fait office de genre : qui aime
 * le jazz reçoit plus de titres de la source jazz de « Studieux ».
 */
function weighTracks(pool, { liked = new Map(), related = new Set(), recentKeys = new Set() } = {}) {
  const match = t => {
    const k = artistKey(t.artist);
    if (liked.has(k)) return 1;
    return related.has(k) ? 0.5 : 0;
  };
  const bySource = new Map();
  for (const t of pool) {
    if (t.fromTaste) continue; // déjà filtrés par les goûts : ils fausseraient la comparaison
    const s = bySource.get(t.source) || { sum: 0, n: 0 };
    s.sum += match(t); s.n += 1;
    bySource.set(t.source, s);
  }
  const best = Math.max(0, ...[...bySource.values()].map(s => s.sum / s.n));
  return pool.map(t => {
    const k = artistKey(t.artist);
    const s = bySource.get(t.source);
    const sourceFit = best && s ? 0.5 + (s.sum / s.n) / best : 1; // de 0,5 à 1,5
    const taste = liked.has(k) ? 4 + 2 * liked.get(k) : related.has(k) ? 3 : 1;
    return {
      track: t,
      familiar: liked.has(k),
      weight: taste * sourceFit * (recentKeys.has(t.normalizedKey) ? 0.25 : 1)
    };
  });
}

/**
 * Tirage pondéré sans remise : une seule version par chanson, 2 titres au plus par artiste, une part bornée
 * d'artistes connus, jamais deux fois de suite le même artiste.
 */
function pickMoodTracks(pool, taste = {}, limit = LIMIT, rand = Math.random) {
  const disliked = taste.dislikedKeys || new Set();
  const ranked = weighTracks(pool.filter(t => !disliked.has(t.normalizedKey)), taste)
    .map(c => ({ ...c, draw: Math.pow(rand() || Number.EPSILON, 1 / c.weight) }))
    .sort((a, b) => b.draw - a.draw);

  const maxFamiliar = Math.round(limit * MAX_FAMILIAR_SHARE);
  const maxTaste = Math.round(limit * MAX_TASTE_SHARE);
  const perArtist = new Map();
  const songs = new Set();
  const picked = [];
  let familiar = 0;
  let fromTaste = 0;
  for (const c of ranked) {
    if (picked.length >= limit) break;
    const k = artistKey(c.track.artist);
    if ((perArtist.get(k) || 0) >= MAX_PER_ARTIST) continue;
    if (c.familiar && familiar >= maxFamiliar) continue;
    if (c.track.fromTaste && fromTaste >= maxTaste) continue;
    const song = songKey(c.track.title, c.track.artist);
    if (songs.has(song)) continue;
    songs.add(song);
    perArtist.set(k, (perArtist.get(k) || 0) + 1);
    if (c.familiar) familiar += 1;
    if (c.track.fromTaste) fromTaste += 1;
    picked.push({ ...c.track, familiar: c.familiar });
  }
  return spreadOut(picked, rand);
}

/** Mélange, puis écarte les voisins du même artiste quand c'est possible. */
function spreadOut(tracks, rand = Math.random) {
  const rest = [...tracks];
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  const out = [];
  while (rest.length) {
    const last = out.length ? artistKey(out[out.length - 1].artist) : null;
    const i = rest.findIndex(t => artistKey(t.artist) !== last);
    out.push(...rest.splice(Math.max(i, 0), 1));
  }
  return out;
}

/** Deezer donne une adresse à tous les artistes ; sans photo, elle redirige vers une silhouette. */
async function hasPhoto(url) {
  if (!url || url.includes('/artist//')) return false;
  const res = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(2000) });
  return res.status === 200;
}

/** Artistes à essayer pour la couverture : les aimés d'abord, puis l'ordre de la sélection. */
function coverCandidates(tracks, liked) {
  const weight = t => liked.get(artistKey(t.artist)) || 0;
  const familiar = tracks.filter(t => t.familiar).sort((a, b) => weight(b) - weight(a));
  return [...new Set([...familiar, ...tracks].map(t => t.artistId).filter(Boolean))].slice(0, COVER_TRIES);
}

/** Photo du premier artiste qui en a une ; null = l'app garde la photo prévue pour l'ambiance. */
async function coverFor(tracks, liked) {
  for (const id of coverCandidates(tracks, liked)) {
    try {
      const { picture } = await deezer.findArtistById(id);
      if (await hasPhoto(picture)) return picture;
    } catch (_) { /* artiste suivant */ }
  }
  return null;
}

/** Vivier d'une ambiance ou d'un genre, chaque titre une seule fois, sans les artistes écartés (`skip`). */
async function loadPool({ sources, skip = [] }) {
  const out = new Set(skip.map(artistKey));
  return unique((await Promise.all(sources.map(fetchSource))).flat()).filter(t => !out.has(artistKey(t.artist)));
}

/** Complément propre à l'auditeur : ses artistes et leurs proches, dans les sources de goût. */
async function loadTastePool(mood, { liked, related }) {
  const tracks = (await Promise.all(mood.taste.map(fetchSource))).flat();
  return unique(tracks.filter(t => liked.has(artistKey(t.artist)) || related.has(artistKey(t.artist))))
    .map(t => ({ ...t, fromTaste: true }));
}

function unique(tracks) {
  const byKey = new Map();
  tracks.forEach(t => { if (!byKey.has(t.normalizedKey)) byKey.set(t.normalizedKey, t); });
  return [...byKey.values()];
}

/** Artistes aimés, poids ramenés entre 0 et 1. */
function likedWeights(artists) {
  const max = Math.max(1, ...artists.map(a => a.weight));
  return new Map(artists.map(a => [artistKey(a.name), a.weight / max]).filter(([k]) => k));
}

async function buildMood(moodId, { artists = [], recentKeys = [], dislikedKeys = [], limit = LIMIT } = {}) {
  const mood = findMood(moodId);
  if (!mood) return null;
  const liked = likedWeights(artists);

  // La base d'abord : si le quota Deezer est juste, ce sont les goûts qui attendent.
  const base = await loadPool(mood);
  const related = artists.length ? await fetchRelated(artists) : new Set();
  const pool = artists.length ? unique([...base, ...await loadTastePool(mood, { liked, related })]) : base;
  const picked = pickMoodTracks(pool, {
    liked, related, recentKeys: new Set(recentKeys), dislikedKeys: new Set(dislikedKeys)
  }, limit);

  return {
    mood: { id: mood.id, label: mood.label },
    cover: await coverFor(picked, liked),
    tracks: picked.map(({ source, artistId, fromTaste, ...t }) => t),
    poolSize: pool.length
  };
}

module.exports = { MOODS, LIMIT, MAX_FAMILIAR_SHARE, MAX_TASTE_SHARE, listMoods, findMood, normalizeMoodTrack, weighTracks, pickMoodTracks, spreadOut, loadPool, loadTastePool, fetchRelated, likedWeights, unique, buildMood, coverFor, artistKey };
