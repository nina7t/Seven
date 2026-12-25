// Radios par genre : sélections d'éditeurs Deezer, servies par lots et dosées selon
// les goûts de l'auditeur (même tirage que les playlists d'ambiance). Sans état
// serveur, comme les décennies : le client renvoie sa file, donc un redémarrage de
// Render ne coupe aucune radio.
const { loadPool, fetchRelated, likedWeights, pickMoodTracks } = require('./moods');
const { unplayedSongs } = require('./normalize');

const BATCH = 20;
const MAX_BATCH = 50;     // longueur d'une radio Spotify, servie au lancement
const RECENT_WINDOW = 20; // source épuisée : on rejoue tout sauf les derniers titres

// Sources relues artiste par artiste le 22/12/2026. Les radios de genre de Deezer
// (/radio/{id}) ont été écartées : Beyoncé dans « Indie », A$AP Rocky dans « Jazz ».
const GENRES = [
  { id: 'rap-fr', label: 'Rap français', sources: [1071669561, 3272614282, 5175061384, 9563400362, 2677972784, 1182010551] },
  { id: 'rap-us', label: 'Rap US', sources: [1996494362, 1724212365, 4676818664, 7662551722, 12547421383, 1976915302] },
  { id: 'pop', label: 'Pop', sources: [1282483245, 1036183001, 8326097522, 8282573142] },
  { id: 'rnb', label: 'R&B', sources: [1999466402, 1314725125, 2021626162, 5014738124, 1384018035] },
  // Sans les deux « Bleu blanc hits », qui ajoutaient des tubes pop et rap.
  { id: 'chanson', label: 'Chanson', sources: [700895155, 1420459465, 957995855, 14532163343, 15976247703] },
  { id: 'afro', label: 'Afro', sources: [1440614715, 3153080842, 1440933255, 12546279743, 10759580842, 5964916564] },
  { id: 'rock', label: 'Rock', sources: [1306931615, 752286631, 1728093421, 1419215845, 847814561] },
  { id: 'electro', label: 'Électro', sources: [6423436964, 962293895, 3801761042, 1902101402] },
  { id: 'soul-funk', label: 'Soul & funk', sources: [1257789321, 3798795702, 8374111862, 8462280522, 7365666824, 8374115062] },
  // Jazz : Essentials, Women of Jazz, Bebop, Cool Jazz, années 50 à 90, Made in France, Jazz 2025.
  // « Jazz Crooners » (17 titres de jazz sur 50) et « Jazz Now » (de la pop) restent sur la page du genre.
  { id: 'jazz', label: 'Jazz', sources: [1615514485, 1721215521, 1168843891, 5917932764, 5958115324, 6030306984, 9010389102, 9010235522, 9010394402, 4021110462, 14478937083] },
  { id: 'indie', label: 'Indie', sources: [8716319082, 668126235, 5714797982, 1924111242, 9341070582] },
  { id: 'latino', label: 'Latino', sources: [178699142, 1273315391, 2045665684, 13288040963] },
  { id: 'reggae', label: 'Reggae', sources: [2448918882, 1503415633, 8929743342, 2221494902, 1384051925, 2448916642] },
  { id: 'zouk', label: 'Zouk', sources: [10349775862, 9826050722, 13693016361, 14828102663] },
  { id: 'house', label: 'House', sources: [2265794682, 9590427822, 8850416822, 6090195324] },
  // Techno : sans « Hard Techno » (du hardstyle), avec « Berlin Calling ». Les sélections de
  // Deezer glissent aussi de l'EDM de festival et des remix de tubes : `skip` écarte ces artistes.
  { id: 'techno', label: 'Techno', sources: [10578670022, 1275756721, 2021502402, 8077529182],
    skip: ['Indila', 'BENNETT', 'Steve Aoki', 'Armin van Buuren', 'Showtek', 'Hardwell', 'Will Sparks', 'Marnik', 'Kaaze', 'KYANU', 'DJ Kuba', 'D\'Angello & Francis', 'Tribbs', 'Olly James', 'AVA CROWN', 'Laura Van Dam', 'Vansessy', 'Sarah de Warren', 'Alok', 'R3HAB', 'Meduza', 'Benny Benassi', 'Nicky Romero', 'Ummet Ozcan', 'Kryder', 'J Alvarez', 'Gabry Ponte', 'Bassjackers', 'Nervo', 'David Guetta', 'Martin Garrix', 'Junior Jack', 'Claptone'] },
  { id: 'disco', label: 'Disco', sources: [2015058202, 12566903723, 9180883602, 2349326262] },
  { id: 'metal', label: 'Metal', sources: [2655390504, 1388965575, 1367442165, 1471284255] },
  { id: 'k-pop', label: 'K-pop', sources: [873660353, 4096400722, 11012274682, 7483261404] },
  // « Women of blues » (une dizaine de titres de jazz vocal) remplacée par Chicago Blues et Early Blues.
  { id: 'blues', label: 'Blues', sources: [1767932902, 2138664862, 9136394502, 6126329904, 6126325664] },
  { id: 'classique', label: 'Classique', sources: [747148961, 7058646664, 1618355015, 764481841] }
];

function listGenres() {
  return GENRES.map(({ id, label }) => ({ id, label }));
}

function findGenre(id) {
  return GENRES.find(g => g.id === String(id)) || null;
}

/** Un lot : titres neufs d'abord ; s'il en manque, des anciens hors les derniers joués. */
function pickGenreBatch(pool, taste = {}, excludeKeys = [], limit = BATCH, rand = Math.random) {
  const played = new Set(excludeKeys);
  // Fenêtre bornée à la moitié du vivier : sinon un petit vivier ne rejouerait jamais rien.
  const recent = new Set(excludeKeys.slice(-Math.min(RECENT_WINDOW, Math.floor(pool.length / 2))));
  const fresh = pickMoodTracks(unplayedSongs(pool, played), taste, limit, rand);
  if (fresh.length >= limit) return fresh;
  const replay = pool.filter(t => played.has(t.normalizedKey) && !recent.has(t.normalizedKey));
  return [...fresh, ...pickMoodTracks(replay, taste, limit - fresh.length, rand)];
}

async function nextGenreBatch(genreId, { artists = [], excludeKeys = [], recentKeys = [], dislikedKeys = [], limit = BATCH } = {}) {
  const genre = findGenre(genreId);
  if (!genre) return null;
  // La source d'abord : si le quota Deezer est juste, ce sont les goûts qui attendent.
  const pool = await loadPool(genre);
  const taste = {
    liked: likedWeights(artists),
    related: artists.length ? await fetchRelated(artists) : new Set(),
    recentKeys: new Set(recentKeys),
    dislikedKeys: new Set(dislikedKeys)
  };
  const tracks = pickGenreBatch(pool, taste, excludeKeys, Math.min(Math.max(limit, 1), MAX_BATCH));
  return {
    genre: { id: genre.id, label: genre.label },
    tracks: tracks.map(({ source, artistId, ...t }) => t),
    poolSize: pool.length
  };
}

module.exports = { GENRES, listGenres, findGenre, pickGenreBatch, nextGenreBatch };
