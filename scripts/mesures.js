#!/usr/bin/env node
// Chiffres de la mesure anonyme (événements envoyés par mTrack dans index.html).
// Deux questions : trouve-t-on vite ? est-ce que ça se lit ?
//
//   node scripts/mesures.js            7 derniers jours
//   node scripts/mesures.js 30         30 derniers jours
//
// Lecture avec le compte de la CLI Firebase (firebase login) : les règles
// Firestore interdisent toute lecture depuis l'app, ce compte les contourne.
const { execSync } = require('child_process');
const os = require('os');
const path = require('path');

const PROJECT = 'sevenz-7beb7';
const DAYS = Number(process.argv[2]) || 7;

function token() {
  // Une commande quelconque rafraîchit le jeton stocké par la CLI.
  execSync('firebase projects:list', { stdio: 'ignore' });
  const store = require(path.join(os.homedir(), '.config/configstore/firebase-tools.json'));
  const t = store.tokens?.access_token;
  if (!t) throw new Error('Pas de jeton : lance « firebase login »');
  return t;
}

// Valeur Firestore REST → valeur JS.
function val(v) {
  if (!v) return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return new Date(v.timestampValue);
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(val);
  if ('mapValue' in v) return fields(v.mapValue.fields);
  return undefined;
}
function fields(f = {}) { return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, val(v)])); }

async function load() {
  const since = new Date(Date.now() - DAYS * 86400e3).toISOString();
  const res = await fetch(`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents:runQuery`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: 'events' }],
      where: { fieldFilter: { field: { fieldPath: 'at' }, op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: since } } },
      orderBy: [{ field: { fieldPath: 'at' } }],
    } }),
  });
  if (!res.ok) throw new Error(`Firestore ${res.status} : ${await res.text()}`);
  return (await res.json()).filter(r => r.document).map(r => fields(r.document.fields))
    .filter(d => d.install !== 'test');
}

const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const p90 = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * 0.9))]; };
const sec = ms => ms == null ? '—' : (ms / 1000).toFixed(1) + ' s';
const pct = (n, d) => d ? Math.round(100 * n / d) + ' %' : '—';
const top = (list, n = 10) => Object.entries(list.reduce((m, k) => (m[k] = (m[k] || 0) + 1, m), {}))
  .sort((a, b) => b[1] - a[1]).slice(0, n);
const h = t => console.log('\n' + t + '\n' + '─'.repeat(t.length));

