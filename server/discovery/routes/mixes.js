const express = require('express');
const { KINDS, buildMix, relatedOf } = require('../mixes');
const { strings } = require('./params');

const router = express.Router();

const names = (v, max) => [...new Set(strings(v, 500).map(n => n.trim()).filter(n => n && n.length < 200))].slice(0, max);

function parseLiked(v) {
  if (!Array.isArray(v)) return [];
  const text = (s, max) => (typeof s === 'string' && s.trim() && s.length <= max ? s.trim() : null);
  return v.slice(0, 300).map(t => ({
    title: text(t?.title, 300),
    artist: text(t?.artist, 200),
    album: text(t?.album, 300),
    duration: Number(t?.duration) > 0 ? Number(t.duration) : null,
    image: /^https:\/\//.test(t?.image || '') ? text(t.image, 500) : null
  })).filter(t => t.title && t.artist);
}

// GET /api/mixes → dit à l'app que les mix existent sur ce serveur
router.get('/', (req, res) => res.json({ kinds: KINDS }));

// GET /api/mixes/related?names=a|b → artistes proches (12 noms au plus, gardés un jour)
router.get('/related', async (req, res) => {
  const list = names(String(req.query.names || '').split('|'), 12);
  if (!list.length) return res.status(400).json({ error: 'Paramètre names requis' });
  try {
    res.json({ artists: await relatedOf(list) });
  } catch (e) {
    console.error('[mixes/related]', e);
    res.status(502).json({ error: 'Artistes proches indisponibles' });
  }
});

// POST /api/mixes/build  { kind: "artist" | "thisis" | "daily", artists: ["…"],
//                          likedTracks?: [{ title, artist, album, duration, image }],
//                          blockedArtists?: ["…"], dislikedKeys?: ["…"], recentKeys?: ["…"] }
router.post('/build', async (req, res) => {
  try {
    const { kind, artists, likedTracks, blockedArtists, dislikedKeys, recentKeys } = req.body || {};
    const list = names(artists, 5);
    if (!KINDS.includes(kind) || !list.length) return res.status(400).json({ error: 'Paramètres kind et artists requis' });
    const mix = await buildMix(kind, {
      artists: list,
      likedTracks: parseLiked(likedTracks),
      blockedArtists: names(blockedArtists, 300),
      dislikedKeys: strings(dislikedKeys, 500),
      recentKeys: strings(recentKeys, 200)
    });
    if (!mix) return res.status(502).json({ error: 'Aucun titre disponible pour le moment' });
    res.json(mix);
  } catch (e) {
    console.error('[mixes/build]', e);
    res.status(502).json({ error: 'Erreur lors de la préparation du mix' });
  }
});

module.exports = router;
