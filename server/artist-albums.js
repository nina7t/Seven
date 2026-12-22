// Discographie Deezer d'un artiste, sans les rééditions en double.

// Deezer envoie les albums avant les singles, 25 par défaut : à 40, Queen perdait la
// moitié de ses albums et Coldplay les trois quarts de ses singles. Il accepte 300 d'un coup.
const ALBUMS_LIMIT = 300;

// La ponctuation ordinaire ne distingue pas deux éditions, mais un symbole peut être un
// titre à lui seul : « + », « = » et « - » d'Ed Sheeran sont trois albums différents.
function titleKey(title) {
  const raw = String(title || '').toLowerCase().trim();
  return raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/([\p{L}\p{N}])[-–—](?=[\p{L}\p{N}])/gu, '$1 ')
    .replace(/[\s.,;:!?'"’“”()[\]_]+/g, ' ').trim() || raw;
}

// Deezer liste chaque édition d'un album séparément : sans ce filtre, « Nonante-Cinq
// La Suite » apparaît deux fois. On garde l'édition la plus écoutée, puis la plus ancienne.
// Un single et l'album du même nom restent deux sorties.
function dedupeReleases(list) {
  const byTitle = new Map();
  for (const rel of list) {
    const key = `${rel.type === 'single' ? 'single' : 'album'}:${titleKey(rel.title)}`;
    const kept = byTitle.get(key);
    if (!kept) { byTitle.set(key, rel); continue; }
    const better = rel.fans !== kept.fans
      ? rel.fans > kept.fans
      : (rel.releaseDate || '9999') < (kept.releaseDate || '9999');
    if (better) byTitle.set(key, rel);
  }
  return [...byTitle.values()];
}

// La sortie à proposer pour découvrir un artiste : son album le plus aimé, sinon sa sortie la plus aimée.
function topRelease(list) {
  const best = l => l.reduce((a, b) => (a && (a.fans || 0) >= (b.fans || 0) ? a : b), null);
  return best((list || []).filter(r => r.type === 'album')) || best(list || []);
}

module.exports = { ALBUMS_LIMIT, dedupeReleases, titleKey, topRelease };
