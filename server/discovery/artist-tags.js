// Genres et ambiances d'un artiste, pour filtrer les titres likés. Rien n'est demandé à
// Deezer sur l'artiste lui-même : on regarde dans quelles sélections d'éditeurs il figure.
const cache = require('./cache');
const { MOODS, loadPool, artistKey } = require('./moods');
const { GENRES } = require('./genres');

const PAUSE_MS = 500;             // quota Deezer de 50 appels par 5 s, partagé avec la lecture
const TTL_MS = 24 * 60 * 60 * 1000;
const MIN_SHARE = 0.3;            // genre : part des titres de l'artiste ; en dessous, il n'y fait que passer
const MAX_GENRES = 2;
const MAX_MOODS = 3;

/**
 * Dans combien de titres de chaque sélection un artiste figure : Map(clé → Map(id → n)).
 * « Bob Marley & The Wailers » répond aussi à « Bob Marley », sauf s'il existe à part.
 */
function indexArtists(pools) {
  const artists = new Map(), short = new Map();
  const add = (map, k, id) => {
    if (!k) return;
    if (!map.has(k)) map.set(k, new Map());
    map.get(k).set(id, (map.get(k).get(id) || 0) + 1);
  };
  for (const { id, tracks } of pools) {
    for (const t of tracks) {
      add(artists, artistKey(t.artist), id);
      const lead = t.artist.split(/ & | and the /i)[0];
      if (lead !== t.artist && lead.includes(' ')) add(short, artistKey(lead), id);
    }
  }
  short.forEach((spots, k) => { if (!artists.has(k)) artists.set(k, spots); });
  return artists;
}

let pending = null;
/** Toutes les sources, et non les trois par genre des mix : il s'agit de reconnaître le plus d'artistes. */
function tagIndex() {
  const cached = cache.get('search', 'all', 'artist-tags');
  if (cached) return Promise.resolve({ artists: cached, partial: false });
  pending = pending || (async () => {
    const pools = [];
    for (const s of [...GENRES, ...MOODS]) {
      pools.push({ id: s.id, tracks: await loadPool(s) });
      await new Promise(r => setTimeout(r, PAUSE_MS));
    }
    const artists = indexArtists(pools), partial = pools.some(p => !p.tracks.length);
    // Index incomplet (Deezer en panne) : on répond avec, mais on ne le retient pas.
    if (!partial) cache.set('search', 'all', 'artist-tags', artists, { ttl: TTL_MS });
    return { artists, partial };
  })().finally(() => { pending = null; });
  return pending;
}

const isGenre = new Set(GENRES.map(g => g.id));

/** Genres marqués, puis ambiances où l'artiste revient (un seul titre peut n'être qu'un hasard). */
function tagsOf(name, index) {
  const spots = [...(index.get(artistKey(name)) || [])].sort((a, b) => b[1] - a[1]);
  const genres = spots.filter(([id]) => isGenre.has(id)), total = genres.reduce((a, [, n]) => a + n, 0);
  return [
    ...genres.filter(([, n]) => n / total >= MIN_SHARE).slice(0, MAX_GENRES),
    ...spots.filter(([id, n]) => !isGenre.has(id) && n > 1).slice(0, MAX_MOODS)
  ].map(([id]) => id);
}

async function tagArtists(names) {
  const { artists: index, partial } = await tagIndex();
  const artists = names.map(n => tagsOf(n, index));
  const used = new Set(artists.flat());
  return { labels: Object.fromEntries([...GENRES, ...MOODS].filter(x => used.has(x.id)).map(x => [x.id, x.label])), artists, partial };
}

module.exports = { indexArtists, tagsOf, tagArtists };
