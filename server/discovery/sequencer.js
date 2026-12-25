const W = require('./weights');
const { normalizeForDedupe, songKey } = require('./normalize');

function getDecade(year) {
  return year ? Math.floor(year / 10) * 10 : null;
}

function countArtist(queue, artist) {
  const norm = normalizeForDedupe(artist);
  return queue.filter(t => normalizeForDedupe(t.artist) === norm).length;
}

function lastArtist(queue) {
  if (!queue.length) return null;
  return normalizeForDedupe(queue[queue.length - 1].artist);
}

function countAlbum(queue, album) {
  if (!album) return 0;
  const norm = normalizeForDedupe(album);
  return queue.filter(t => normalizeForDedupe(t.album) === norm).length;
}

// « Daft Punk feat. Julian Casablancas » → « daftpunk ». Les virgules et « & »
// ne coupent pas : « Earth, Wind & Fire » est un seul artiste.
function primaryArtistNorm(artist) {
  return normalizeForDedupe(String(artist || '').split(/\s+(?:feat\.?|ft\.?|featuring)\s+/i)[0]);
}

// Une chanson, toutes versions confondues : une radio ne la sert qu'une fois.
function candidateKey(candidate) {
  return songKey(candidate.title, candidate.artist);
}

function isValid(candidate, queue, constraints, context = {}) {
  if (!candidate.title || !candidate.artist) return false;
  const artistNorm = normalizeForDedupe(candidate.artist);
  const batchQueue = context.batchQueue || queue;

  if (context.usedKeys && context.usedKeys.has(candidateKey(candidate))) return false;
  // Hors de ses places réservées, l'artiste de départ ne passe pas en artiste
  // principal (cf. buildQueue).
  if (context.excludeArtist && primaryArtistNorm(candidate.artist) === context.excludeArtist) return false;

  // Jamais deux titres consécutifs du même artiste (y compris à la limite du lot)
  if (lastArtist(queue) === artistNorm) return false;
  // Les plafonds artiste/album ne portent que sur le nouveau lot.
  if (countArtist(batchQueue, candidate.artist) >= constraints.maxPerArtistInBatch) return false;
  if (candidate.album && countAlbum(batchQueue, candidate.album) >= constraints.maxSameAlbumInBatch) return false;

  // Saut de tempo
  if (constraints.maxTempoDiff && queue.length) {
    const prev = queue[queue.length - 1];
    if (candidate.bpm && prev.bpm && Math.abs(candidate.bpm - prev.bpm) > constraints.maxTempoDiff) {
      return false;
    }
  }

  return true;
}

/**
 * Poids de tirage d'un candidat.
 *
 * Un tirage proportionnel au score brut ne discrimine presque pas : les scores
 * réels tiennent dans une plage étroite (~0,17 à 0,64) et le vivier compte
 * plusieurs centaines de candidats, si bien que le tirage revient à du quasi
 * hasard — mesuré à 28 % de sélections issues du top 20 % du vivier, contre
 * 20 % pour un tirage purement aléatoire. Tout le travail de scoring (tags,
 * popularité, multi-source) était donc jeté.
 *
 * L'exposant creuse les écarts sans réduire le vivier : contrairement à un
 * « top N », la queue de distribution reste atteignable, ce qui préserve la
 * variété entre deux écoutes — critère essentiel pour une radio.
 */
function pickWeight(candidate) {
  // Un candidat sans score ne doit pas peser plus qu'un bon candidat : on le
  // traite comme médiocre, pas comme parfait.
  const score = typeof candidate.score === 'number' && candidate.score > 0
    ? candidate.score
    : 0.01;
  return Math.pow(score, W.pickSharpness);
}

function weightedRandomPick(pool) {
  const total = pool.reduce((sum, c) => sum + pickWeight(c), 0);
  if (!(total > 0)) return pool[Math.floor(Math.random() * pool.length)] || null;
  let r = Math.random() * total;
  for (const c of pool) {
    r -= pickWeight(c);
    if (r <= 0) return c;
  }
  return pool[pool.length - 1];
}

