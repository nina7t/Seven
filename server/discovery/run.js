// Page « Courir » : une durée, un type de séance, un rythme et des genres → des titres rangés par phase.
// Observé chez Spotify (Running Mode, captures de presse et aide en ligne, 2026) : 10 à 90 minutes,
// séances Steady, Tapered, Pyramid et Intervals, un rythme en bpm, un genre, un curseur « ma musique /
// nouveautés ». Le découpage exact n'est pas publié : durées et écarts de rythme sont un choix SEVENZ,
// comme les genres cumulables (Spotify n'en prend qu'un) et « Années 80 » parmi eux.
// Une phase dure au moins un titre : la musique change de rythme entre deux titres, jamais au milieu.
const { loadPool, fetchRelated, likedWeights, weighTracks, artistKey } = require('./moods');
const { UNPLAYABLE, NOEL, uniqueSongs } = require('./mixes');
const { GENRES } = require('./genres');
const { pageSources } = require('./genre-pages');
const { findContext, datedSources } = require('./styles');
const { findDecade } = require('./decades');
const { MOVING, loadOwn } = require('./ask');
let bpm = require('./bpm');
const setBpm = b => { bpm = b; };        // bouchon des tests

const MINUTES = { min: 10, max: 90 };
const BPM = { min: 140, max: 185 };
// Il faut assez de minutes pour loger toutes les phases d'une séance, à un titre au moins chacune.
const TYPES = { steady: 10, tapered: 15, pyramid: 20, intervals: 20 };
const EASY = 20;                         // échauffement, récupération et retour au calme : 20 bpm de moins
const SONG = 205;                        // durée moyenne d'un titre, en secondes
const LENGTH = { min: 100, max: 390 };
const PER_ARTIST = 2, PER_ARTIST_MINE = 4;   // « Surtout mes artistes » : ils sont peu nombreux à avoir un titre au bon rythme
const CALMER = /acoust|acapella|a cappella|unplugged|piano|orchest|interlude|\bintro\b|\boutro\b|\bskit\b|lullab|berceuse/i;
// « Surtout mes artistes » … « Surtout des découvertes » : poids d'un artiste déjà écouté.
const KNOWN_WEIGHT = [30, 5, 1, 0.3, 0];

const inRange = (v, { min, max }, fallback) => (Number.isFinite(Number(v)) && v !== null ? Math.min(Math.max(Math.round(Number(v)), min), max) : fallback);

/** Réglages reçus de l'app, ramenés à ce qu'on sait faire. */
function cleanRun(v) {
  const type = Object.hasOwn(TYPES, v?.type) ? v.type : 'steady';
  return {
    type,
    minutes: Math.max(inRange(v?.minutes, MINUTES, 30), TYPES[type]),
    bpm: inRange(v?.bpm, BPM, 160),
    genres: Array.isArray(v?.genres) ? runGenres().map(g => g.id).filter(id => v.genres.includes(id)) : [],
    discovery: inRange(v?.discovery, { min: 0, max: KNOWN_WEIGHT.length - 1 }, 2)
  };
}

/** Les phases d'une séance : { label, bpm, seconds, effort }. `bpm` choisi = moment le plus soutenu. */
function planRun({ type, minutes, bpm: top }) {
  const ends = Math.min(Math.max(minutes * 0.12, 3), 8);
  const main = minutes - 2 * ends;
  const phase = (label, less, m, effort = true) => ({ label, bpm: top - less, seconds: Math.round(m * 60), effort });
  const middle = {
    steady: () => [phase('Allure régulière', 0, main)],
    tapered: () => (main < 12
      ? [phase('Départ soutenu', 0, main * 0.55), phase('Allure plus souple', 10, main * 0.45)]
      : [phase('Départ soutenu', 0, main * 0.4), phase('Allure plus souple', 6, main * 0.35), phase('Allure facile', 12, main * 0.25)]),
    pyramid: () => [phase('Montée', 10, main * 0.3), phase('Sommet', 0, main * 0.4), phase('Descente', 10, main * 0.3)],
    intervals: () => {
      const efforts = Math.max(2, Math.round((main + 3) / 7));       // effort de 4 min, récupération de 3
      const unit = main / (4 * efforts + 3 * (efforts - 1));
      return Array.from({ length: 2 * efforts - 1 }, (_, i) =>
        (i % 2 ? phase('Récupération', EASY, 3 * unit, false) : phase(`Effort ${i / 2 + 1}`, 0, 4 * unit)));
    }
  }[type]();
  return [phase('Échauffement', EASY, ends, false), ...middle, phase('Retour au calme', EASY, ends, false)];
}

