const express = require('express');
const { listGenres, nextGenreBatch } = require('../genres');
const { getGenrePage } = require('../genre-pages');
const { tagArtists } = require('../artist-tags');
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

// POST /api/genres/of  { artists: ["…"] }  (300 au plus)
//   → { labels: { jazz: "Jazz", … }, artists: [["jazz", "studieux"], …], partial }
//   Une liste par nom, dans l'ordre reçu ; vide pour un artiste inconnu des sélections.
router.post('/of', async (req, res) => {
  const artists = (Array.isArray(req.body?.artists) ? req.body.artists : []).slice(0, 300).map(n => (typeof n === 'string' && n.length < 200 ? n : ''));
  if (!artists.some(Boolean)) return res.status(400).json({ error: 'Paramètre artists requis' });
  try {
    res.json(await tagArtists(artists));
  } catch (e) {
    console.error('[genres/of]', e);
    res.status(502).json({ error: 'Genres indisponibles pour le moment' });
  }
});

// GET /api/genres/pages → l'app sait par là que le serveur a les pages de genre
router.get('/pages', (req, res) => res.json({ genres: listGenres() }));

// GET /api/genres/pages/jazz → contenu de la page : playlists, albums, moments, icônes
router.get('/pages/:id', async (req, res) => {
  try {
    const page = await getGenrePage(req.params.id);
    if (!page) return res.status(404).json({ error: 'Genre inconnu' });
    res.json(page);
  } catch (e) {
    console.error('[genres/pages]', e);
    res.status(500).json({ error: 'Erreur lors du chargement de la page' });
  }
});

module.exports = router;
