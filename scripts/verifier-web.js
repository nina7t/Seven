#!/usr/bin/env node
// Juste avant `firebase deploy` : le site sert les fichiers de la racine, alors que version.json
// a été calculé plus tôt par build.js. Un fichier modifié entre les deux, et tous les téléphones
// refuseraient la mise à jour (« empreinte différente »).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const { version, files } = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
const bad = files.filter(({ path: p, sha256 }) => {
  const f = path.join(ROOT, p);
  return !fs.existsSync(f) || crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') !== sha256;
}).map((f) => f.path);
if (bad.length) {
  console.error(`✖ Publication arrêtée, différent de version.json : ${bad.join(', ')}. Relance la commande.`);
  process.exit(1);
}
console.log(`✔ ${version} : ${files.length} fichiers vérifiés`);