function sanitizeAdventurousness(v) {
  const n = parseFloat(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : W.adventurousnessDefault;
}

function pickNext(candidates, queue, opts) {
  const {
    constraints = W,
    batchQueue = queue,
    usedKeys,
    wantDiscovery = false,
    excludeArtist = null
  } = opts;
  const valid = candidates.filter(c => isValid(c, queue, constraints, { batchQueue, usedKeys, excludeArtist }));
  if (!valid.length) return null;

  // Deux bassins : ce que l'auditeur connaît déjà, et ce qu'il ne connaît pas.
  // On sert le bassin demandé ; s'il est vide, on prend l'autre plutôt que de
  // rendre un lot trop court.
  const wanted = valid.filter(c => Boolean(c.familiar) !== wantDiscovery);
  return weightedRandomPick(wanted.length ? wanted : valid);
}

/**
 * Place réservée à l'artiste de départ : un de ses titres pas encore servi.
 * On respecte si possible le saut de tempo et le plafond d'album ; sinon on
 * les relâche plutôt que de laisser la place vide. Null si l'artiste n'a plus
 * de titre disponible (la place revient alors à un artiste proche).
 */
function pickSeedArtist(candidates, queue, { seedNorm, usedKeys, batchQueue, constraints }) {
  const own = candidates.filter(c => c.title && c.artist &&
    primaryArtistNorm(c.artist) === seedNorm &&
    !usedKeys.has(candidateKey(c)) &&
    lastArtist(queue) !== normalizeForDedupe(c.artist));
  if (!own.length) return null;
  const prev = queue[queue.length - 1];
  const smooth = own.filter(c =>
    !(constraints.maxTempoDiff && prev && c.bpm && prev.bpm && Math.abs(c.bpm - prev.bpm) > constraints.maxTempoDiff) &&
    !(c.album && countAlbum(batchQueue, c.album) >= constraints.maxSameAlbumInBatch));
  return weightedRandomPick(smooth.length ? smooth : own);
}

/**
 * Construit un lot de `batchSize` titres à partir de candidats déjà scorés.
 *
 * Avec `seedArtist`, on suit le rythme relevé chez Spotify : la graine occupe
 * la position 0 de la radio (ajoutée par le client), puis l'artiste de départ
 * revient à chaque position multiple de `seedArtistEvery` (5, 10, 15… soit les
 * places 6, 11, 16… pour l'auditeur) et nulle part ailleurs. `startPosition`
 * est la position, dans la radio entière, du premier titre de ce lot.
 *
 * @param {Array} candidates — candidats avec un champ `score`
 * @param {Object} opts
 * @param {number} opts.batchSize — taille du lot (défaut 20)
 * @param {Array} opts.existingQueue — file déjà en place (pour les contraintes)
 * @param {number} opts.adventurousness — part visée de découverte, 0 à 1
 *        (0 = que du connu, 1 = que de la découverte)
 * @param {string} opts.seedArtist — artiste de départ (active le rythme)
 * @param {number} opts.startPosition — position du premier titre du lot (défaut 1)
 * @returns {Array} nouveau lot de taille <= batchSize
 */
function buildQueue(candidates, opts = {}) {
  const {
    batchSize = W.batchSize,
    existingQueue = [],
    adventurousness = W.adventurousnessDefault,
    seedArtist = null,
    startPosition = 1
  } = opts;

  const constraints = {
    // Sur un lot de 49 (premier lot d'une radio), 2 titres par artiste
    // interdiraient le noyau d'artistes proches que Spotify fait revenir
    // 4 à 5 fois en 50 titres. On garde 2 pour un lot de 20.
    maxPerArtistInBatch: Math.max(W.maxPerArtistInBatch, Math.ceil(batchSize / 10)),
    maxSameAlbumInBatch: W.maxSameAlbumInBatch,
    maxTempoDiff: W.maxTempoDiff
  };

  const adv = sanitizeAdventurousness(adventurousness);
  const seedNorm = seedArtist ? primaryArtistNorm(seedArtist) : null;
  const every = W.seedArtistEvery || 5;
  const queue = [...existingQueue];
  const added = [];
  const usedKeys = new Set(existingQueue.map(candidateKey));
  let discoveries = 0;

  while (added.length < batchSize) {
    const position = startPosition + added.length;
    let next = null;

    if (seedNorm && position % every === 0) {
      next = pickSeedArtist(candidates, queue, { seedNorm, usedKeys, batchQueue: added, constraints });
    }

    if (!next) {
      // Quota entier : on demande une découverte tant qu'on n'a pas atteint le
      // nombre visé pour la taille de lot courante, du connu sinon. Comparer des
      // entiers plutôt que des ratios évite l'angle mort aux extrêmes (à 1.0, un
      // ratio déjà égal à la cible faisait basculer le slot vers du connu).
      const wantDiscovery = discoveries < Math.round(adv * (added.length + 1));
      next = pickNext(candidates, queue, {
        constraints,
        batchQueue: added,
        usedKeys,
        wantDiscovery,
        excludeArtist: seedNorm
      });
    }
    if (!next) break;
    queue.push(next);
    added.push(next);
    usedKeys.add(candidateKey(next));
    if (!next.familiar) discoveries++;
  }

  return added;
}

module.exports = {
  getDecade,
  primaryArtistNorm,
  isValid,
  pickNext,
  buildQueue
};
