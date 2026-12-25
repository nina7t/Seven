const CONFIG = require('./config');
const deezer = require('./providers/deezer');
const lastfm = require('./providers/lastfm');
const musicbrainz = require('./providers/musicbrainz');
const tidal = require('./providers/tidal');
const { trackTitleKey } = require('./seed');
const { isBadVariant, isChristmas } = require('./filters');
const { styleTags, decadesFromTags } = require('./scoring');

const TIMEOUT = CONFIG.radio.sourceTimeoutMs;
const LIMIT = CONFIG.radio.candidateLimit;
const TAG_LIMIT = CONFIG.radio.tagTopTracksLimit;
const SIMILAR_LIMIT = CONFIG.radio.similarTracksLimit;
const TOP_LIMIT = CONFIG.radio.topTracksPerArtist;
const TOP_SPARE = 10; // titres demandés en plus, dans le même appel, pour remplacer les écartés
const ERA_ARTIST_LIMIT = 80;
const ERA_TIMEOUT = 2500;
const MB_BUDGET_MS = 3000;
const MB_MAX_ARTISTS = 30;
const TIDAL_ARTISTS = CONFIG.radio.tidalSimilarArtists;
const TIDAL_CALL_TIMEOUT = CONFIG.radio.tidalCallTimeoutMs;
const TIDAL_RADIO_PAGES = CONFIG.radio.tidalRadioPages;
const TIDAL_RADIO_TIMEOUT = CONFIG.radio.tidalRadioTimeoutMs;

function withTimeout(promise, ms = TIMEOUT) {
  const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), ms));
  return Promise.race([promise, timeout]);
}

function safeCall(fn, label = '', timeoutMs = TIMEOUT) {
  return Promise.resolve()
    .then(() => withTimeout(fn(), timeoutMs))
    .catch(err => {
      console.warn(`[candidates]${label ? ' ' + label + ':' : ''}`, err.message);
      return [];
    });
}

function normalizeCandidate(raw) {
  return {
    title: String(raw.title || '').trim(),
    artist: String(raw.artist || '').trim(),
    album: raw.album ? String(raw.album).trim() : null,
    year: raw.year ? parseInt(raw.year, 10) || null : null,
    bpm: raw.bpm ? parseInt(raw.bpm, 10) || null : null,
    duration: raw.duration ? parseInt(raw.duration, 10) || null : null,
    image: raw.image || null,
    rank: typeof raw.rank === 'number' ? raw.rank : null,
    match: typeof raw.match === 'number' ? raw.match : null,
    rawScores: raw.rawScores || {},
    sources: Array.isArray(raw.sources) ? raw.sources : [raw.source].filter(Boolean),
    ids: raw.ids || {},
    tags: (raw.tags || []).map(t => String(t).toLowerCase().trim()).filter(Boolean),
    genres: Array.isArray(raw.genres) ? raw.genres : [],
    normalizedKey: trackTitleKey(raw.title, raw.artist)
  };
}

function mergeCandidates(a, b) {
  const sources = Array.from(new Set([...a.sources, ...b.sources]));
  const ids = { ...a.ids, ...b.ids };
  const tags = Array.from(new Set([...a.tags, ...b.tags]));
  const genres = Array.from(new Set([...(a.genres || []), ...(b.genres || [])]));
  const rawScores = { ...a.rawScores, ...b.rawScores };
  // On garde le meilleur match / rank
  if (b.match != null && (a.match == null || b.match > a.match)) rawScores.match = b.match;
  if (b.rank != null && (a.rank == null || b.rank < a.rank)) rawScores.rank = b.rank;

  return {
    ...a,
    sources,
    ids,
    tags,
    genres,
    rawScores,
    rank: rawScores.rank ?? a.rank,
    match: rawScores.match ?? a.match,
    // Les sources ne renseignent pas les mêmes métadonnées : Last.fm n'a ni
    // durée ni année, TIDAL donne la durée, Deezer le BPM. On complète les
    // trous plutôt que de garder aveuglément ceux de la première entrée.
    album: a.album ?? b.album,
    year: a.year ?? b.year,
    bpm: a.bpm ?? b.bpm,
    duration: a.duration ?? b.duration,
    image: a.image ?? b.image
  };
}