/** Genres assez fournis en titres qui bougent (relevé du 25/12/2026). */
const RUN_GENRES = ['pop', 'electro', '1980', 'rock', 'rap-fr', 'rap-us', 'latino', 'afro', 'rnb', 'indie', 'metal', 'k-pop', 'reggae', 'techno', 'zouk'];
const RAP = ['rap-fr', 'rap-us'];
const DECADE_GENRES = ['pop', 'rock', 'rnb', 'soul', 'indie', 'chanson'];   // sélections datées qui complètent une décennie
const findRunGenre = id => GENRES.find(g => g.id === id) || findDecade(id);
const runGenres = () => RUN_GENRES.map(findRunGenre).map(({ id, label }) => ({ id, label }));
const runSources = id => (findDecade(id)
  ? [...findDecade(id).sources.filter(([type]) => type === 'playlist').map(([, playlist]) => playlist), ...DECADE_GENRES.flatMap(g => datedSources(g, id))]
  : [...findRunGenre(id).sources, ...pageSources(id)]);

async function loadRunPool(genres) {
  if (genres.length) {
    const load = (id, sources) => loadPool({ ...findRunGenre(id), sources: [...new Set(sources)] });
    const [rap, ...lists] = await Promise.all([
      genres.some(id => RAP.includes(id)) ? [] : Promise.all(RAP.map(id => load(id, findRunGenre(id).sources))).then(l => l.flat()),
      ...genres.map(id => load(id, runSources(id)).then(l => l.map(t => ({ ...t, from: findRunGenre(id).label }))))
    ]);
    // Aucun rap choisi : un artiste plus présent côté rap sort, même s'il passe dans une sélection pop. À égalité, ou
    // pour un titre lui-même rangé en rap, il sort aussi, sauf si on a choisi un genre voisin (Usher en R&B).
    const count = l => l.reduce((n, t) => n.set(artistKey(t.artist), (n.get(artistKey(t.artist)) || 0) + 1), new Map());
    const inRap = count(rap), wanted = count(lists.flat()), rapSongs = new Set(rap.map(t => t.normalizedKey));
    const strict = !genres.some(id => ['rnb', 'afro'].includes(id));
    return lists.flat().filter(t => {
      const gap = (inRap.get(artistKey(t.artist)) || 0) - wanted.get(artistKey(t.artist));
      return !(gap > 0 || (strict && (gap === 0 || rapSongs.has(t.normalizedKey))));
    });
  }
  const lists = await Promise.all([
    ...['courir', 'sport'].map(id => findContext(id)).map(c => loadPool({ sources: c.sources })),
    ...GENRES.filter(g => MOVING.includes(g.id)).map(g => loadPool({ ...g, sources: g.sources.slice(0, 2) }).then(l => l.map(t => ({ ...t, from: g.label }))))
  ]);
  return lists.flat();
}

/** Tempo sur lequel poser ses pas pendant une phase, ou null si le titre n'y a pas sa place. */
function stepsFor(track, { bpm: target, effort }, tolerance) {
  const tempo = bpm.tempoIn(track.deezerId, target - tolerance, target + tolerance);
  if (!tempo) return null;
  // Pendant l'effort, un titre calme ou jamais mesuré n'a pas sa place.
  return effort && !bpm.lively(track.deezerId) ? null : tempo;
}

/** Range des titres dans les phases. Chaque phase reçoit au moins un titre, tant qu'il en reste. */
function fillRun(phases, weighted, rand = Math.random, perArtistMax = PER_ARTIST, balance = false) {
  const used = new Set(), perArtist = new Map(), out = [];
  let left = 0, last = null;
  const draw = (phase, room) => {
    for (const [tolerance, cap] of [[4, perArtistMax], [8, perArtistMax], [12, perArtistMax], [12, perArtistMax * 2]]) {
      const fit = [];
      for (const c of weighted) {
        const k = artistKey(c.track.artist);
        if (used.has(c.track) || k === last || (perArtist.get(k) || 0) >= cap || !c.weight) continue;
        const steps = stepsFor(c.track, phase, tolerance);
        if (!steps) continue;
        const energy = (bpm.energyOf(c.track.deezerId) ?? bpm.LIVELY - 4) - bpm.LIVELY;
        let w = c.weight * Math.exp(energy / (phase.effort ? 5 : 12)) / (1 + Math.abs(steps - phase.bpm) / 4);
        if (steps !== bpm.bpmOf(c.track.deezerId)) w *= 0.7;                    // à égalité, plutôt le vrai tempo
        if (room < SONG * 1.6) w *= Math.exp(-Math.abs(c.track.duration - room) / 40);   // dernier titre de la phase
        fit.push({ track: c.track, steps, w });
      }
      // Plusieurs genres : le plus fourni ne prend pas toute la place.
      const count = {};
      if (balance) fit.forEach(f => { count[f.track.from] = (count[f.track.from] || 0) + 1; });
      fit.forEach(f => { f.draw = Math.pow(rand() || Number.EPSILON, 1 / Math.max(f.w / (count[f.track.from] || 1), 1e-6)); });
      // Trois candidats au moins, sinon deux séances de suite donneraient les mêmes titres.
      if (fit.length >= 3 || (fit.length && tolerance === 12)) return fit.reduce((a, b) => (b.draw > a.draw ? b : a));
    }
    return null;
  };
  for (const phase of phases) {
    left += phase.seconds;                 // avance ou retard de la phase précédente compris
    const songs = [];
    do {
      const hit = draw(phase, left);
      if (!hit) break;
      used.add(hit.track);
      last = artistKey(hit.track.artist);
      perArtist.set(last, (perArtist.get(last) || 0) + 1);
      songs.push({ ...hit.track, tempo: hit.steps });
      left -= hit.track.duration;
    } while (left > SONG / 2);
    if (songs.length) out.push({ ...phase, tracks: songs });
  }
  return out;
}

