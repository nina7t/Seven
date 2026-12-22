// Biographie d'un artiste : l'artiste exact → Wikidata → Wikipédia.
//
// Jamais de recherche Wikipédia par titre : « Air », « Justice » ou « M » tomberaient sur
// un autre sujet. Trois façons d'identifier l'artiste, dans cet ordre :
//   1. Wikidata connaît son identifiant Deezer (propriété P2722) : aucun doute possible ;
//   2. MusicBrainz connaît l'adresse de sa fiche Deezer : même certitude ;
//   3. sinon, un seul artiste du même nom partage un titre d'album avec la discographie Deezer.
// Rien de sûr = pas de biographie.

const axios = require('axios');
const { titleKey } = require('./artist-albums');

const MB = 'https://musicbrainz.org/ws/2';
const USER_AGENT = 'MusicWebApp/1.0';   // générique : aucune donnée personnelle vers l'extérieur
const GAP_MS = 1100;                    // MusicBrainz demande une requête par seconde au plus
const MAX_WAITING = 12;
// Titres trop courants pour prouver que deux fiches parlent du même artiste.
const GENERIC = /^(live|best of|the best of|greatest hits|the collection|collection|remix(es)?|the remixes|singles|ep|unplugged|acoustic|demo|untitled|christmas|home|intro)$/;