function dedupeCandidates(list) {
  const byKey = new Map();
  for (const c of list) {
    if (!c.title || !c.artist) continue;
    const key = c.normalizedKey;
    const existing = byKey.get(key);
    if (existing) {
      byKey.set(key, mergeCandidates(existing, c));
    } else {
      byKey.set(key, c);
    }
  }
  return [...byKey.values()];
}

async function lastfmSimilarTracks(seed) {
  if (!lastfm.isConfigured()) return [];
  const tracks = await safeCall(() => lastfm.getSimilarTracks(seed.artist, seed.title, SIMILAR_LIMIT), 'lastfm/similar-tracks');
  return tracks.map(t => normalizeCandidate({
    title: t.title,
    artist: t.artist,
    source: t.source,
    rank: t.rank,
    match: t.match,
    rawScores: { match: t.match, rank: t.rank, trackSimilar: 1 },
    tags: [] // on n'a pas les tags ici
  }));
}

/**
 * Top titres Deezer d'un artiste similaire, étiquetés avec les genres de leurs albums
 * (3 albums au plus, appels mis en cache). Reprises, versions et chansons de Noël sont
 * remplacées par les titres suivants : écartées plus tard, elles laissaient une radio
 * de 46 titres au lieu de 49 (Sade, 25/12/2026).
 */
async function deezerTopWithGenres(artistId, seed, limit = TOP_LIMIT) {
  const keepChristmas = isChristmas(seed);
  const top = await deezer.fetchTopTracks(artistId, limit + TOP_SPARE);
  const tracks = top.filter(t => !isBadVariant(t.title) && (keepChristmas || !isChristmas(t))).slice(0, limit);
  const genres = await deezer.fetchGenresOfAlbums(tracks.map(t => t.ids?.albumDeezer));
  return tracks.map(t => normalizeCandidate({ ...t, genres, source: CONFIG.sources.DEEZER, rank: t.rank, rawScores: { artistRelated: 1 } }));
}

