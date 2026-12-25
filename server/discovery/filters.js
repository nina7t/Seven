const { normalizeForDedupe } = require('./normalize');

const PENALTY_KEYWORDS = [
  'reprise', 'cover by', 'karaoke', 'instrumental', 'acoustic cover',
  'live at', 'en concert', 'live version', 'live performance', 'live from',
  'remaster', 'remastered', 'radio edit', 'extended mix', 'club mix', 'dj mix',
  '8d audio', '8d', 'slowed', 'sped up', 'nightcore', 'tiktok version',
  'reaction', 'reacts to', 'compilation', 'playlist', 'medley', 'best of',
  'greatest hits', 'official video', 'clip officiel', 'music video'
];

const EXACT_STOPWORDS = new Set([
  'reaction video', 'audio visualizer', 'visualizer', ' lyric ', ' lyrics ',
  ' paroles ', ' full album ', 'album complet'
]);

function isBadVariant(title) {
  const lower = String(title).toLowerCase();
  if (PENALTY_KEYWORDS.some(k => lower.includes(k))) return true;
  if ([...EXACT_STOPWORDS].some(w => lower.includes(w))) return true;
  return false;
}

// Chansons de Noël : en décembre, elles montent dans les titres phares de Deezer et
// arrivaient dans des radios sans rapport (Sade, 25/12/2026). « Santa » seul ne suffit
// pas : Santa Monica, Santa Fe. « Merry Christmas Mr. Lawrence » est une musique de film.
const CHRISTMAS_TITLE = /christmas(?!,? mr)|x-?mas\b|\bno[eë]l\b|navidad|weihnacht|\bsanta(?:'s|’s)?(?: (?:claus|baby|tell me|is coming|looked|can)|$)|jingle bell|silver bells|sleigh ride|\brudolph\b|red[- ]nosed|frosty the snowman|mistletoe|let it snow|winter wonderland|marshmallow world|baby,? it['’]s cold outside|chestnuts roasting|holly jolly|deck the hall|little drummer boy|silent night|o,? holy night|stille nacht|carol of the bells|hark!? the herald|come all ye faithful|do you hear what i hear|mary,? did you know|vive le vent|mon beau sapin|douce nuit|minuit,? chr[eé]tien|divin enfant/i;
const CHRISTMAS_ALBUM = /christmas(?!,? mr)|x-?mas\b|\bno[eë]l\b|navidad|weihnacht/i;

/** Chanson de Noël, d'après son titre ou son album. Les invités ne comptent pas (« feat. Noel Gallagher »). */
function isChristmas({ title, album } = {}) {
  const main = String(title || '').replace(/[([]?\b(?:feat|ft|featuring|with)\b\.? [^)\]]*[)\]]?/gi, ' ').trim();
  return CHRISTMAS_TITLE.test(main) || CHRISTMAS_ALBUM.test(String(album || ''));
}

function trackKey(title, artist) {
  return `${normalizeForDedupe(artist || '')}|${normalizeForDedupe(title || '')}`;
}

/**
 * Filtre le vivier de candidats.
 *
 * @param {Array} candidates
 * @param {Object} opts
 * @param {string} opts.seedKey — clé du titre de départ (exclu)
 * @param {Set<string>} opts.excludeKeys — titres déjà passés dans CETTE radio
 * @param {Set<string>} opts.dislikedKeys — titres explicitement rejetés
 * @param {Object} opts.seed — titre de départ : les chansons de Noël ne restent que s'il en est une
 * @param {boolean} opts.keepBadVariants — true pour désactiver le filtre variantes
 */
function filterCandidates(candidates, opts = {}) {
  const {
    seedKey,
    excludeKeys = new Set(),
    dislikedKeys = new Set(),
    seed = null,
    keepBadVariants = false
  } = opts;

  // On n'exclut QUE ce qui a déjà été joué dans cette radio. L'historique
  // d'écoute ne sort plus du vivier : les titres connus sont la moitié de
  // l'intérêt d'une radio, ils sont dosés par le quota du séquenceur.
  const excluded = new Set(excludeKeys);
  const disliked = new Set(dislikedKeys);
  const keepChristmas = Boolean(seed) && isChristmas(seed);

  return candidates.filter(c => {
    if (!c.title || !c.artist) return false;
    if (seedKey && c.normalizedKey === seedKey) return false;
    if (excluded.has(c.normalizedKey)) return false;
    if (disliked.has(c.normalizedKey)) return false;
    if (!keepBadVariants && isBadVariant(c.title)) return false;
    if (!keepChristmas && isChristmas(c)) return false;
    return true;
  });
}

module.exports = {
  isBadVariant,
  isChristmas,
  trackKey,
  filterCandidates
};
