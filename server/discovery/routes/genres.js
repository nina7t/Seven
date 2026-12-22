const express = require('express');
const { listGenres, nextGenreBatch } = require('../genres');
const { strings, parseArtists } = require('./params');

const router = express.Router();

// GET /api/genres → liste des radios par genre
router.get('/', (req, res) => res.json({ genres: listGenres() }));

// POST /api/genres/next  { genre: "jazz", artists?: [{ name, weight }], excludeKeys?: [...],
//                          recentKeys?: [...], dislikedKeys?: [...], limit?: 20 }
router.post('/next', async (req, res) => {
  try {
    const { genre, artists, excludeKeys, recentKeys, dislikedKeys, limit } = req.body || {};
    const result = await nextGenreBatch(genre, {
      artists: parseArtists(artists),
      excludeKeys: strings(excludeKeys, Infinity).slice(-500), // les derniers joués sont à la fin
      recentKeys: strings(recentKeys, 200),
      dislikedKeys: strings(dislikedKeys, 500),
      limit: parseInt(limit, 10) || 20
    });
    if (!result) return res.status(404).json({ error: 'Genre inconnu' });
    if (!result.tracks.length) return res.status(502).json({ error: 'Aucun titre disponible pour le moment' });
    res.json(result);
  } catch (e) {
    console.error('[genres/next]', e);
    res.status(500).json({ error: 'Erreur lors du chargement de la radio' });
  }
});

module.exports = router;