async function similarArtistsTopTracks(seed) {
  const out = [];
  const tasks = [];

  // Deezer related artists + top tracks
  // L'artiste du titre trouvé d'abord : la recherche par nom se trompe sur les noms de
  // chaînes YouTube (« SadeVEVO » → « Sadeedo », sans voisins : radio vide).
  const deezerArtistId = seed.ids?.artistDeezer || seed.artistMeta?.id;
  if (deezerArtistId) {
    tasks.push((async () => {
      const related = await safeCall(() => deezer.fetchSimilarArtistsById(deezerArtistId), 'deezer/similar');
      const topTasks = related.slice(0, 10).map(a => safeCall(() => deezerTopWithGenres(a.ids.deezer, seed), `deezer/top:${a.name}`));
      const tops = await Promise.all(topTasks);
      tops.forEach(group => out.push(...group));
    })());
  } else {
    tasks.push((async () => {
      const related = await safeCall(() => deezer.fetchSimilarArtists(seed.artist), 'deezer/similar');
      const topTasks = related.slice(0, 8).map(a => safeCall(() => deezerTopWithGenres(a.ids.deezer, seed), `deezer/top:${a.name}`));
      const tops = await Promise.all(topTasks);
      tops.forEach(group => out.push(...group));
    })());
  }

  // Last.fm similar artists + top tracks
  if (lastfm.isConfigured()) {
    tasks.push((async () => {
      const related = await safeCall(() => lastfm.fetchSimilarArtists(seed.artist), 'lastfm/similar');
      const topTasks = related.slice(0, 8).map(a => safeCall(() => lastfm.getTopTracks(a.name, TOP_LIMIT).then(tracks => tracks.map(t => normalizeCandidate({ ...t, source: CONFIG.sources.LASTFM, rank: t.rank, rawScores: { artistRelated: 1 } }))), `lastfm/top:${a.name}`));
      const tops = await Promise.all(topTasks);
      tops.forEach(group => out.push(...group));
    })());
  }

  // TIDAL : artistes similaires + leurs titres les plus populaires.
  // L'entrée se fait par l'ISRC du titre de départ (cf. resolveTidalArtist).
  if (tidal.isConfigured()) {
    tasks.push((async () => {
      const artist = await resolveTidalArtist(seed);
      if (!artist) return;
      seed.ids.tidal = artist.id;

      // La radio curatée par TIDAL est préférable au fan-out « similaires ×
      // top tracks » : elle est éditorialisée, mêle déjà l'artiste et ses
      // voisins, et coûte moins d'appels. On ne retombe sur le fan-out que
      // si elle est absente (tous les artistes n'en ont pas).
      const radio = await safeCall(
        () => tidal.fetchArtistRadio(artist.id, TIDAL_RADIO_PAGES),
        'tidal/radio',
        TIDAL_RADIO_TIMEOUT
      );
      if (radio.length) {
        radio.forEach(t => out.push(normalizeCandidate({
          title: t.title,
          artist: t.artist,
          source: CONFIG.sources.TIDAL,
          rank: t.rank,
          duration: t.duration,
          ids: t.ids,
          rawScores: { popularity: t.popularity, tidalPopularity: t.popularity, tidalRadio: 1, artistRelated: 1 }
        })));
        return;
      }

      const related = await safeCall(() => tidal.fetchSimilarArtists(artist.id), 'tidal/similar');
      const topTasks = related.slice(0, TIDAL_ARTISTS).map(a => safeCall(() =>
        tidal.fetchTopTracks(a.ids.tidal, TOP_LIMIT).then(tracks => tracks.map(t => normalizeCandidate({
          title: t.title,
          artist: a.name,
          source: CONFIG.sources.TIDAL,
          rank: t.rank,
          duration: t.duration,
          ids: t.ids,
          // La popularité TIDAL est déjà normalisée 0–1, soit exactement le
          // domaine attendu par popularityScore().
          rawScores: { popularity: t.popularity, tidalPopularity: t.popularity, artistRelated: 1 }
        })))
      // Ces appels sont sérialisés : le budget de 4 s du dernier de la file
      // serait déjà écoulé avant son émission. Un appel sain tient en ~200 ms,
      // donc on abandonne un traînard tôt plutôt que de retarder tout le lot.
      , `tidal/top:${a.name}`, TIDAL_CALL_TIMEOUT));
      const tops = await Promise.all(topTasks);
      tops.forEach(group => out.push(...group));
    })());
  }

  await Promise.all(tasks);
  return out;
}

/**
 * Résout l'artiste TIDAL du titre de départ.
 * TIDAL n'ouvre pas sa recherche texte à nos credentials et `filter[handle]`
 * ne couvre que les profils revendiqués : on passe donc par l'ISRC, que Deezer
 * nous donne sur /track/{id}.
 */
async function resolveTidalArtist(seed) {
  const trackId = seed.ids?.deezerTrack;
  if (!trackId) return null;
  try {
    const isrc = await withTimeout(deezer.fetchTrackIsrc(trackId));
    if (!isrc) return null;
    return await withTimeout(tidal.resolveArtistByIsrc(isrc, seed.artist));
  } catch (e) {
    console.warn('[candidates] résolution TIDAL impossible:', e.message);
    return null;
  }
}

/**
 * Titres de l'artiste de départ, pour ses places réservées (cf. sequencer).
 * Deezer d'abord (ID déjà résolu par la graine), Last.fm sinon. Ils portent
 * les tags de la graine : ils viennent du même artiste, et le garde-fou de
 * cohérence les laisse passer (rawScores.seedArtist).
 */
