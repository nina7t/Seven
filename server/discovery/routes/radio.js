const express = require('express');
const { resolveTrackSeed } = require('../seed');
const CONFIG = require('../config');
const { fetchCandidates, fetchMoreCandidates } = require('../candidates');
const { filterCandidates } = require('../filters');
const { rankCandidates } = require('../scoring');
const { buildQueue, primaryArtistNorm } = require('../sequencer');
const W = require('../weights');
const { normalizeForDedupe, songKey } = require('../normalize');
const lastfm = require('../providers/lastfm');
const musicbrainz = require('../providers/musicbrainz');
const {
  createSession,
  getSession,
  recordFeedback,
  getFeedbackWeights,
  addKnownArtists
} = require('../feedback');

const router = express.Router();

function extractUserArtists(userHistory = []) {
  return userHistory.map(h => {
    if (typeof h === 'string') return h;
    return h.artist || h.channel;
  }).filter(Boolean);
}

function toTrackSet(keys = []) {
  return new Set(keys.map(k => String(k).toLowerCase().trim()));
}

// Un titre servi écarte aussi ses autres versions de la suite.
const playedAs = t => [t.normalizedKey, songKey(t.title, t.artist)];

// Titres servis par la session, gardés en version courte : le feedback doit
// les retrouver même après leur éviction du vivier (plafond de 600), et la
// réalimentation en tire ses pivots.
function rememberServed(session, tracks) {
  session.served = session.served || [];
  tracks.forEach(t => session.served.push({
    title: t.title, artist: t.artist, tags: t.tags || [], score: t.score, normalizedKey: t.normalizedKey,
    fromPivot: Boolean(t.rawScores?.pivot)
  }));
  if (session.served.length > 400) session.served.splice(0, session.served.length - 400);
}

/**
 * Titre visé par un retour d'écoute. Le client envoie aussi artiste et titre :
 * la graine (jamais dans le vivier) et un titre évincé restent ainsi notés.
 */
function findFeedbackTrack(session, fb) {
  if (!fb || !fb.trackKey) return null;
  return session.candidates.find(c => c.normalizedKey === fb.trackKey) ||
    (session.served || []).find(t => t.normalizedKey === fb.trackKey) ||
    (fb.artist ? { normalizedKey: fb.trackKey, artist: String(fb.artist), title: String(fb.title || ''), tags: Array.isArray(fb.tags) ? fb.tags.map(String) : [] } : null);
}

/**
 * Pivots de réalimentation : un titre par artiste, pris parmi les artistes
 * proches de la graine (jamais ceux arrivés par un pivot : la radio dériverait
 * de proche en proche, mesuré du rock indé espagnol au reggaeton en 150
 * titres), sauf si l'auditeur a liké ou écouté jusqu'au bout. Ordre : retours
 * positifs, puis les artistes qui reviennent le plus dans la radio. Un artiste
 * ne sert qu'une fois de pivot : chaque réalimentation ouvre une direction
 * neuve au lieu de reposer la même question au cache.
 */
function choosePivots(session, count = CONFIG.radio.replenishPivots) {
  const served = session.served || [];
  const used = session.pivotsUsed || (session.pivotsUsed = new Set());
  const history = session.history || [];
  const positive = new Set(history.filter(h => h.type === 'like' || h.type === 'listen80').map(h => h.trackKey));
  const rejected = new Set(history.filter(h => h.type === 'skip' || h.type === 'dislike').map(h => h.trackKey));
  const seedNorm = primaryArtistNorm(session.seed?.artist);
  const byArtist = new Map();
  served.forEach(t => {
    const artist = primaryArtistNorm(t.artist);
    if (!artist || artist === seedNorm || used.has(artist) || rejected.has(t.normalizedKey)) return;
    const liked = positive.has(t.normalizedKey);
    if (t.fromPivot && !liked) return;
    const entry = byArtist.get(artist) || { artist, track: t, weight: 0 };
    entry.weight += liked ? 10 : 1;
    if (liked || (!positive.has(entry.track.normalizedKey) && (t.score || 0) > (entry.track.score || 0))) entry.track = t;
    byArtist.set(artist, entry);
  });
  const pivots = [...byArtist.values()].sort((a, b) => b.weight - a.weight).slice(0, count);
  pivots.forEach(p => used.add(p.artist));
  return pivots.map(p => p.track);
}