(async () => {
  const docs = await load();
  // Une session = un lancement de l'app. Ses événements, dans l'ordre.
  const sessions = {};
  for (const d of docs) {
    const s = sessions[d.session] ||= { platform: d.platform, install: d.install, ev: [] };
    for (const e of d.events || []) s.ev.push(e);
  }
  for (const s of Object.values(sessions)) s.ev.sort((a, b) => a.t - b.t);
  const all = Object.values(sessions).flatMap(s => s.ev.map(e => ({ ...e, platform: s.platform })));
  const of = name => all.filter(e => e.e === name);

  console.log(`SEVENZ — ${DAYS} derniers jours`);
  console.log(`${Object.keys(sessions).length} lancements, ${new Set(Object.values(sessions).map(s => s.install)).size} appareils`
    + ` (${top(Object.values(sessions).map(s => s.platform)).map(([k, n]) => `${k} ${n}`).join(', ')})`);
  if (!all.length) { console.log('\nAucun événement pour l’instant.'); return; }

  // ── TROUVE-T-ON VITE ? ──────────────────────────────────────────
  h('Trouve-t-on vite ?');
  let searches = 0, tapped = 0, reformulated = 0;
  for (const s of Object.values(sessions)) {
    const ev = s.ev;
    ev.forEach((e, i) => {
      if (e.e !== 'search' || e.re) return;
      searches++;
      const next = ev.slice(i + 1).find(x => x.e === 'result_tap' || (x.e === 'search' && !x.re));
      if (next?.e === 'result_tap') tapped++;
      else if (next?.e === 'search' && next.t - e.t < 60000) reformulated++;
    });
  }
  const taps = of('result_tap');
  const okSearch = of('play_ok').filter(e => e.rank != null);
  console.log(`Recherches : ${searches}`);
  console.log(`  suivies d’un titre touché  ${pct(tapped, searches)}`);
  console.log(`  reformulées dans la minute ${pct(reformulated, searches)}`);
  console.log(`  sans aucun résultat        ${of('search').filter(e => !e.re && e.n === 0).length}`);
  console.log(`Recherche → titre touché : médiane ${sec(median(taps.map(e => e.sinceSearch).filter(x => x != null)))}`);
  console.log(`Recherche → son entendu  : médiane ${sec(median(okSearch.map(e => e.sinceSearch + e.ms)))}`);
  console.log(`Rang du résultat touché : ${top(taps.map(e => e.rank + 1), 5).map(([r, n]) => `#${r} ×${n}`).join('  ')}`);
  console.log(`Ouverture → premier son : médiane ${sec(median(of('play_ok').map(e => e.sinceOpen).filter(x => x != null)))}`);
  const empty = of('search').filter(e => e.n === 0 && e.q);
  if (empty.length) console.log('Cherché sans rien trouver : ' + top(empty.map(e => e.q.toLowerCase()), 10).map(([q, n]) => `« ${q} »${n > 1 ? ' ×' + n : ''}`).join(', '));
  if (of('search_fail').length) console.log(`Recherches en erreur (réseau/serveur) : ${of('search_fail').length}`);

  // ── EST-CE QUE ÇA SE LIT ? ──────────────────────────────────────
  h('Est-ce que ça se lit ?');
  const ok = of('play_ok'), fail = of('play_fail'), aband = of('play_abandon');
  const okTap = ok.filter(e => e.how === 'tap');
  console.log(`Lectures réussies ${ok.length}, échecs ${fail.length} (${pct(fail.length, ok.length + fail.length)}), abandons pendant le chargement ${aband.length}`);
  console.log(`Appui → son : médiane ${sec(median(okTap.map(e => e.ms)))}, 9 sur 10 sous ${sec(p90(okTap.map(e => e.ms)))}, plus de 3 s : ${pct(okTap.filter(e => e.ms > 3000).length, okTap.length)}`);
  for (const [p] of top(okTap.map(e => e.platform))) {
    const ms = okTap.filter(e => e.platform === p).map(e => e.ms);
    console.log(`  ${p.padEnd(8)} médiane ${sec(median(ms))}, 9 sur 10 sous ${sec(p90(ms))} (${ms.length})`);
  }
  console.log(`  dont recherche de la vidéo : médiane ${sec(median(ok.map(e => e.resolveMs).filter(x => x != null)))}`);
  console.log(`Lu grâce au repli serveur : ${pct(ok.filter(e => e.via === 'serveur').length, ok.length)}`);
  if (aband.length) console.log(`Abandon après : médiane ${sec(median(aband.map(e => e.ms)))}`);
  if (fail.length) {
    console.log('Raisons d’échec : ' + top(fail.map(e => `${e.reason} (${e.platform})`), 6).map(([r, n]) => `${r} ×${n}`).join(' ; '));
    console.log('Titres qui échouent le plus :');
    for (const [t, n] of top(fail.map(e => `${e.title} — ${e.artist}`), 10)) console.log(`  ×${n}  ${t}`);
  }
  const skips = of('skip');
  console.log(`Titres passés : ${skips.length}, dont avant 15 s : ${pct(skips.filter(e => e.at < 15).length, skips.length)}`);

  // ── PARCOURS ────────────────────────────────────────────────────
  h('Parcours');
  const nav = Object.values(sessions).map(s => s.ev.filter(e => e.e === 'screen' || e.e === 'tab').map(e => e.v));
  console.log('Écrans les plus vus : ' + top(nav.flat(), 8).map(([v, n]) => `${v} ${n}`).join(', '));
  const pairs = nav.flatMap(seq => seq.slice(1).map((v, i) => `${seq[i]} → ${v}`).filter(p => !/^(\S+) → \1$/.test(p)));
  console.log('Enchaînements les plus fréquents :');
  for (const [p, n] of top(pairs, 10)) console.log(`  ×${n}  ${p}`);
})().catch(e => { console.error(e.message); process.exit(1); });
