#!/usr/bin/env node
// Publie une nouvelle version de l'application Android, proposée à distance aux téléphones.
//
//   npm run publier-android -- "Ce qui change, en une phrase."
//   npm run publier-android -- --essai      compile seulement, ne publie rien
//
// À utiliser quand le code natif (android/) a changé. Pour index.html seul, `npm run
// publier` suffit : les téléphones le récupèrent sans rien demander.
// L'APK part dans les « Releases » GitHub (Firebase refuse les .apk sur l'offre gratuite) ;
// android.json, servi par Firebase, dit aux téléphones quelle version existe.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const REPO = 'nina7t/Seven';
const GRADLE = path.join(ROOT, 'android/app/build.gradle');
const APK = path.join(ROOT, 'android/app/build/outputs/apk/debug/app-debug.apk');
const args = process.argv.slice(2);
const essai = args.includes('--essai');
const notes = args.filter(a => a !== '--essai').join(' ').trim();
const run = (cmd, a, opts = {}) => execFileSync(cmd, a, { cwd: ROOT, stdio: 'inherit', ...opts });
const read = (cmd, a) => execFileSync(cmd, a, { cwd: ROOT, encoding: 'utf8' }).trim();
const stop = msg => { console.error('✖ ' + msg); process.exit(1); };

if (!essai) {
  if (!notes) stop('Ajoute une phrase : npm run publier-android -- "Ce qui change."');
  if (read('git', ['status', '--porcelain', '--', 'index.html', 'android', 'local-plugins', 'package.json'])) stop('Des changements ne sont pas commités.');
  run('git', ['fetch', '-q']);
  if (read('git', ['rev-parse', 'HEAD']) !== read('git', ['rev-parse', '@{u}'])) stop('Pousse d’abord les commits sur GitHub.');
}

const gradle = fs.readFileSync(GRADLE, 'utf8');
const ANDROID_JSON = path.join(ROOT, 'android.json');
const actuel = Number(gradle.match(/versionCode (\d+)/)[1]);
const publie = JSON.parse(fs.readFileSync(ANDROID_JSON, 'utf8')).versionCode;
// Un essai garde le numéro actuel : la vraie version aura toujours un numéro supérieur.
const code = essai ? actuel : Math.max(actuel, publie) + 1;
const name = `1.${code}`;
let done = false;
try {
  fs.writeFileSync(GRADLE, gradle.replace(/versionCode \d+/, `versionCode ${code}`).replace(/versionName "[^"]*"/, `versionName "${name}"`));
  run('node', ['build.js']);
  run('npx', ['cap', 'copy', 'android']);
  // Capacitor 8 exige le JDK 21.
  const JAVA_HOME = process.env.SEVENZ_JAVA_HOME || '/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home';
  run('./gradlew', ['-q', ':app:testDebugUnitTest', ':app:assembleDebug'], { cwd: path.join(ROOT, 'android'), env: { ...process.env, JAVA_HOME } });
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(APK)).digest('hex');
  console.log(`APK ${name} (${code}) — ${sha256}`);
  if (!essai) {
    const tag = `android-${code}`;
    const file = path.join(path.dirname(APK), 'SEVENZ.apk');
    fs.copyFileSync(APK, file);
    run('gh', ['release', 'create', tag, file, '-R', REPO, '--title', `SEVENZ ${name} (Android)`, '--notes', notes]);
    done = true;   // le numéro est pris : le garder même si la suite échoue
    fs.writeFileSync(ANDROID_JSON, JSON.stringify({
      versionCode: code, versionName: name, notes, sha256,
      url: `https://github.com/${REPO}/releases/download/${tag}/SEVENZ.apk`,
    }, null, 2) + '\n');
    try {
      run('node', ['scripts/verifier-web.js']);
      run('firebase', ['deploy', '--only', 'hosting']);
    } catch (e) { stop('APK en ligne, mais pas encore proposé aux téléphones : termine avec `npm run publier`.'); }
    console.log('✔ Publié. À commiter : android.json, android/app/build.gradle, www/');
  }
} finally {
  if (!done) fs.writeFileSync(GRADLE, gradle);   // échec ou essai : le numéro ne bouge pas
}