function formatTrack(candidate, index) {
  return {
    index: index + 1,
    title: candidate.title,
    artist: candidate.artist,
    album: candidate.album,
    year: candidate.year,
    bpm: candidate.bpm,
    duration: candidate.duration,
    ids: candidate.ids || {},
    image: candidate.image || null,
    tags: candidate.tags || [],
    score: candidate.score,
    familiar: Boolean(candidate.familiar),
    sources: candidate.sources || [],
    normalizedKey: candidate.normalizedKey
  };
}

function determineStrategy(seed, tracks) {
  const sources = new Set();
  tracks.forEach(t => (t.sources || []).forEach(s => sources.add(s)));
  if (!sources.size) return 'fallback';
  if (seed.tags.length > 0 && sources.has('lastfm')) return 'track-similar-tags';
  if (sources.has('lastfm') || sources.has('deezer')) return 'artist-similar';
  return 'genre';
}

function degradedSources(seed, candidates = []) {
  const out = [];
  const actualSources = new Set();
  candidates.forEach(candidate => (candidate.sources || []).forEach(source => actualSources.add(source)));

  if (!seed.ids.deezer) out.push({ source: 'deezer', reason: 'title not resolved' });
  else if (!actualSources.has(CONFIG.sources.DEEZER)) {
    out.push({ source: 'deezer', reason: 'no candidates returned' });
  }
  if (lastfm.isConfigured() && !actualSources.has(CONFIG.sources.LASTFM)) {
    out.push({ source: 'lastfm', reason: 'no candidates returned' });
  }
  return out;
}

/**
 * POST /api/radio/start
 * Body: { title, artist, album?, year?, adventurousness?, userHistory?, dislikedKeys? }
 */