async function seedArtistTracks(seed, limit = CONFIG.radio.seedArtistTopTracks) {
  const artistId = seed.ids?.artistDeezer || seed.artistMeta?.id;
  let tracks = [];
  if (artistId) {
    tracks = await safeCall(() => deezer.fetchTopTracks(artistId, limit), 'deezer/seed-artist');
    tracks = tracks.map(t => normalizeCandidate({ ...t, source: CONFIG.sources.DEEZER }));
  }
  if (!tracks.length && lastfm.isConfigured()) {
    tracks = await safeCall(() => lastfm.getTopTracks(seed.artist, limit), 'lastfm/seed-artist');
    tracks = tracks.map(t => normalizeCandidate({ ...t, source: CONFIG.sources.LASTFM }));
  }
  return tracks
    .filter(c => c.normalizedKey !== seed.normalizedKey && !isBadVariant(c.title))
    .map(c => ({
      ...c,
      tags: c.tags.length ? c.tags : [...(seed.tags || [])],
      eras: seed.eras || [],
      rawScores: { ...c.rawScores, seedArtist: 1 }
    }));
}

/**
 * Renouvellement de la suite à partir de titres déjà servis (pivots). Sans
 * lui, la réalimentation rappelait la même recherche que le démarrage (en
 * cache) et la radio tournait en rond sur une centaine de titres avant de
 * s'arrêter.
 * - Last.fm : titres similaires à chaque pivot, match un peu abaissé (ils
 *   sont à deux pas de la graine).
 * - Deezer : artistes proches de l'artiste de chaque pivot, et leurs titres
 *   phares avec les genres de leurs albums (le garde-fou de genre s'applique).
 *   Indispensable depuis que la clé Last.fm est refusée (« Pro Required »,
 *   constaté le 18/12/2026).
 */
const PIVOT_RELATED_ARTISTS = 3;
const PIVOT_TOP_TRACKS = 8;
async function pivotSimilarTracks(pivots = [], seed = {}) {
  if (!pivots.length) return [];
  const out = [];
  const tasks = [];
  if (lastfm.isConfigured()) {
    tasks.push(Promise.all(pivots.map(p => safeCall(
      () => lastfm.getSimilarTracks(p.artist, p.title, 50),
      `lastfm/pivot:${p.artist} - ${p.title}`
    ))).then(groups => groups.forEach(tracks => tracks.forEach(t => out.push(normalizeCandidate({
      title: t.title,
      artist: t.artist,
      source: t.source,
      rank: t.rank,
      match: (t.match || 0) * 0.8,
      rawScores: { match: (t.match || 0) * 0.8, rank: t.rank, trackSimilar: 1, pivot: 1 },
      tags: []
    }))))));
  }
  const seedNorm = trackTitleKey('', seed.artist || '').split('|')[0];
  const artists = [...new Map(pivots
    .filter(p => p.artist && trackTitleKey('', p.artist).split('|')[0] !== seedNorm)
    .map(p => [trackTitleKey('', p.artist), p.artist])).values()];
  tasks.push(Promise.all(artists.map(name => safeCall(async () => {
    const related = await deezer.fetchSimilarArtists(name);
    const tops = await Promise.all(related.slice(0, PIVOT_RELATED_ARTISTS)
      .map(a => safeCall(() => deezerTopWithGenres(a.ids.deezer, seed, PIVOT_TOP_TRACKS), `deezer/pivot-top:${a.name}`)));
    return tops.flat().map(c => ({ ...c, rawScores: { ...c.rawScores, pivot: 1 } }));
  }, `deezer/pivot:${name}`))).then(groups => groups.forEach(g => out.push(...g))));
  await Promise.all(tasks);
  return out;
}

async function tagTopTracks(seed) {
  if (!lastfm.isConfigured()) return [];
  const tags = styleTags(seed.trackTags || seed.tags || []).slice(0, 3);
  const tasks = tags.map(tag => safeCall(() => lastfm.getTopTracksByTag(tag, TAG_LIMIT), `lastfm/tag:${tag}`));
  const groups = await Promise.all(tasks);
  const out = [];
  groups.forEach((tracks, idx) => {
    tracks.forEach((t, i) => {
      out.push(normalizeCandidate({
        title: t.title,
        artist: t.artist,
        source: t.source,
        rank: t.rank,
        rawScores: { tagRank: t.rank, tagIndex: idx, tagTop: 1 },
        tags: [tags[idx]]
      }));
    });
  });
  return out;
}

