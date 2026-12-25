#!/usr/bin/env node
// Tests de firestore.rules contre l'émulateur, projet factice : la vraie base n'est jamais touchée.
//   firebase emulators:exec --project demo-sevenz --only firestore "node scripts/test-regles.js"
// (JDK 21 requis.) Aucune dépendance : l'API REST de l'émulateur, avec des jetons non signés.
const HOST = process.env.FIRESTORE_EMULATOR_HOST;
if (!HOST) { console.error('À lancer par « firebase emulators:exec » (voir en tête du fichier).'); process.exit(1); }
const DB = 'projects/demo-sevenz/databases/(default)', ROOT = `http://${HOST}/v1/${DB}/documents`;

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = uid => `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: uid, user_id: uid, aud: 'demo-sevenz', iss: 'https://securetoken.google.com/demo-sevenz', iat: 1, exp: 9999999999, firebase: { sign_in_provider: 'password' } })}.`;
const call = async (uid, path, body, method = body ? 'POST' : 'GET') => {
  const r = await fetch(ROOT + path, { method, headers: { 'content-type': 'application/json', ...(uid ? { authorization: `Bearer ${token(uid)}` } : {}) }, body: body && JSON.stringify(body) });
  const json = await r.json().catch(() => null);
  if (r.status !== 200 && r.status !== 403 && r.status !== 404) throw new Error(`${r.status} ${JSON.stringify(json)}`);
  return { ok: r.status === 200, json };
};
const NOW = Symbol('heure du serveur');
const val = v => v === null ? { nullValue: null } : typeof v === 'string' ? { stringValue: v } : typeof v === 'boolean' ? { booleanValue: v }
  : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
  : v instanceof Date ? { timestampValue: v.toISOString() } : Array.isArray(v) ? { arrayValue: { values: v.map(val) } }
  : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } };
const name = path => `${DB}/documents/${path}`;
const now = d => Object.keys(d).filter(k => d[k] === NOW).map(k => ({ fieldPath: k, setToServerValue: 'REQUEST_TIME' }));
const fields = d => Object.fromEntries(Object.entries(d).filter(([, v]) => v !== NOW).map(([k, v]) => [k, val(v)]));
const set = (path, d) => ({ update: { name: name(path), fields: fields(d) }, updateTransforms: now(d) });
/** Change les champs cités et eux seuls ; undefined retire le champ. */
const patch = (path, d) => {
  const plain = Object.keys(d).filter(k => d[k] !== NOW), kept = Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined));
  return { update: { name: name(path), fields: fields(kept) }, updateMask: { fieldPaths: plain }, updateTransforms: now(d), currentDocument: { exists: true } };
};
const del = path => ({ delete: name(path) });
const write = (uid, ...writes) => call(uid, ':commit', { writes }).then(r => r.ok);
const read = (uid, path) => call(uid, '/' + path).then(r => r.ok);
const query = (uid, collectionId, filter, parent = '') => call(uid, `${parent}:runQuery`, { structuredQuery: { from: [{ collectionId }], ...(filter ? { where: { fieldFilter: filter } } : {}) } }).then(r => r.ok);
const eq = (f, v) => ({ field: { fieldPath: f }, op: 'EQUAL', value: val(v) });
/** Écrit avec les droits de l'émulateur : pour poser un état que les règles refuseraient. */
const force = (path, d) => fetch(`${ROOT}/${path}`, { method: 'PATCH', headers: { authorization: 'Bearer owner', 'content-type': 'application/json' }, body: JSON.stringify({ fields: fields(d) }) });
const has = (f, v) => ({ field: { fieldPath: f }, op: 'ARRAY_CONTAINS', value: val(v) });

let bad = 0, count = 0;
const check = async (want, label, promise) => {
  const got = await promise; count++;
  if (got !== want) { bad++; console.log(`KO  ${label} : ${got ? 'accepté' : 'refusé'}`); }
};
const yes = (label, p) => check(true, label, p), no = (label, p) => check(false, label, p);