async function httpGet(url) {
  const { data } = await axios.get(url, { timeout: 8000, headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
  return data;
}

// File d'attente par service, commune à tous les appels du serveur : une requête à la fois,
// espacées. 503 (MusicBrainz, souvent) : on insiste. 429 (Wikimedia) : on se tait le temps
// demandé, les appels suivants échouent tout de suite au lieu d'aggraver le blocage.
const pause = ms => new Promise(r => setTimeout(r, ms));
function throttled(get, gap = GAP_MS, maxWaiting = MAX_WAITING, tries = 5) {
  let tail = Promise.resolve(), waiting = 0, silentUntil = 0;
  const attempt = async url => {
    for (let i = 1; ; i++) {
      const wait = silentUntil - Date.now();
      if (wait > 0) throw Object.assign(new Error('limite de requêtes atteinte'), { retryAfter: Math.ceil(wait / 1000) });
      try { return await get(url); }
      catch (e) {
        const status = e?.response?.status;
        if (status === 429) {
          const seconds = Number(e.response.headers?.['retry-after']) || 30;
          silentUntil = Date.now() + seconds * 1000;
          throw Object.assign(new Error('limite de requêtes atteinte'), { retryAfter: seconds });
        }
        if (status !== 503 || i >= tries) throw e;
        await pause(gap * 1.5 * i);
      }
    }
  };
  return url => {
    if (waiting >= maxWaiting) return Promise.reject(new Error('file d’attente pleine'));
    waiting++;
    const run = tail.then(() => attempt(url));
    tail = run.catch(() => {}).then(() => pause(gap));
    return run.finally(() => { waiting--; });
  };
}

const sameName = (a, b) => titleKey(a) === titleKey(b);
const hasName = (artist, name) => sameName(artist.name, name) || (artist.aliases || []).some(x => sameName(x.name, name));

// Au moins un titre d'album distinctif en commun (le nom de l'artiste ne prouve rien).
function sharesRelease(mbTitles, deezerTitles, name) {
  const base = t => titleKey(String(t || '').replace(/\s*[([].*$/, '')) || titleKey(t);
  const ok = k => k && !GENERIC.test(k) && k !== titleKey(name);
  const mine = new Set((deezerTitles || []).map(base).filter(ok));
  return (mbTitles || []).map(base).some(k => ok(k) && mine.has(k));
}

function wikidataId(artist) {
  const rel = (artist?.relations || []).find(r => r.type === 'wikidata');
  return /\/(Q\d+)$/.exec(rel?.url?.resource || '')?.[1] || null;
}

// « Daft Punk ( [dæft pʌŋk]) est… » : la prononciation retirée par Wikipédia laisse des restes.
function cleanIntro(text) {
  return String(text || '')
    .replace(/\s*\(\s*(?:\[[^\]]*\]|\/[^/)]*\/)?[\s,;:]*(?:Écouter|écouter|listen)?[\s,;:]*\)/g, '')
    .replace(/\(\s*[,;:]\s*/g, '(')
    .replace(/[ \t\u00a0]+([,.])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

function createAboutFinder({ get = httpGet, gap = GAP_MS } = {}) {
  const mb = throttled(get, gap);
  // Les API Wikimedia signalent parfois la limite dans une réponse 200.
  const wiki = throttled(async url => {
    const data = await get(url);
    if (data?.error) throw Object.assign(new Error(`Wikimedia : ${data.error.code}`), { response: { status: data.error.code === 'ratelimited' ? 429 : 500 } });
    return data;
  }, gap, 30);

  // MusicBrainz répond 404 quand il ne connaît pas l'adresse : ce n'est pas une panne.
  const orNull = p => p.catch(e => { if (e?.response?.status === 404) return null; throw e; });

  async function findMbid({ id, name, albumTitles }) {
    const url = await orNull(mb(`${MB}/url?resource=${encodeURIComponent(`https://www.deezer.com/artist/${id}`)}&inc=artist-rels&fmt=json`));
    const linked = [...new Set((url?.relations || []).map(r => r.artist?.id).filter(Boolean))];
    if (linked.length === 1) return linked[0];

    const titles = await albumTitles();
    if (!titles.length) return null;
    const found = await mb(`${MB}/artist?query=${encodeURIComponent(`artist:"${name.replace(/["\\]/g, ' ')}"`)}&limit=10&fmt=json`);
    const homonyms = (found?.artists || []).filter(a => hasName(a, name)).slice(0, 4);
    const sure = [];
    for (const a of homonyms) {
      const rg = await mb(`${MB}/release-group?artist=${a.id}&limit=100&fmt=json`);
      if (sharesRelease((rg?.['release-groups'] || []).map(r => r.title), titles, name)) sure.push(a.id);
    }
    return sure.length === 1 ? sure[0] : null;
  }

  async function findQid(artist) {
    const hit = await wiki(`https://www.wikidata.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(`haswbstatement:P2722=${artist.id}`)}&srlimit=2&format=json`);
    if (!hit?.query) throw new Error('Wikidata : réponse illisible');
    if (hit.query.search?.length === 1) return hit.query.search[0].title;
    const mbid = await findMbid(artist);
    return mbid ? wikidataId(await orNull(mb(`${MB}/artist/${mbid}?inc=url-rels&fmt=json`))) : null;
  }

  // → { bio, bioLang, bioSource, bioUrl, bioLicense } ou null
  async function findBio(artist) {
    const qid = await findQid(artist);
    if (!qid) return null;
    const wd = await wiki(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${qid}&props=sitelinks&sitefilter=frwiki%7Cenwiki&format=json`);
    if (!wd?.entities) throw new Error('Wikidata : réponse illisible');
    const links = wd.entities[qid]?.sitelinks || {};
    for (const lang of ['fr', 'en']) {
      const title = links[`${lang}wiki`]?.title;
      if (!title) continue;
      const page = await wiki(`https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&redirects=1&titles=${encodeURIComponent(title)}&format=json`);
      const bio = cleanIntro(Object.values(page?.query?.pages || {})[0]?.extract);
      if (bio.length < 40) continue;
      return {
        bio, bioLang: lang, bioSource: 'Wikipédia', bioLicense: 'CC BY-SA 4.0',
        bioUrl: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`
      };
    }
    return null;
  }

  return { findBio, findMbid };
}

module.exports = { createAboutFinder, throttled, sharesRelease, wikidataId, cleanIntro };
