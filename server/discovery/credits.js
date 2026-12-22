const { normalizeForDedupe } = require('./normalize');
const musicbrainz = require('./providers/musicbrainz');

// Crédits d'un titre, à partir de deux sources publiques citées dans la réponse :
//  - Deezer : interprètes (contributors), album et label ;
//  - MusicBrainz : auteurs, compositeurs, producteurs, musiciens (ISRC → enregistrement → œuvre).
// Une rubrique sans donnée reste vide : rien n'est déduit ni inventé.

const DAY = 86400000;
const TTL_FULL = 30 * DAY;       // les crédits d'un titre ne changent presque jamais
const TTL_PARTIAL = 5 * 60000;   // MusicBrainz indisponible : on réessaie vite
const MAX_ENTRIES = 3000;
const MB_BUDGET_MS = 4500;       // au-delà, on répond sans lui ; la recherche finit en arrière-plan

const WORK_ROLES = {
  composer: 'Composition', lyricist: 'Paroles', writer: 'Écriture', librettist: 'Livret',
  translator: 'Traduction', arranger: 'Arrangement', orchestrator: 'Orchestration'
};
const STUDIO_ROLES = {
  producer: 'Production', engineer: 'Ingénierie', audio: 'Ingénierie du son', sound: 'Ingénierie du son',
  balance: 'Ingénierie du son', recording: 'Enregistrement', mix: 'Mixage', mastering: 'Mastering',
  editor: 'Montage', programming: 'Programmation', remixer: 'Remix', 'mix-DJ': 'Mix DJ',
  arranger: 'Arrangement', 'instrument arranger': 'Arrangement', 'vocal arranger': 'Arrangement vocal',
  orchestrator: 'Orchestration', 'field recordist': 'Prise de son'
};
const STAGE_ROLES = { vocal: 'Voix', instrument: 'Instruments', performer: 'Interprétation', 'performing orchestra': 'Orchestre', conductor: 'Direction', 'chorus master': 'Direction de chœur' };
const VOCALS = { 'lead vocals': 'Voix principale', 'background vocals': 'Chœurs', 'choir vocals': 'Chœurs', 'spoken vocals': 'Voix parlée' };
const INSTRUMENTS = {
  guitar: 'Guitare', 'electric guitar': 'Guitare électrique', 'acoustic guitar': 'Guitare acoustique', 'classical guitar': 'Guitare classique',
  bass: 'Basse', 'bass guitar': 'Basse', 'electric bass guitar': 'Basse', 'double bass': 'Contrebasse', 'acoustic bass guitar': 'Basse acoustique',
  drums: 'Batterie', 'drums (drum set)': 'Batterie', 'drum machine': 'Boîte à rythmes', percussion: 'Percussions', tambourine: 'Tambourin',
  piano: 'Piano', 'electric piano': 'Piano électrique', 'Rhodes piano': 'Piano Rhodes', keyboard: 'Claviers', synthesizer: 'Synthétiseur',
  organ: 'Orgue', 'Hammond organ': 'Orgue Hammond', violin: 'Violon', viola: 'Alto', cello: 'Violoncelle', strings: 'Cordes',
  trumpet: 'Trompette', trombone: 'Trombone', saxophone: 'Saxophone', 'alto saxophone': 'Saxophone alto', 'tenor saxophone': 'Saxophone ténor',
  flute: 'Flûte', clarinet: 'Clarinette', harp: 'Harpe', harmonica: 'Harmonica', accordion: 'Accordéon', banjo: 'Banjo', ukulele: 'Ukulélé',
  mandolin: 'Mandoline', vibraphone: 'Vibraphone', horn: 'Cor', brass: 'Cuivres', turntable: 'Platines', sampler: 'Échantillonneur'
};

/** Titre comparable : sans les mentions « feat. » ni « official video », mais avec les versions (live, remix…). */
function titleKey(title) {
  return normalizeForDedupe(String(title || '')
    .replace(/[([][^)\]]*\b(official|officiel|lyrics?|clip)\b[^)\]]*[)\]]/gi, ' ')
    .replace(/\b(feat|ft|featuring|with)\b[^)\]]*[)\]]/gi, ')')          // « (Radio Edit - feat. X) » reste une version
    .replace(/\s(feat|ft|featuring)\.?\s.*$/i, ' '));
}
const sameName = (a, b) => {
  const x = normalizeForDedupe(a), y = normalizeForDedupe(b);
  return x || y ? x === y : String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
};

