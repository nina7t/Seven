const express = require('express');
const { KINDS, buildMix, relatedOf } = require('../mixes');
const taste = require('../taste-mixes');
const { strings, parseArtists } = require('./params');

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

// Vendredi du Radar, donné par le téléphone (son fuseau) ; hors de la semaine, celui du serveur.
function parseUntil(v) {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? Date.parse(v) : NaN;
  return Math.abs(Date.now() - t) < 8 * 24 * 60 * 60 * 1000 ? v : null;
}

// GET /api/mixes → dit à l'app quels mix existent sur ce serveur
router.get('/', (req, res) => res.json({ kinds: [...KINDS, ...taste.KINDS] }));

// POST /api/mixes/picks  { artists: [{ name, weight }], shown?: ["…"] }
//   → genres et décennies que ces goûts justifient (0 à 4), avec leurs artistes et une photo
router.post('/picks', async (req, res) => {
  const artists = parseArtists(req.body?.artists);
  if (!artists.length) return res.status(400).json({ error: 'Paramètre artists requis' });
  try {
    res.json({ mixes: await taste.pickTasteMixes({ artists, shown: names(req.body.shown, 20) }) });
  } catch (e) {
    console.error('[mixes/picks]', e);
    res.status(502).json({ error: 'Mix par genre indisponibles' });
  }
});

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
//   ou { kind: "genre" | "decade" | "moment" | "radar", key, artists?, taste?: [{ name, weight }], until?, … }
router.post('/build', async (req, res) => {
  try {
    const { kind, key, artists, likedTracks, blockedArtists, dislikedKeys, recentKeys, until } = req.body || {};
    const byTaste = taste.KINDS.includes(kind);
    const list = names(artists, byTaste ? 20 : 5);
    if (!byTaste && (!KINDS.includes(kind) || !list.length)) return res.status(400).json({ error: 'Paramètres kind et artists requis' });
    const options = {
      artists: list,
      likedTracks: parseLiked(likedTracks),
      blockedArtists: names(blockedArtists, 300),
      dislikedKeys: strings(dislikedKeys, 500),
      recentKeys: strings(recentKeys, 200)
    };
    const mix = byTaste
      ? await taste.buildTasteMix(kind, String(key || ''), { ...options, taste: parseArtists(req.body.taste), until: parseUntil(until) })
      : await buildMix(kind, options);
    // Semaine sans assez de sorties : ce n'est pas une panne, l'app retire simplement la carte.
    if (!mix && kind === 'radar') return res.status(404).json({ error: 'Pas assez de nouveautés cette semaine' });
    if (!mix) return res.status(502).json({ error: 'Aucun titre disponible pour le moment' });
    res.json(mix);
  } catch (e) {
    console.error('[mixes/build]', e);
    res.status(502).json({ error: 'Erreur lors de la préparation du mix' });
  }
});

module.exports = router;
