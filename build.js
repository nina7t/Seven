const fs = require('fs');
const path = require('path');

// Copie le fichier source vers le dossier webDir utilisé par Capacitor
const src = path.join(__dirname, 'index.html');
const destDir = path.join(__dirname, 'www');
const dest = path.join(destDir, 'index.html');

if (!fs.existsSync(src)) {
  console.error(`Source not found: ${src}`);
  process.exit(1);
}

fs.mkdirSync(destDir, { recursive: true });
fs.copyFileSync(src, dest);
console.log(`Built: ${src} -> ${dest} (${fs.statSync(dest).size} bytes)`);

// Recopié à la main jusqu'au 25/12/2026 : la publication s'arrêtait dès que sw.js changeait.
fs.copyFileSync(path.join(__dirname, 'sw.js'), path.join(destDir, 'sw.js'));

// Les polices étaient recopiées à la main dans www/ : une nouvelle police
// manquait alors dans l'APK sans aucun message.
const fontsSrc = path.join(__dirname, 'fonts');
if (fs.existsSync(fontsSrc)) {
  fs.cpSync(fontsSrc, path.join(destDir, 'fonts'), { recursive: true });
  console.log('Fonts copied');
}

// config.js n'est pas versionné : publiée sans lui, l'app n'a plus ni serveur ni compte.
// C'est arrivé le 19/12/2026 (construction depuis GitHub), sans aucun message.
const configSrc = path.join(__dirname, 'config.js');
if (!fs.existsSync(configSrc) || !/proxyUrl/.test(fs.readFileSync(configSrc, 'utf8'))) {
  console.error('config.js absent ou incomplet (voir config.example.js) : construction arrêtée.');
  process.exit(1);
}
fs.copyFileSync(configSrc, path.join(destDir, 'config.js'));

// version.json : liste des fichiers de www/ avec leur SHA-256. L'app iOS le lit au
// démarrage (plugin LiveUpdate) pour savoir s'il faut télécharger une nouvelle version
// du code web. La version dérive du contenu : rien ne change => pas de mise à jour.
const crypto = require('crypto');
const walk = (dir, base = '') => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const rel = base ? `${base}/${e.name}` : e.name;
  if (e.isDirectory()) return walk(path.join(dir, e.name), rel);
  return (e.name.startsWith('.') || rel === 'version.json') ? [] : [rel];
});
const files = walk(destDir).sort().map((rel) => ({
  path: rel,
  sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(destDir, rel))).digest('hex'),
}));
const version = crypto.createHash('sha256')
  .update(files.map((f) => `${f.path}:${f.sha256}`).join('\n')).digest('hex').slice(0, 12);
const manifest = JSON.stringify({ version, built: Date.now(), files }, null, 2);
fs.writeFileSync(path.join(destDir, 'version.json'), manifest);
fs.writeFileSync(path.join(__dirname, 'version.json'), manifest); // servi par Firebase Hosting
console.log(`version.json: ${version} (${files.length} fichiers)`);