async function fetchMoreCandidates(seed, { excludeKeys = [], pivots = [] } = {}) {
  const excluded = excludeKeys instanceof Set ? excludeKeys : new Set(excludeKeys);
  // La graine reste la référence (sources de départ, en cache), mais on ajoute
  // ce qui renouvelle vraiment la suite : plus de titres de l'artiste de départ
  // et les titres similaires à ceux que l'auditeur a bien reçus.
  const [base, ownMore, fromPivots] = await Promise.all([
    fetchCandidates(seed),
    seedArtistTracks(seed, CONFIG.radio.seedArtistTopTracksMore),
    pivotSimilarTracks(pivots, seed)
  ]);
  const extra = dedupeCandidates([...ownMore, ...fromPivots])
    .filter(c => c.normalizedKey !== seed.normalizedKey);
  await attachEras(extra.filter(c => !c.rawScores?.seedArtist));
  const fresh = dedupeCandidates([...extra, ...base]).filter(c => !excluded.has(c.normalizedKey));
  console.log(`[candidates] replenishment added ${fresh.length} candidates (${fromPivots.length} via ${pivots.length} pivots)`);
  return fresh;
}

/**
 * Époque (décennies) de chaque artiste candidat : tags Last.fm d'abord (un
 * appel par artiste, mis en cache 24 h, par groupes de 8 pour ménager Last.fm),
 * puis MusicBrainz pour ceux qui n'ont aucun tag de décennie.
 */
async function attachEras(list) {
  if (lastfm.isConfigured()) {
    const artists = [...new Set(list.map(c => c.artist))].slice(0, ERA_ARTIST_LIMIT);
    const erasByArtist = new Map();
    for (let i = 0; i < artists.length; i += 8) {
      await Promise.all(artists.slice(i, i + 8).map(async name => {
        const tags = await safeCall(() => lastfm.getArtistTopTags(name), `lastfm/era:${name}`, ERA_TIMEOUT);
        erasByArtist.set(name, decadesFromTags(tags));
      }));
    }
    list.forEach(c => { c.eras = erasByArtist.get(c.artist) || []; });
  }
  // Artistes sans tag de décennie : MusicBrainz, 1 par seconde. On n'attend
  // que quelques secondes ; la suite se remplit en tâche de fond.
  const unknown = list.filter(c => !c.eras?.length).map(c => c.artist);
  await musicbrainz.prefetchEras(unknown, { budgetMs: MB_BUDGET_MS, max: MB_MAX_ARTISTS });
}

async function fetchCandidates(seed) {
  const start = Date.now();
  const [similarTracks, artistTopTracks, tagTracks, ownTracks] = await Promise.all([
    lastfmSimilarTracks(seed),
    similarArtistsTopTracks(seed),
    tagTopTracks(seed),
    seedArtistTracks(seed)
  ]);

  // Ce signal reste dans la session : l'épuisement des titres proches ne doit
  // pas transformer silencieusement la suite en radio d'artistes plus large.
  seed.trackSimilarityAvailable ||= similarTracks.some(c => c.match > 0 &&
    c.normalizedKey !== seed.normalizedKey && !isBadVariant(c.title));

  // Les titres de l'artiste de départ passent en tête : la coupe à LIMIT ne
  // doit pas vider ses places réservées.
  const all = dedupeCandidates([
    ...ownTracks,
    ...similarTracks,
    ...artistTopTracks,
    ...tagTracks
  ]);

  // Exclure la graine elle-même
  const seedKey = seed.normalizedKey;
  const filtered = all.filter(c => c.normalizedKey !== seedKey);
  await attachEras(filtered.filter(c => !c.rawScores?.seedArtist));

  console.log(`[candidates] ${filtered.length} candidats en ${Date.now() - start}ms`);
  return filtered.slice(0, LIMIT);
}

module.exports = {
  fetchCandidates,
  fetchMoreCandidates,
  normalizeCandidate,
  dedupeCandidates,
  lastfmSimilarTracks,
  similarArtistsTopTracks,
  seedArtistTracks,
  pivotSimilarTracks,
  trackTitleKey
};