router.post('/start', async (req, res) => {
  try {
    const { title, artist, album, year } = req.body || {};
    if (!title || !artist) {
      return res.status(400).json({ error: 'title et artist sont requis' });
    }

    const adventurousness = Number.isFinite(parseFloat(req.body.adventurousness))
      ? parseFloat(req.body.adventurousness)
      : undefined;
    const userHistoryArtists = extractUserArtists(req.body.userHistory || []);
    const normalizedHistoryArtists = userHistoryArtists.map(normalizeForDedupe).filter(Boolean);
    const dislikedKeys = toTrackSet(req.body.dislikedKeys || []);
    const recentKeys = toTrackSet(req.body.recentKeys || []);
    const playedKeys = toTrackSet(req.body.playedKeys || []);

    const seed = await resolveTrackSeed({ title, artist, album, year });
    let candidates = await fetchCandidates(seed);

    candidates = filterCandidates(candidates, {
      seedKey: seed.normalizedKey,
      seed,
      excludeKeys: playedKeys,
      dislikedKeys
    });

    // Réintégrer la graine comme premier élément ? Non, le front a déjà le titre en cours.
    // On génère uniquement la suite.

    // L'artiste de la graine compte comme connu : on vient de lancer une radio
    // depuis un de ses titres, ses autres morceaux ne sont pas des découvertes.
    const knownForTagging = new Set(normalizedHistoryArtists);
    if (seed.artist) knownForTagging.add(normalizeForDedupe(seed.artist));

    const scored = rankCandidates(candidates, seed, {
      knownArtists: knownForTagging,
      knownTrackKeys: recentKeys
    });
    // Position du premier titre servi dans la radio : 1, la graine occupant
    // la position 0 (le client la place en tête). Un redémarrage en cours de
    // radio (session perdue) envoie sa position pour garder le rythme.
    const startPosition = Math.max(1, parseInt(req.body.startPosition, 10) || 1);
    const batchSize = startPosition === 1 ? W.startBatchSize : W.batchSize;
    let tracks = buildQueue(scored, {
      adventurousness,
      batchSize,
      seedArtist: seed.artist,
      startPosition
    });

    // Lot écourté (trop peu d'artistes variés, Last.fm muet en production :
    // 40 titres au lieu de 49 mesurés le 19/12) : on réalimente par les artistes
    // proches déjà retenus, comme /next, deux fois au plus (la seconde part
    // d'autres artistes), et on complète seulement les places manquantes.
    // Recomposer tout le lot laissait les titres des pivots, plus grand public,
    // chasser les plus proches de la graine.
    let pool = scored;
    const pivotsUsed = new Set();
    for (let round = 0; round < 2 && tracks.length < batchSize; round += 1) {
      try {
        const draft = { seed, served: [], pivotsUsed, history: [] };
        rememberServed(draft, tracks);
        const fresh = await fetchMoreCandidates(seed, {
          excludeKeys: new Set(candidates.map(c => c.normalizedKey)),
          pivots: choosePivots(draft)
        });
        const extra = filterCandidates(fresh, {
          seedKey: seed.normalizedKey,
          seed,
          excludeKeys: playedKeys,
          dislikedKeys
        });
        if (!extra.length) break;
        candidates = [...candidates, ...extra];
        pool = rankCandidates(candidates, seed, {
          knownArtists: knownForTagging,
          knownTrackKeys: recentKeys
        });
        tracks = tracks.concat(buildQueue(pool, {
          adventurousness,
          batchSize: batchSize - tracks.length,
          existingQueue: tracks,
          seedArtist: seed.artist,
          startPosition: startPosition + tracks.length
        }));
      } catch (error) {
        console.warn('[radio/start] candidate replenishment failed:', error.message);
        break;
      }
    }

    const radioId = createSession(seed, normalizedHistoryArtists, pool, recentKeys);
    const session = getSession(radioId);
    session.pivotsUsed = pivotsUsed;
    session.dislikedKeys = dislikedKeys;
    session.servedKeys = new Set([...playedKeys, ...tracks.flatMap(playedAs)]);
    session.lastBatch = tracks.slice(-1);
    session.position = startPosition + tracks.length;
    rememberServed(session, tracks);
    addKnownArtists(radioId, tracks.map(t => t.artist));

    res.json({
      radioId,
      seed,
      tracks: tracks.map(formatTrack),
      strategy: determineStrategy(seed, tracks),
      degradedSources: degradedSources(seed, candidates),
      meta: { candidatePool: pool.length, batchSize: tracks.length, startPosition, musicbrainz: musicbrainz.stats() }
    });
  } catch (e) {
    console.error('[radio/start]', e);
    res.status(500).json({ error: e.message || 'Erreur lors du démarrage de la radio' });
  }
});

/**
 * POST /api/radio/next
 * Body: { radioId, feedback?: [{ trackKey, type }], playedKeys?: [...] }
 */
