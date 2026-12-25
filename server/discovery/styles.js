// Styles, moments et décennies par genre pour « Demander à l'app » (ask.js), en plus des 21 genres
// (genres.js) et des ambiances (moods.js). Playlists d'éditeurs Deezer relues artiste par
// artiste le 25/12/2026 ; `skip` écarte les artistes hors sujet. Un style sans sélection
// fiable (trap, minimale, electro swing…) n'est pas ici : l'app le dit au lieu d'inventer.
const { findGenre } = require('./genres');
const { findMood } = require('./moods');

const from = (find, id, label) => ({ id, label, sources: find(id).sources, skip: find(id).skip });
const many = (find, ids) => [...new Set(ids.flatMap(id => find(id).sources))];

const STYLES = [
  { id: 'rap', label: 'Rap', sources: many(findGenre, ['rap-fr', 'rap-us']) },
  { id: 'boom-bap', label: 'Boom bap', sources: [4173788042, 1976915302],
    skip: ['50 Cent', 'Mase', 'DMX', 'A$AP Rocky', 'Terror Squad', 'The Diplomats', 'Lil\' Kim', 'Fatman Scoop', 'Fat Joe', 'Soul Legend'] },
  { id: 'rap-old-school', label: 'Rap old school', sources: [5172233424, 1724212365, 1182010551] },
  { id: 'drill', label: 'Drill', sources: [14073975061, 10581717182] },
  { id: 'jazz-rap', label: 'Jazz rap', sources: [3033941182] },
  { id: 'deep-house', label: 'Deep house', sources: [9590427822] },
  { id: 'tech-house', label: 'Tech house', sources: [10738860742] },
  { id: 'afro-house', label: 'Afro house', sources: [12673058961] },
  { id: 'french-touch', label: 'French touch', sources: [6423436964] },
  { id: 'synthwave', label: 'Synthwave', sources: [5896949744] },
  { id: 'synth-pop', label: 'Synth-pop', sources: [8971696142] },
  { id: 'drum-and-bass', label: 'Drum and bass', sources: [8971095722, 4614433924], skip: ['Adele', 'Darude'] },
  { id: 'jungle', label: 'Jungle', sources: [6678712824] },
  { id: 'dubstep', label: 'Dubstep', sources: [7580288882], skip: ['Avicii', 'Dream'] },
  { id: 'trance', label: 'Trance', sources: [6422922564, 8612426922] },
  { id: 'eurodance', label: 'Eurodance', sources: [1251129741] },
  { id: 'phonk', label: 'Phonk', sources: [10746894082] },
  { id: 'hyperpop', label: 'Hyperpop', sources: [10805667442], skip: ['Soccer Mommy', 'Phoebe Bridgers', 'Lady Gaga'] },
  { id: 'ambient', label: 'Ambient', sources: [2228480442, 1950541822] },
  { id: 'trip-hop', label: 'Trip-hop', sources: [8962764402] },
  { id: 'lo-fi', label: 'Lo-fi', sources: findMood('lo-fi').sources },
  { id: 'neo-soul', label: 'Neo soul', sources: [1840772682] },
  { id: 'soul', label: 'Soul', sources: [1257789321, 8374111862, 8462280522, 7365666824, 8374115062] },
  { id: 'funk', label: 'Funk', sources: [3798795702, 1746835762] },
  { id: 'gospel', label: 'Gospel', sources: [1372403665] },
  { id: 'italo-disco', label: 'Italo disco', sources: [7059142124] },
  { id: 'rock-fr', label: 'Rock français', sources: [847814561] },
  { id: 'new-wave', label: 'New wave', sources: [8515679522] },
  { id: 'post-punk', label: 'Post-punk', sources: [8700369282] },
  { id: 'punk', label: 'Punk', sources: [1371750135, 9932190302] },
  { id: 'pop-punk', label: 'Pop punk', sources: [861202821] },
  { id: 'grunge', label: 'Grunge', sources: [1431800665] },
  { id: 'hard-rock', label: 'Hard rock', sources: [761604441] },
  { id: 'folk', label: 'Folk', sources: [1276857251, 1750314842] },
  { id: 'country', label: 'Country', sources: [1130102843, 1132251583] },
  { id: 'dream-pop', label: 'Dream pop et shoegaze', sources: [8882712362, 8370474122], skip: ['Turnstile'] },
  { id: 'bossa-nova', label: 'Bossa nova', sources: findMood('bossa-nova').sources },
  { id: 'samba', label: 'Samba', sources: [5449764382, 1458038495] },
  { id: 'salsa', label: 'Salsa', sources: [900886205], skip: ['Pape Fall'] },
  { id: 'reggaeton', label: 'Reggaeton', sources: [1273315391, 789123393] },
  { id: 'bachata', label: 'Bachata', sources: [1328813587], skip: ['Gipsy Kings', 'Ivy Queen'] },
  { id: 'cumbia', label: 'Cumbia', sources: [1429144975], skip: ['Maluma', 'Feid', 'Ricky Martin'] },
  { id: 'flamenco', label: 'Flamenco', sources: [777756285, 8055829822] },
  { id: 'dancehall', label: 'Dancehall', sources: [2448916642, 2046959324] },
  { id: 'dub', label: 'Dub', sources: [1973876342], skip: ['Serge Gainsbourg', 'Busy Signal'] },
  { id: 'amapiano', label: 'Amapiano', sources: [5964916564, 14489327943] },
  { id: 'rumba-congolaise', label: 'Rumba et ambiance congolaise', sources: [13956980501] },
  { id: 'coupe-decale', label: 'Coupé-décalé', sources: [13953353541, 12331056071] },
  { id: 'city-pop', label: 'City pop', sources: [3884384422] },
  { id: 'bebop', label: 'Bebop', sources: [1168843891] },
  { id: 'cool-jazz', label: 'Cool jazz', sources: [5917932764] },
  { id: 'acid-jazz', label: 'Acid jazz', sources: [6056381684] },
  { id: 'jazz-manouche', label: 'Jazz manouche', sources: [5948832084] },
  { id: 'musique-de-film', label: 'Musique de film', sources: [1033974391] }
];

