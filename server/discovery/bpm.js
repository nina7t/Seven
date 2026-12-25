// Tempo des titres des viviers (genres, styles, ambiances, décennies), mesuré une fois sur les extraits
// de 30 s de Deezer (scripts/bpm.py, Essentia) et rangé dans data/bpm.json : { id Deezer: BPM }.
// Le champ `bpm` de Deezer n'est rempli que pour un titre sur quatre. Mesure peu sûre : titre absent
// du fichier, jamais une valeur devinée. Un morceau rapide peut sortir à la moitié de son tempo
// (« Blinding Lights » : 85 au lieu de 171), limite de la mesure ;
// c'est corrigé pour la drum and bass et la jungle, où l'erreur est certaine.
const BPM = require('./data/bpm.json');
// Énergie des titres au tempo d'une foulée, mesurée par le même script : { id Deezer: 0 à 40 environ }.
let ENERGY = {};
try { ENERGY = require('./data/energy.json'); } catch (_) { /* pas encore mesurée : pas de séance de course */ }

const LIVELY = 20;                       // en dessous, trop calme pour courir (seuil essayé dans scripts/bpm.py)
const MIN_STRIDE = 134, MAX_STRIDE = 190; // pas par minute, du trot à la course rapide

/** BPM entier d'une piste Deezer, ou null s'il n'est pas connu. */
function bpmOf(deezerId) {
  const id = String(deezerId ?? '');
  return Object.hasOwn(BPM, id) ? BPM[id] : null;
}

/** Vrai si le tempo est connu et compris entre les deux bornes, incluses. */
function near(bpm, min = 0, max = Infinity) {
  return Number.isFinite(bpm) && bpm >= min && bpm <= max;
}

/** Énergie mesurée, ou null. */
function energyOf(deezerId) {
  const id = String(deezerId ?? '');
  return Object.hasOwn(ENERGY, id) ? ENERGY[id] : null;
}
const lively = deezerId => (energyOf(deezerId) ?? 0) >= LIVELY;

/**
 * Tempo retenu entre deux bornes, ou null. Pour un tempo rapide, un titre qui bouge compte aussi
 * au double : à 80 bpm, on fait deux pas par temps, soit 160 pas par minute.
 */
function tempoIn(deezerId, min = 0, max = Infinity) {
  const bpm = bpmOf(deezerId);
  if (near(bpm, min, max)) return bpm;
  return min >= MIN_STRIDE && near(bpm && bpm * 2, min, Math.min(max, MAX_STRIDE)) && lively(deezerId) ? bpm * 2 : null;
}

const hasEnergy = () => Object.keys(ENERGY).length > 0;

module.exports = { bpmOf, near, energyOf, lively, tempoIn, hasEnergy, LIVELY };
