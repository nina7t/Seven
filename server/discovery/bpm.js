// Tempo des titres des viviers (genres, styles, ambiances, décennies), mesuré une fois sur les extraits
// de 30 s de Deezer (scripts/bpm.py, Essentia) et rangé dans data/bpm.json : { id Deezer: BPM }.
// Le champ `bpm` de Deezer n'est rempli que pour un titre sur quatre. Mesure peu sûre : titre absent
// du fichier, jamais une valeur devinée. Un morceau rapide peut sortir à la moitié de son tempo
// (« Blinding Lights » : 85 au lieu de 171), limite de la mesure ;
// c'est corrigé pour la drum and bass et la jungle, où l'erreur est certaine.
const BPM = require('./data/bpm.json');

/** BPM entier d'une piste Deezer, ou null s'il n'est pas connu. */
function bpmOf(deezerId) {
  const id = String(deezerId ?? '');
  return Object.hasOwn(BPM, id) ? BPM[id] : null;
}

/** Vrai si le tempo est connu et compris entre les deux bornes, incluses. */
function near(bpm, min = 0, max = Infinity) {
  return Number.isFinite(bpm) && bpm >= min && bpm <= max;
}

module.exports = { bpmOf, near };