const P1 = 'PlaylistFactice00000000001', P2 = 'PlaylistFactice00000000002', P3 = 'PlaylistFactice00000000003', P4 = 'PlaylistFactice00000000004', LINK = 'InvitationFactice0000000001', OLD = 'InvitationFactice0000000002', COPY = 'CopieFactice000000000000001';
const who = (n, p = '') => ({ n, p });
const list = (owner, extra = {}) => ({ v: 1, owner, name: 'Route', desc: '', cover: '', memberIds: [owner], members: { [owner]: who('Alix') }, at: NOW, rev: NOW, ...extra });
const track = (by, extra = {}) => ({ t: 'Titre', a: 'Artiste', al: '', ai: '', v: '', d: 200, s: '', i: '', c: '', pos: 1, by, at: NOW, ...extra });
const touch = (id = P1) => patch(`collabs/${id}`, { rev: NOW });
const days = n => new Date(Date.now() + n * 864e5);
const invite = (extra = {}) => ({ pl: P1, owner: 'alix', name: 'Route', by: who('Alix'), exp: days(7), ...extra });
const copy = (extra = {}) => ({ v: 1, owner: 'alix', src: 'abc', name: 'Route', by: who('Alix'), tracks: [{ t: 'Titre', a: 'Artiste' }], at: NOW, ...extra });
const join = (uid, link, before, extra = {}, id = P1) => [set(`collabs/${id}/joins/${uid}`, { token: link }),
  patch(`collabs/${id}`, { memberIds: [...Object.keys(before), uid], members: { ...before, [uid]: who('Billie') }, ...extra })];