router.post('/next', async (req, res) => {
  try {
    const { radioId } = req.body || {};
    if (!radioId) return res.status(400).json({ error: 'radioId requis' });

    const session = getSession(radioId);
    if (!session) return res.status(404).json({ error: 'Session radio inconnue ou expirée' });

    // Appliquer le feedback reçu
    (Array.isArray(req.body.feedback) ? req.body.feedback : []).forEach(fb => {
      const track = findFeedbackTrack(session, fb);
      if (track) recordFeedback(radioId, track, fb.type);
    });

    const weights = getFeedbackWeights(radioId);
    const knownArtists = new Set([...session.knownArtists]);
    const rejected = new Set(weights.rejectedArtists);
    const playedKeys = new Set([
      ...(session.servedKeys || []),
      ...toTrackSet(req.body.playedKeys || [])
    ]);
    session.servedKeys = playedKeys;

    const available = candidates => filterCandidates(candidates, {
      seedKey: session.seed.normalizedKey,
      seed: session.seed,
      excludeKeys: playedKeys,
      dislikedKeys: session.dislikedKeys || new Set()
    }).filter(candidate => !rejected.has(normalizeForDedupe(candidate.artist)));
    // Réalimenter quand les artistes proches s'épuisent ou que l'artiste de
    // départ n'a presque plus de titres pour ses places. Ses titres ne comptent
    // pas dans le premier seuil : ils ne peuvent servir qu'une place sur cinq.
    const seedNorm = primaryArtistNorm(session.seed.artist);
    const isOwn = candidate => primaryArtistNorm(candidate.artist) === seedNorm;
    const needsMore = () => {
      const pool = available(session.candidates);
      const own = pool.filter(isOwn).length;
      return pool.length - own < CONFIG.radio.replenishThreshold || own < CONFIG.radio.seedArtistReserveMin;
    };
    let replenished = false;
    const replenish = async () => {
      replenished = true;
      try {
        const existingKeys = new Set([...playedKeys, ...session.candidates.map(candidate => candidate.normalizedKey)]);
        const fresh = await fetchMoreCandidates(session.seed, {
          excludeKeys: existingKeys,
          pivots: choosePivots(session)
        });
        session.candidates.push(...available(fresh));
        // Plafond mémoire : on évince d'abord les titres joués ou rejetés,
        // puis les plus anciens
        if (session.candidates.length > CONFIG.radio.maxSessionCandidates) {
          session.candidates = available(session.candidates).slice(-CONFIG.radio.maxSessionCandidates);
        }
      } catch (error) {
        console.warn('[radio/next] candidate replenishment failed:', error.message);
      }
    };
    if (needsMore()) await replenish();

    // Rescorer les candidats non encore joués en appliquant les poids de feedback
    const nextAdventurousness = Number.isFinite(parseFloat(req.body.adventurousness))
      ? parseFloat(req.body.adventurousness)
      : undefined;
    const startPosition = session.position || 1;
    let remaining = [];
    const build = () => {
      remaining = available(session.candidates).map(c => ({ ...c }));
      const rescored = rankCandidates(remaining, session.seed, {
        knownArtists,
        knownTrackKeys: session.knownTrackKeys || new Set(),
        feedbackWeights: weights
      });
      return buildQueue(rescored, {
        adventurousness: nextAdventurousness,
        existingQueue: session.lastBatch || [],
        seedArtist: session.seed.artist,
        startPosition
      });
    };
    let tracks = build();
    // Lot écourté par les contraintes (trop peu d'artistes variés) : une
    // réalimentation, puis on recompose, plutôt que d'arrêter la radio.
    if (tracks.length < W.batchSize && !replenished) {
      await replenish();
      tracks = build();
    }
    tracks.flatMap(playedAs).forEach(key => session.servedKeys.add(key));
    if (tracks.length) session.lastBatch = tracks.slice(-1);
    session.position = startPosition + tracks.length;
    rememberServed(session, tracks);
    addKnownArtists(radioId, tracks.map(t => t.artist));

    res.json({
      radioId,
      tracks: tracks.map(formatTrack),
      strategy: determineStrategy(session.seed, tracks),
      degradedSources: degradedSources(session.seed, session.candidates),
      meta: { remainingPool: remaining.length, batchSize: tracks.length, startPosition }
    });
  } catch (e) {
    console.error('[radio/next]', e);
    res.status(500).json({ error: e.message || 'Erreur lors de la génération du lot suivant' });
  }
});

/**
 * POST /api/radio/feedback
 * Body: { radioId, feedback: [{ trackKey, type }] }
 */
router.post('/feedback', (req, res) => {
  try {
    const { radioId, feedback } = req.body || {};
    if (!radioId || !Array.isArray(feedback)) {
      return res.status(400).json({ error: 'radioId et feedback[] requis' });
    }

    const session = getSession(radioId);
    if (!session) return res.status(404).json({ error: 'Session radio inconnue ou expirée' });

    let applied = 0;
    for (const fb of feedback) {
      const track = findFeedbackTrack(session, fb);
      if (track && recordFeedback(radioId, track, fb.type)) applied++;
    }

    res.json({ ok: true, applied, weights: getFeedbackWeights(radioId) });
  } catch (e) {
    console.error('[radio/feedback]', e);
    res.status(500).json({ error: e.message || 'Erreur feedback' });
  }
});

module.exports = router;
