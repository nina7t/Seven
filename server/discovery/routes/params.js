// Lecture des listes envoyées par l'app (goûts, titres joués ou rejetés).
const strings = (v, max) => (Array.isArray(v) ? v.filter(k => typeof k === 'string' && k.length < 300).slice(0, max) : []);

function parseArtists(v) {
  if (!Array.isArray(v)) return [];
  return v
    .filter(a => a && typeof a.name === 'string' && a.name.trim() && a.name.length < 200)
    .slice(0, 60)
    .map(a => ({ name: a.name.trim(), weight: Math.min(Math.max(Number(a.weight) || 1, 1), 1000) }))
    .sort((a, b) => b.weight - a.weight);
}

module.exports = { strings, parseArtists };
