const test = require('node:test');
const assert = require('node:assert/strict');
const { createAboutFinder, throttled, sharesRelease, cleanIntro } = require('../../artist-about');
const { topRelease } = require('../../artist-albums');

const notFound = () => Promise.reject(Object.assign(new Error('404'), { response: { status: 404 } }));
// Faux réseau : première clé contenue dans l'adresse.
function net(routes) {
  const calls = [];
  const get = url => {
    calls.push(url);
    const hit = Object.keys(routes).find(k => url.includes(k));
    if (!hit) return notFound();
    return routes[hit] instanceof Error ? Promise.reject(routes[hit]) : Promise.resolve(routes[hit]);
  };
  return { get, calls };
}
const wikidata = q => ({ relations: [{ type: 'wikidata', url: { resource: `https://www.wikidata.org/wiki/${q}` } }] });
const extract = text => ({ query: { pages: { 1: { extract: text } } } });
const inconnu = { query: { search: [] } };   // identifiant Deezer absent de Wikidata
const LONG = 'Air est un duo de musique électronique français formé à Versailles en 1995.';
const air = { id: 1, name: 'Air', albumTitles: async () => ['Moon Safari', 'Air'] };

test('l’identifiant Deezer connu de Wikidata suffit, sans passer par MusicBrainz', async () => {
  const { get, calls } = net({
    'P2722%3D1&': { query: { search: [{ title: 'Q42' }] } },
    wbgetentities: { entities: { Q42: { sitelinks: { frwiki: { title: 'Air (groupe)' } } } } },
    'fr.wikipedia.org': extract(LONG)
  });
  assert.equal((await createAboutFinder({ get, gap: 0 }).findBio(air)).bio, LONG);
  assert.equal(calls.some(u => u.includes('musicbrainz')), false);
});

test('sinon la fiche Deezer connue de MusicBrainz, page française d’abord', async () => {
  const { get, calls } = net({
    haswbstatement: inconnu,
    '/url?resource': { relations: [{ artist: { id: 'mb-air' } }] },
    '/artist/mb-air': wikidata('Q42'),
    wbgetentities: { entities: { Q42: { sitelinks: { frwiki: { title: 'Air (groupe)' }, enwiki: { title: 'Air (band)' } } } } },
    'fr.wikipedia.org': extract(LONG)
  });
  const bio = await createAboutFinder({ get, gap: 0 }).findBio(air);
  assert.equal(bio.bio, LONG);
  assert.equal(bio.bioSource, 'Wikipédia');
  assert.equal(bio.bioUrl, 'https://fr.wikipedia.org/wiki/Air_(groupe)');
  assert.equal(calls.some(u => /wikipedia.*search/.test(u)), false);   // jamais par titre
});

test('repli sur l’anglais quand la page française manque', async () => {
  const { get } = net({
    haswbstatement: inconnu,
    '/url?resource': { relations: [{ artist: { id: 'x' } }] },
    '/artist/x': wikidata('Q1'),
    wbgetentities: { entities: { Q1: { sitelinks: { enwiki: { title: 'Air (band)' } } } } },
    'en.wikipedia.org': extract('Air is a French music duo from Versailles, France, formed in 1995.')
  });
  const bio = await createAboutFinder({ get, gap: 0 }).findBio(air);
  assert.equal(bio.bioLang, 'en');
});

test('homonymes : seul celui qui partage un album est retenu', async () => {
  const { get } = net({
    '/artist?query': { artists: [{ id: 'autre', name: 'AIR' }, { id: 'bon', name: 'Air' }, { id: 'loin', name: 'Air Supply' }] },
    'release-group?artist=autre': { 'release-groups': [{ title: 'Air' }, { title: 'Free Jazz' }] },
    'release-group?artist=bon': { 'release-groups': [{ title: 'Moon Safari' }] }
  });
  const finder = createAboutFinder({ get, gap: 0 });
  assert.equal(await finder.findMbid(air), 'bon');
});

test('aucun album commun, ou deux candidats : pas de biographie', async () => {
  const deux = { artists: [{ id: 'a', name: 'Air' }, { id: 'b', name: 'Air' }] };
  const aucun = net({ haswbstatement: inconnu, '/artist?query': deux, 'release-group': { 'release-groups': [{ title: 'Free Jazz' }] } });
  assert.equal(await createAboutFinder({ get: aucun.get, gap: 0 }).findBio(air), null);
  const flou = net({ haswbstatement: inconnu, '/artist?query': deux, 'release-group': { 'release-groups': [{ title: 'Moon Safari' }] } });
  assert.equal(await createAboutFinder({ get: flou.get, gap: 0 }).findBio(air), null);
});

test('une panne remonte en erreur : elle ne passe pas pour « pas de biographie »', async () => {
  const mb = net({ haswbstatement: inconnu, '/url?resource': new Error('500') });
  await assert.rejects(createAboutFinder({ get: mb.get, gap: 0 }).findBio(air));
  const wd = net({ haswbstatement: { error: { code: 'ratelimited' } } });
  await assert.rejects(createAboutFinder({ get: wd.get, gap: 0 }).findBio(air));
});

test('un titre passe-partout ou le nom de l’artiste ne prouvent rien', () => {
  assert.equal(sharesRelease(['Live', 'Air', 'Greatest Hits'], ['Live', 'Air', 'Greatest Hits'], 'Air'), false);
  assert.equal(sharesRelease(['Discovery'], ['Discovery (Deluxe)'], 'Daft Punk'), true);
});

test('restes de prononciation retirés de l’introduction', () => {
  assert.equal(cleanIntro('Daft Punk ( [dæft pʌŋk]) est un groupe.'), 'Daft Punk est un groupe.');
  assert.equal(cleanIntro('Björk (née le 21 novembre 1965) chante.'), 'Björk (née le 21 novembre 1965) chante.');
});

test('MusicBrainz : une requête à la fois, espacées, même après une erreur', async () => {
  const at = [];
  const get = throttled(async u => { at.push(Date.now()); if (u === 'ko') throw new Error('ko'); return u; }, 40, 3);
  const all = await Promise.allSettled([get('a'), get('ko'), get('c'), get('trop')]);
  assert.deepEqual(all.map(r => r.status), ['fulfilled', 'rejected', 'fulfilled', 'rejected']);
  assert.ok(at[1] - at[0] >= 35 && at[2] - at[1] >= 35);
});

test('503 de MusicBrainz : on insiste, puis on abandonne', async () => {
  let n = 0;
  const busy = () => Promise.reject(Object.assign(new Error('503'), { response: { status: 503 } }));
  assert.equal(await throttled(() => (++n < 3 ? busy() : Promise.resolve('ok')), 1)('a'), 'ok');
  await assert.rejects(throttled(busy, 1)('a'));
});

test('429 : silence le temps demandé, sans nouvel appel', async () => {
  let n = 0;
  const get = throttled(() => { n++; return Promise.reject(Object.assign(new Error('429'), { response: { status: 429, headers: { 'retry-after': '40' } } })); }, 1);
  await assert.rejects(get('a'), e => e.retryAfter === 40);
  await assert.rejects(get('b'), e => e.retryAfter > 30);
  assert.equal(n, 1);
});

test('album conseillé : le plus aimé, un single seulement à défaut', () => {
  assert.equal(topRelease([{ id: 1, type: 'single', fans: 9 }, { id: 2, type: 'album', fans: 1 }, { id: 3, type: 'album', fans: 4 }]).id, 3);
  assert.equal(topRelease([{ id: 1, type: 'single', fans: 9 }]).id, 1);
  assert.equal(topRelease([]), null);
});
