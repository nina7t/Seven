const express = require('express');
const { listMoods, buildMood, LIMIT } = require('../moods');
const { strings, parseArtists } = require('./params');

const router = express.Router();

// GET /api/moods → liste des ambiances
router.get('/', (req, res) => res.json({ moods: listMoods() }));

// POST /api/moods/build  { mood: "studieux", artists?: [{ name, weight }],
//                          recentKeys?: [...], dislikedKeys?: [...] }
router.post('/build', async (req, res) => {
  try {
    const { mood, artists, recentKeys, dislikedKeys } = req.body || {};
    const result = await buildMood(mood, {
      artists: parseArtists(artists),
      recentKeys: strings(recentKeys, 200),
      dislikedKeys: strings(dislikedKeys, 500),
      limit: LIMIT
    });
    if (!result) return res.status(404).json({ error: 'Ambiance inconnue' });
    if (!result.tracks.length) return res.status(502).json({ error: 'Aucun titre disponible pour le moment' });
    res.json(result);
  } catch (e) {
    console.error('[moods/build]', e);
    res.status(500).json({ error: 'Erreur lors de la préparation de l’ambiance' });
  }
});

module.exports = router;