const lengthOf = phases => phases.reduce((n, p) => n + p.tracks.reduce((m, t) => m + t.duration, 0), 0);
/** Un tirage peut dépasser de trois minutes une séance courte : on garde le plus juste de quelques-uns. */
function closest(run, draw) {
  let best = null, gap = Infinity;
  for (let i = 0; i < 6 && gap > 45; i++) {
    const phases = draw(), g = Math.abs(lengthOf(phases) - run.minutes * 60);
    if (g < gap) { best = phases; gap = g; }
  }
  return best;
}

/** Une séance entière. null si Deezer n'a rien donné. */
async function buildRun(settings, { taste = [], blockedArtists = [], dislikedKeys = [], recentKeys = [], rand = Math.random } = {}) {
  const run = cleanRun(settings);
  const mine = run.discovery < 2 && taste.length;
  const [base, own] = await Promise.all([loadRunPool(run.genres), mine ? loadOwn(taste, 100).then(g => g.tracks) : []]);
  if (!base.length) return null;
  const inGenre = new Set(base.map(t => artistKey(t.artist)));
  const blocked = new Set(blockedArtists.map(artistKey).filter(Boolean)), disliked = new Set(dislikedKeys);
  const pool = uniqueSongs([...base, ...own.filter(t => !run.genres.length || inGenre.has(artistKey(t.artist)))]).filter(t =>
    bpm.bpmOf(t.deezerId) && t.duration >= LENGTH.min && t.duration <= LENGTH.max && !CALMER.test(t.title) && !UNPLAYABLE.test(t.title) && !NOEL.test(t.title) &&
    !blocked.has(artistKey(t.artist)) && !disliked.has(t.normalizedKey));
  const liked = likedWeights(taste);
  const related = taste.length ? await fetchRelated(taste) : new Set();
  const weighted = weighTracks(pool, { liked, related, recentKeys: new Set(recentKeys) })
    .map(c => ({ ...c, weight: c.weight * (liked.has(artistKey(c.track.artist)) ? KNOWN_WEIGHT[run.discovery] : 1) }));
  const phases = closest(run, () => fillRun(planRun(run), weighted, rand, run.discovery ? PER_ARTIST : PER_ARTIST_MINE, run.genres.length > 1));
  const known = phases.flatMap(p => p.tracks).filter(t => liked.has(artistKey(t.artist))).length, count = phases.reduce((n, p) => n + p.tracks.length, 0);
  const seconds = lengthOf(phases);
  const short = seconds < run.minutes * 60 - SONG;
  return {
    run, seconds,
    notes: [
      ...(short ? [`La séance s’arrête à ${Math.round(seconds / 60)} min : pas assez de titres à ce rythme${run.genres.length ? ` dans ${run.genres.length > 1 ? 'ces genres' : 'ce genre'}` : ''}`] : []),
      ...(mine && known * 2 < count ? ['Peu de titres de tes artistes à ce rythme : d’autres complètent la séance'] : []),
      ...(phases.some(p => p.tracks.some(t => t.tempo !== bpm.bpmOf(t.deezerId))) ? ['« 2 × 80 » : le titre bat à 80 bpm, on fait deux pas par temps'] : [])
    ],
    phases: phases.map(({ label, bpm: target, effort, tracks }) => ({
      label, bpm: target, effort,
      tracks: tracks.map(t => ({
        title: t.title, artist: t.artist, album: t.album, duration: t.duration, image: t.image, normalizedKey: t.normalizedKey, deezerId: t.deezerId,
        familiar: liked.has(artistKey(t.artist)), bpm: bpm.bpmOf(t.deezerId), tempo: t.tempo,
        reason: [run.genres.length === 1 ? null : t.from, liked.has(artistKey(t.artist)) ? 'Tu l’écoutes déjà' : related.has(artistKey(t.artist)) ? 'Proche de tes artistes' : null].filter(Boolean).join(', ') || null
      }))
    }))
  };
}

const hasRun = () => bpm.hasEnergy();

module.exports = { buildRun, planRun, fillRun, cleanRun, stepsFor, runGenres, hasRun, setBpm, MINUTES, BPM, TYPES };