/** Regroupe les rôles d'une même personne, dans l'ordre d'arrivée. */
function mergePeople(list) {
  const out = [];
  for (const { name, role } of list) {
    if (!name || !role) continue;
    const known = out.find(p => sameName(p.name, name));
    if (!known) out.push({ name, roles: [role] });
    else if (!known.roles.includes(role)) known.roles.push(role);
  }
  return out;
}

function producerRole(attributes) {
  if (attributes.includes('executive')) return 'Production exécutive';
  if (attributes.includes('co')) return 'Coproduction';
  if (attributes.includes('additional')) return 'Production additionnelle';
  return 'Production';
}
function stageRoles(type, attributes) {
  if (type === 'vocal') return attributes.some(a => VOCALS[a]) ? attributes.map(a => VOCALS[a]).filter(Boolean) : [STAGE_ROLES.vocal];
  if (type === 'instrument') {
    const known = attributes.map(a => INSTRUMENTS[a]).filter(Boolean);
    return known.length ? known : [STAGE_ROLES.instrument];
  }
  return [STAGE_ROLES[type]];
}

/** Relations d'un enregistrement MusicBrainz → { performers, writing, production }. */
function mapRecording(recording) {
  const performers = [], writing = [], production = [];
  const relations = recording?.relations || [];
  for (const r of relations) {
    const name = r.artist?.name;
    const attributes = r.attributes || [];
    if (r.work && r.type === 'performance') {
      for (const w of r.work.relations || []) {
        if (w.artist?.name && WORK_ROLES[w.type]) writing.push({ name: w.artist.name, role: WORK_ROLES[w.type] });
      }
    } else if (name && r.type === 'producer') production.push({ name, role: producerRole(attributes) });
    else if (name && STUDIO_ROLES[r.type]) production.push({ name, role: STUDIO_ROLES[r.type] });
    else if (name && STAGE_ROLES[r.type]) stageRoles(r.type, attributes).forEach(role => performers.push({ name, role }));
    else if (name && WORK_ROLES[r.type]) writing.push({ name, role: WORK_ROLES[r.type] });
  }
  return { performers: mergePeople(performers), writing: mergePeople(writing), production: mergePeople(production) };
}

/** Résultat de recherche Deezer correspondant exactement au titre et à l'artiste demandés. */
function pickDeezerTrack(list, artist, title) {
  const wanted = titleKey(title);
  if (!wanted) return null;
  return (list || []).find(t => sameName(t.artist?.name, artist) && titleKey(t.title) === wanted) || null;
}

/** Enregistrement MusicBrainz trouvé par recherche : même titre, même artiste, même durée à 5 s près. */
function pickRecording(list, { artist, title, durationSec }) {
  const wanted = titleKey(title);
  if (!wanted || !durationSec) return null;
  return (list || []).find(r => !r.video && titleKey(r.title) === wanted
    && (r['artist-credit'] || []).some(c => sameName(c.name || c.artist?.name, artist))
    && Math.abs((r.length || 0) / 1000 - durationSec) <= 5) || null;
}

