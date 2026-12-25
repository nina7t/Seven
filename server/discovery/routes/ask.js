const express = require('express');
const { ask, hasBpm } = require('../ask');
const { buildRun, runGenres, hasRun, MINUTES, BPM, TYPES } = require('../run');
const { STYLES } = require('../styles');
const { GENRES } = require('../genres');
const { BPM_MIN, BPM_MAX } = require('../ask-parse');
const { strings, parseArtists } = require('./params');

const router = express.Router();
const MAX_TEXT = 300;

const names = (v, max) => [...new Set(strings(v, 500).map(n => n.trim()).filter(n => n && n.length < 200))].slice(0, max);

function parseLiked(v) {
  const text = (s, max) => (typeof s === 'string' && s.trim() && s.length <= max ? s.trim() : null);
  return (Array.isArray(v) ? v.slice(0, 300) : []).map(t => ({
    title: text(t?.title, 300), artist: text(t?.artist, 200), album: text(t?.album, 300),
    duration: Number(t?.duration) > 0 ? Number(t.duration) : null,
    image: /^https:\/\//.test(t?.image || '') ? text(t.image, 500) : null
  })).filter(t => t.title && t.artist);
}

// GET /api/ask → dit à l'app que la fonction existe, si les tempos sont connus, les styles proposés,
//   et les réglages d'une séance de course (`run`, null si l'énergie des titres n'est pas mesurée)
router.get('/', (req, res) => {
  const styles = [...GENRES, ...STYLES].map(({ id, label }) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label, 'fr'));
  res.json({ ask: true, bpm: hasBpm() ? { min: BPM_MIN, max: BPM_MAX } : null, styles, run: hasRun() ? { minutes: MINUTES, bpm: BPM, types: TYPES, genres: runGenres() } : null });
});

// POST /api/ask  { text?, previous?: critères reçus la fois d'avant, median?: tempo médian de cette liste,
//                  remove?: "genres:jazz", taste?: [{ name, weight }], likedTracks?, blockedArtists?, dislikedKeys?, recentKeys? }
//   → { criteria, understood: [{ key, label }], missed: ["…"], notes: ["…"], tracks: [{ …, bpm, reason }], total, medianBpm, changed }
// Le texte n'est ni gardé ni écrit dans les journaux.
router.post('/', async (req, res) => {
  try {
    const { text, previous, median, remove, taste, likedTracks, blockedArtists, dislikedKeys, recentKeys } = req.body || {};
    const phrase = typeof text === 'string' ? text.trim() : '';
    if (phrase.length > MAX_TEXT) return res.status(400).json({ error: `Demande trop longue (${MAX_TEXT} caractères au plus)` });
    if (!phrase && (!previous || typeof previous !== 'object')) return res.status(400).json({ error: 'Paramètre text requis' });
    const answer = await ask({
      text: phrase,
      previous: previous && typeof previous === 'object' ? previous : null,
      median: Number(median) > 0 ? Number(median) : null,
      remove: typeof remove === 'string' && remove.length < 250 ? remove : null,
      taste: parseArtists(taste),
      likedTracks: parseLiked(likedTracks),
      blockedArtists: names(blockedArtists, 300),
      dislikedKeys: strings(dislikedKeys, 500),
      recentKeys: strings(recentKeys, 200)
    });
    if (!answer) return res.status(502).json({ error: 'Aucun titre disponible pour le moment' });
    res.json(answer);
  } catch (e) {
    console.error('[ask]', e.message);
    res.status(502).json({ error: 'Erreur lors de la préparation de la réponse' });
  }
});

// POST /api/ask/run  { run: { type, minutes, bpm, genres?: [], discovery }, taste?, blockedArtists?, dislikedKeys?, recentKeys? }
//   → { run, seconds, notes: ["…"], phases: [{ label, bpm, effort, tracks: [{ …, bpm, tempo, reason }] }] }
router.post('/run', async (req, res) => {
  try {
    const { run, taste, blockedArtists, dislikedKeys, recentKeys } = req.body || {};
    if (!run || typeof run !== 'object') return res.status(400).json({ error: 'Paramètre run requis' });
    const answer = await buildRun(run, {
      taste: parseArtists(taste), blockedArtists: names(blockedArtists, 300), dislikedKeys: strings(dislikedKeys, 500), recentKeys: strings(recentKeys, 200)
    });
    if (!answer) return res.status(502).json({ error: 'Aucun titre disponible pour le moment' });
    res.json(answer);
  } catch (e) {
    console.error('[courir]', e.message);
    res.status(502).json({ error: 'Erreur lors de la préparation de la séance' });
  }
});

module.exports = router;