// Ambiances et activités. `taste` : sélections d'autres genres compatibles, lues seulement
// quand un genre ou un artiste est demandé en plus. `minBpm` : pour ce qui bouge, un titre
// d'un autre vivier convient aussi si son tempo, mesuré, suit. Rien de tel pour le calme :
// un tempo lent ne rend pas un titre doux.
const mood = (id, label) => ({ ...from(findMood, id, label || findMood(id).label), taste: findMood(id).taste });
const CALM = ['anti-stress', 'coin-du-feu', 'dimanche-matin', 'soul-douce', 'jazz-du-soir'];
const CONTEXTS = [
  mood('studieux', 'Pour se concentrer'),
  mood('anti-stress'),
  mood('coin-du-feu'),
  mood('dimanche-matin'),
  mood('jour-de-pluie'),
  mood('dormir'),
  mood('bonne-humeur'),
  mood('sur-la-route'),
  { id: 'calme', label: 'Calme', sources: many(findMood, CALM), taste: [...new Set(CALM.flatMap(id => findMood(id).taste))] },
  { id: 'triste', label: 'Mélancolique', sources: [1910358422, 8616373542, 685514175], taste: findMood('jour-de-pluie').taste },
  { id: 'ballades', label: 'Slows et ballades', sources: [8403360702, 8403499142, 2914102222], taste: [] },
  { id: 'yoga', label: 'Yoga et méditation', sources: [1379281715], taste: [] },
  { id: 'ete', label: 'Été', sources: [10361569942], taste: [] },
  { id: 'apero', label: 'Apéro', sources: [1857335662, 1908130662], taste: [] },
  { id: 'cuisiner', label: 'Pour cuisiner', sources: [5817452242, 8188318022], taste: [] },
  { id: 'menage', label: 'Pour le ménage', sources: [2018353622], taste: [], minBpm: 110 },
  { id: 'soiree', label: 'Fête et danse', sources: [2097558104, 1061059991, 1291471565, 1789817102], taste: [], minBpm: 115 },
  { id: 'energie', label: 'Énergique', sources: [7421024704, 2532117644, 1936903262, 1924357302], taste: [], minBpm: 120 },
  { id: 'sport', label: 'Pour le sport', sources: [2153050122, 2532117644, 1936903262, 1924357302], taste: [], minBpm: 120 },
  // Cadence d'un footing : 140 à 185 pas par minute. Choix SEVENZ, le tempo demandé prime.
  { id: 'courir', label: 'Pour courir', sources: [1358731495, 1459249921, 9160865322], taste: [], minBpm: 140, stride: true, bpm: { min: 140, max: 185 } }
];

// Sélections datées d'un genre : sans elles, « rap des années 90 » n'aurait que les rares
// titres de rap de la sélection générale « Années 90 ».
const DATED = {
  'rap-us': { 1980: [5172233424], 1990: [1724212365], 2000: [4676818664], 2010: [7662551722] },
  'rap-fr': { 1990: [1182010551], 2000: [4676814864], 2010: [14055903761, 14056390461] },
  rnb: { 1980: [8802867742], 1990: [5014738124], 2000: [2021626162], 2010: [5411628342] },
  pop: { 1980: [8512471762], 1990: [8311123682], 2000: [8326097522] },
  rock: { 1960: [1437011185], 1970: [1405240385], 1980: [8621268482], 1990: [1728093421], 2000: [1419215845] },
  electro: { 1990: [1950632062] },
  soul: { 1960: [8462280522], 1970: [8374111862], 1980: [7365666824], 1990: [8374115062] },
  jazz: { 1950: [5958115324], 1960: [6030306984], 1970: [9010389102], 1980: [9010235522], 1990: [9010394402] },
  reggae: { 1960: [3126413062], 1970: [8929743342], 1980: [2221494902] },
  metal: { 1980: [1294679255], 1990: [1471284255], 2000: [2004964442], 2010: [1045800791], 2020: [13693525421] },
  indie: { 1970: [8971645902], 1980: [1276784581], 1990: [5337198442], 2000: [9341070582], 2010: [6200785264] },
  chanson: { 1980: [791349661] }
};
DATED['soul-funk'] = DATED.soul;

function datedSources(genreId, decadeId) {
  if (genreId === 'rap') return [...datedSources('rap-fr', decadeId), ...datedSources('rap-us', decadeId)];
  return DATED[genreId]?.[decadeId] || [];
}

const findStyle = id => STYLES.find(s => s.id === id) || findGenre(id);
const findContext = id => CONTEXTS.find(c => c.id === id) || null;

module.exports = { STYLES, CONTEXTS, DATED, findStyle, findContext, datedSources };