const lucene = s => String(s || '').replace(/["\\]/g, ' ').trim();

async function fetchMusicBrainz({ isrc, artist, title, durationSec }, mb) {
  let hit = null;
  if (isrc) {
    const data = await mb(`isrc/${encodeURIComponent(isrc)}?fmt=json`);
    hit = (data?.recordings || []).find(r => !r.video) || null;
  }
  if (!hit) {
    const query = `recording:"${lucene(title)}" AND artist:"${lucene(artist)}"`;
    const data = await mb(`recording?query=${encodeURIComponent(query)}&fmt=json&limit=10`);
    hit = pickRecording(data?.recordings, { artist, title, durationSec });
  }
  if (!hit) return null;
  const recording = await mb(`recording/${hit.id}?inc=artist-credits+artist-rels+work-rels+work-level-rels&fmt=json`);
  return recording ? { ...mapRecording(recording), url: `https://musicbrainz.org/recording/${hit.id}` } : null;
}

async function fetchDeezer({ id, isrc, artist, title }, deezerGet) {
  // Quota Deezer (50 appels par 5 s) : on laisse passer la vague, une fois.
  const get = path => deezerGet(path).catch(e => {
    if (!/quota/i.test(e.message)) throw e;
    return new Promise(r => setTimeout(r, 2500)).then(() => deezerGet(path));
  });
  const missing = e => { if (/no data/i.test(e.message)) return null; throw e; };
  let track = null;
  if (id) track = await get(`/track/${id}`).catch(missing);
  if (!track && isrc) track = await get(`/track/isrc:${encodeURIComponent(isrc)}`).catch(missing);
  if (!track && artist && title) {
    const q = `artist:"${lucene(artist)}" track:"${lucene(title)}"`;
    let found = pickDeezerTrack((await get(`/search?q=${encodeURIComponent(q)}&limit=10`)).data, artist, title);
    if (!found) found = pickDeezerTrack((await get(`/search?q=${encodeURIComponent(`${artist} ${title}`)}&limit=15`)).data, artist, title);
    if (found) track = await get(`/track/${found.id}`).catch(missing);
  }
  if (!track) return null;
  // Label non lu (quota) : la réponse est gardée peu de temps, pour le retrouver au prochain essai.
  let albumFailed = false;
  const album = track.album?.id ? await get(`/album/${track.album.id}`).catch(() => { albumFailed = true; return null; }) : null;
  return { track, album, albumFailed };
}

const cache = new Map();     // clé → { value, expires }
const pending = new Map();

function remember(key, value) {
  cache.delete(key);
  if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value);
  cache.set(key, { value, expires: Date.now() + (value.partial ? TTL_PARTIAL : TTL_FULL) });
}

function build(deezer, mb, partial) {
  const { track, album } = deezer;
  const people = track.contributors?.length ? track.contributors : [track.artist].filter(Boolean);
  // La photo par défaut de Deezer (artiste sans image) a un identifiant vide : « /artist//… ».
  const photo = a => { const u = a.picture_big || a.picture_medium || ''; return /\/artist\/\//.test(u) ? null : u || null; };
  const artists = [];
  people.forEach(a => {
    if (a?.name && !artists.some(x => sameName(x.name, a.name))) artists.push({ name: a.name, picture: photo(a), roles: ['Artiste-interprète'] });
  });
  // Un interprète déjà cité par Deezer garde sa ligne et reçoit ses rôles de musicien.
  const performers = [];
  (mb?.performers || []).forEach(p => {
    const main = artists.find(a => sameName(a.name, p.name));
    if (main) p.roles.forEach(r => { if (!main.roles.includes(r)) main.roles.push(r); });
    else performers.push(p);
  });
  const label = album?.label || '';
  const sources = [{ name: 'Deezer', detail: label ? 'Interprètes et label' : 'Interprètes', url: `https://www.deezer.com/track/${track.id}` }];
  const found = mb ? [mb.writing.length && 'auteurs', mb.performers.length && 'musiciens', mb.production.length && 'production'].filter(Boolean).join(', ') : '';
  if (found) sources.push({ name: 'MusicBrainz', detail: found[0].toUpperCase() + found.slice(1), url: mb.url });
  return {
    title: track.title || '',
    artist: track.artist?.name || '',
    isrc: track.isrc || null,
    label,
    album: track.album?.id ? { id: String(track.album.id), title: track.album.title || '', cover: track.album.cover_big || '', type: album?.record_type || null } : null,
    artists, performers,
    writing: mb?.writing || [],
    production: mb?.production || [],
    sources,
    ...(partial ? { partial: true } : {})
  };
}

/**
 * Crédits d'un titre. `null` = titre introuvable chez Deezer.
 * `deezerGet(path)` et `mbGet(path)` sont fournis par l'appelant (remplacés dans les tests).
 */
async function getCredits(query, { deezerGet, mbGet = musicbrainz.request, budgetMs = MB_BUDGET_MS } = {}) {
  const key = query.id ? `id:${query.id}` : query.isrc ? `isrc:${query.isrc}` : `${normalizeForDedupe(query.artist) || query.artist}|${titleKey(query.title) || query.title}`;
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  if (pending.has(key)) return pending.get(key);

  const job = (async () => {
    const deezer = await fetchDeezer(query, deezerGet);
    if (!deezer) return null;
    const { track } = deezer;
    const lookup = fetchMusicBrainz({ isrc: track.isrc, artist: track.artist?.name, title: track.title, durationSec: track.duration }, mbGet)
      .then(mb => { const full = build(deezer, mb, deezer.albumFailed); remember(key, full); return full; });
    let timer;
    const late = new Promise(r => { timer = setTimeout(r, budgetMs, null); });
    const full = await Promise.race([lookup.catch(() => null), late]);
    clearTimeout(timer);
    if (full) return full;
    const partial = build(deezer, null, true);
    // La recherche en arrière-plan peut avoir abouti entre-temps : ne pas l'écraser.
    if (!cache.get(key) || cache.get(key).expires <= Date.now()) remember(key, partial);
    return partial;
  })().finally(() => pending.delete(key));
  pending.set(key, job);
  return job;
}

module.exports = { getCredits, mapRecording, mergePeople, pickDeezerTrack, pickRecording, titleKey, _cache: cache };