(async () => {
  await fetch(`http://${HOST}/emulator/v1/${DB}/documents`, { method: 'DELETE' });
  const evil = 'https://exemple.test/traceur.gif';

  const A = { alix: who('Alix', 'https://lh3.googleusercontent.com/a/abc=s96-c') };

  // ── Créer
  await no('créer sans compte', write(null, set(`collabs/${P1}`, list('alix'))));
  await no('créer au nom d’un autre', write('billie', set(`collabs/${P1}`, list('alix'))));
  await no('créer pour un autre', write('billie', set(`collabs/${P1}`, list('alix', { memberIds: ['billie'], members: { billie: who('Billie') } }))));
  await no('créer avec un membre caché', write('alix', set(`collabs/${P1}`, list('alix', { memberIds: ['alix', 'billie'] }))));
  await no('créer avec un identifiant court', write('alix', set('collabs/court', list('alix'))));
  await no('créer en ajoutant quelqu’un d’office', write('alix', set(`collabs/${P1}`, list('alix', { memberIds: ['alix', 'billie'], members: { alix: who('Alix'), billie: who('Billie') } }))));
  await no('nom avec une adresse e-mail', write('alix', set(`collabs/${P1}`, list('alix', { members: { alix: who('alix@exemple.test') } }))));
  await no('photo hors Google', write('alix', set(`collabs/${P1}`, list('alix', { members: { alix: who('Alix', evil) } }))));
  await no('champ e-mail en plus', write('alix', set(`collabs/${P1}`, list('alix', { members: { alix: { ...who('Alix'), email: 'x' } } }))));
  await no('champ inconnu', write('alix', set(`collabs/${P1}`, list('alix', { mail: 'x' }))));
  await no('nom vide', write('alix', set(`collabs/${P1}`, list('alix', { name: '' }))));
  await no('nom trop long', write('alix', set(`collabs/${P1}`, list('alix', { name: 'x'.repeat(101) }))));
  await no('nom qui n’est pas un texte', write('alix', set(`collabs/${P1}`, list('alix', { name: 3 }))));
  await no('pochette en http', write('alix', set(`collabs/${P1}`, list('alix', { cover: 'http://exemple.test/a.jpg' }))));
  await no('date choisie par le client', write('alix', set(`collabs/${P1}`, list('alix', { rev: days(9) }))));
  await yes('créer', write('alix', set(`collabs/${P1}`, list('alix', { members: A })), set(`collabs/${P1}/tracks/h1`, track('alix')), set(`invites/${LINK}`, invite())));
  await yes('créer une autre', write('camille', set(`collabs/${P2}`, list('camille'))));
  await yes('le même créateur, une deuxième', write('alix', set(`collabs/${P3}`, list('alix', { members: A }))));

  // ── Lire
  await yes('le créateur lit', read('alix', `collabs/${P1}`));
  await yes('le créateur lit les titres', query('alix', 'tracks', null, `/collabs/${P1}`));
  await yes('mes playlists', query('alix', 'collabs', has('memberIds', 'alix')));
  await no('un non-membre lit', read('billie', `collabs/${P1}`));
  await no('sans compte lit', read(null, `collabs/${P1}`));
  await no('un non-membre lit les titres', query('billie', 'tracks', null, `/collabs/${P1}`));
  await no('un non-membre lit un titre', read('billie', `collabs/${P1}/tracks/h1`));
  await no('lister toutes les playlists', query('billie', 'collabs'));
  await no('lister celles d’une autre personne', query('billie', 'collabs', has('memberIds', 'alix')));
  await no('chercher par créateur', query('billie', 'collabs', eq('owner', 'alix')));

  // ── Invitation
  await yes('avec le lien, sans compte : aperçu', read(null, `invites/${LINK}`));
  await no('lister les invitations', query('billie', 'invites'));
  await no('lister celles d’une autre personne', query('billie', 'invites', eq('owner', 'alix')));
  await yes('retrouver les siennes', query('alix', 'invites', eq('owner', 'alix')));
  await no('invitation par un non-créateur', write('billie', set(`invites/${OLD}`, invite({ owner: 'billie' }))));
  await no('invitation signée d’un autre', write('billie', set(`invites/${OLD}`, invite())));
  await no('invitation de plus de 8 jours', write('alix', set(`invites/${OLD}`, invite({ exp: days(9) }))));
  await no('invitation déjà passée', write('alix', set(`invites/${OLD}`, invite({ exp: days(-1) }))));
  await no('invitation au jeton court', write('alix', set('invites/court', invite())));
  await no('modifier une invitation', write('alix', patch(`invites/${LINK}`, { exp: days(7.5) })));

  // ── Rejoindre
  await no('entrer sans lien', write('billie', join('billie', LINK, A)[1]));
  await no('entrer avec un mauvais lien', write('billie', ...join('billie', OLD, A)));
  await no('entrer chez quelqu’un d’autre avec ce lien', write('billie', ...join('billie', LINK, { camille: who('Alix') }, {}, P2)));
  await no('entrer dans une autre playlist du même créateur', write('billie', ...join('billie', LINK, A, {}, P3)));
  await no('entrer avec un inconnu en plus', write('billie', ...join('billie', LINK, A, { memberIds: ['alix', 'billie', 'dany'] })));
  await no('entrer en sortant le créateur de la liste', write('billie', ...join('billie', LINK, A, { memberIds: ['billie'] })));
  await no('entrer et prendre la propriété', write('billie', ...join('billie', LINK, A, { owner: 'billie' })));
  await no('entrer et renommer la playlist', write('billie', ...join('billie', LINK, A, { name: 'À moi' })));
  await no('entrer et renommer le créateur', write('billie', ...join('billie', LINK, { alix: who('Autre') })));
  await no('entrer à la place du créateur', write('billie', ...join('billie', LINK, {})));
  await no('faire entrer quelqu’un d’autre', write('billie', set(`collabs/${P1}/joins/dany`, { token: LINK }), join('dany', LINK, A)[1]));
  await no('entrer avec son e-mail pour nom', write('billie', ...join('billie', LINK, A, { members: { ...A, billie: who('billie@exemple.test') } })));
  await no('entrer sans compte', write(null, ...join('billie', LINK, A)));
  await no('laisser un jeton sans entrer', write('billie', set(`collabs/${P1}/joins/billie`, { token: LINK })));
  await yes('entrer avec le lien', write('billie', ...join('billie', LINK, A)));
  const B = { ...A, billie: who('Billie') };
  await no('relire un jeton', read('alix', `collabs/${P1}/joins/billie`));
  await no('relire son jeton', read('billie', `collabs/${P1}/joins/billie`));
  await yes('le membre lit', read('billie', `collabs/${P1}`));

  // ── Titres
  const T = `collabs/${P1}/tracks/`;
  await yes('un membre ajoute', write('billie', touch(), set(T + 'h2', track('billie', { pos: 2.5, v: 'abcdefghij_', c: 'https://cdn-images.dzcdn.net/a.jpg' }))));
  await no('ajouter sans prévenir les autres', write('billie', set(T + 'h3', track('billie'))));
  await no('ajouter au nom d’un autre', write('billie', touch(), set(T + 'h3', track('alix'))));
  await no('un non-membre ajoute', write('dany', touch(), set(T + 'h3', track('dany'))));
  await no('écraser le titre d’un autre', write('billie', touch(), set(T + 'h1', track('billie'))));
  await no('changer le nom d’un titre', write('alix', touch(), patch(T + 'h1', { t: 'Autre' })));
  await no('changer qui a ajouté', write('billie', touch(), patch(T + 'h1', { by: 'billie' })));
  for (const [label, extra] of Object.entries({ 'vidéo invalide': { v: 'x"onerror=' }, 'pochette en http': { c: 'http://a.test/a' }, 'pochette avec guillemet': { c: 'https://a.test/a"b' }, 'titre vide': { t: '' }, 'titre énorme': { t: 'x'.repeat(301) },
    'titre objet': { t: { a: 1 } }, 'durée négative': { d: -1 }, 'place hors bornes': { pos: 2e9 }, 'place en texte': { pos: '1' }, 'champ en plus': { note: 'x' }, 'date choisie': { at: days(0) } }))
    await no('ajouter : ' + label, write('billie', touch(), set(T + 'h3', track('billie', extra))));
  await no('clé de titre invalide', write('billie', touch(), set(T + 'A-b', track('billie'))));
  await yes('un membre déplace', write('billie', touch(), patch(T + 'h1', { pos: 9 })));
  await yes('un membre retire', write('billie', touch(), del(T + 'h1')));
  await yes('retirer deux fois ne bloque pas', write('alix', touch(), del(T + 'h1')));
  await yes('300 titres d’un coup', write('alix', touch(), ...Array.from({ length: 300 }, (_, i) => set(`${T}n${i}`, track('alix', { pos: i })))));

  // ── Droits d'un membre
  const C = `collabs/${P1}`;
  await no('un membre renomme', write('billie', patch(C, { name: 'Autre' })));
  await no('un membre renomme en ajoutant un titre', write('billie', patch(C, { name: 'Autre', rev: NOW })));
  await no('un membre prend la propriété en ajoutant un titre', write('billie', patch(C, { owner: 'billie', rev: NOW })));
  await no('un membre avance la date', write('billie', patch(C, { rev: days(30) })));
  await no('un membre prend la propriété', write('billie', patch(C, { owner: 'billie' })));
  await no('un membre retire le créateur', write('billie', patch(C, { memberIds: ['billie'], members: { billie: who('Billie') } })));
  await no('un membre retire le créateur, liste seule', write('billie', patch(C, { memberIds: ['billie'] })));
  await no('un membre supprime', write('billie', del(C)));
  await no('un membre annule l’invitation', write('billie', del(`invites/${LINK}`)));
  await no('un membre crée une invitation', write('billie', set(`invites/${OLD}`, invite({ owner: 'billie' }))));
  await no('un membre ajoute quelqu’un', write('billie', patch(C, { memberIds: ['alix', 'billie', 'dany'], members: { ...B, dany: who('Dany') } })));
  await yes('une troisième personne entre', write('dany', ...join('dany', LINK, B)));
  const D = { ...B, dany: who('Billie') };
  await no('un membre en retire un autre', write('billie', patch(C, { memberIds: ['alix', 'billie'], members: B })));
  await no('partir en renommant quelqu’un', write('dany', patch(C, { memberIds: ['alix', 'billie'], members: { ...B, billie: who('Autre') } })));
  await yes('partir', write('dany', patch(C, { memberIds: ['alix', 'billie'], members: B }), del(`${C}/joins/dany`)));
  await no('après être parti : lire', read('dany', C));
  await no('après être parti : ajouter', write('dany', touch(), set(T + 'h5', track('dany'))));

  // ── Droits du créateur
  await yes('renommer', write('alix', patch(C, { name: 'Autre route', desc: 'x', cover: 'https://cdn-images.dzcdn.net/a.jpg' })));
  await no('donner la propriété', write('alix', patch(C, { owner: 'billie' })));
  await no('ajouter quelqu’un d’office', write('alix', patch(C, { memberIds: ['alix', 'billie', 'dany'], members: D })));
  await no('renommer un membre', write('alix', patch(C, { members: { ...A, billie: who('Autre') } })));
  await no('partir de sa playlist', write('alix', patch(C, { memberIds: ['billie'], members: { billie: who('Billie') } })));
  await yes('retirer un membre et annuler le lien', write('alix', patch(C, { memberIds: ['alix'], members: A }), del(`${C}/joins/billie`), del(`invites/${LINK}`)));
  await no('retiré : lire', read('billie', C));
  await no('retiré : revenir avec l’ancien lien', write('billie', ...join('billie', LINK, A)));
  await no('lien annulé : aperçu', read(null, `invites/${LINK}`));
  await force(`invites/${OLD}`, invite({ exp: days(-1) }));
  await no('lien périmé : aperçu', read(null, `invites/${OLD}`));
  await no('lien périmé : entrer', write('billie', ...join('billie', OLD, A)));
  // 30 personnes au plus
  const crowd = n => Object.fromEntries([['alix', who('Alix')], ...Array.from({ length: n - 1 }, (_, i) => ['m' + i, who('M' + i)])]);
  await force(`invites/${LINK}`, invite({ pl: P4 }));
  for (const [n, want] of [[29, yes], [30, no]]) {
    await force(`collabs/${P4}`, list('alix', { memberIds: Object.keys(crowd(n)), members: crowd(n), at: days(-1), rev: days(-1) }));
    await want(`entrer à ${n} membres`, write('billie', ...join('billie', LINK, crowd(n), {}, P4)));
  }
  await no('supprimer celle d’un autre', write('billie', del(C)));
  await yes('supprimer', write('alix', del(C)));
  await no('titres d’une playlist supprimée', query('alix', 'tracks', null, `/collabs/${P1}`));

  // ── Copie en lecture seule
  await no('copie sans compte', write(null, set(`shares/${COPY}`, copy())));
  await no('copie au nom d’un autre', write('billie', set(`shares/${COPY}`, copy())));
  await no('copie vide', write('alix', set(`shares/${COPY}`, copy({ tracks: [] }))));
  await no('copie de plus de 1000 titres', write('alix', set(`shares/${COPY}`, copy({ tracks: Array(1001).fill('x') }))));
  await no('copie signée d’une adresse e-mail', write('alix', set(`shares/${COPY}`, copy({ by: who('alix@exemple.test') }))));
  await no('copie à l’identifiant court', write('alix', set('shares/court', copy())));
  await yes('copie', write('alix', set(`shares/${COPY}`, copy())));
  await yes('la lire sans compte', read(null, `shares/${COPY}`));
  await no('lister les copies', query('billie', 'shares'));
  await no('lister celles d’un autre', query('billie', 'shares', eq('owner', 'alix')));
  await yes('retrouver les siennes', query('alix', 'shares', eq('owner', 'alix')));
  await no('écraser la copie d’un autre', write('billie', set(`shares/${COPY}`, copy({ owner: 'billie' }))));
  await no('supprimer la copie d’un autre', write('billie', del(`shares/${COPY}`)));
  await yes('la remplacer', write('alix', set(`shares/${COPY}`, copy({ name: 'Autre' }))));
  await yes('arrêter le partage', write('alix', del(`shares/${COPY}`)));

  // ── Le reste ne bouge pas
  await yes('mon compte', write('alix', set('users/alix', { x: 1 })));
  await no('le compte d’un autre', read('billie', 'users/alix'));
  await no('relire les mesures', query('alix', 'events'));
  await no('autre collection', write('alix', set('ailleurs/x', { x: 1 })));
  console.log(bad ? `${bad} KO sur ${count}` : `${count} règles vérifiées, tout est ok`);
  process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
