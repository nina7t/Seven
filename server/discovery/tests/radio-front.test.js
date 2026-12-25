const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../../../index.html'), 'utf8');
function section(start, end) {
  const from = html.indexOf(start);
  assert.ok(from >= 0, start);
  const to = html.indexOf(end, from + start.length);
  assert.ok(to > from, end);
  return html.slice(from, to);
}
function track(n) {
  return { id: `video-${n}`, title: `Title ${n}`, channel: 'Current artist', normalizedKey: `artist|${n}` };
}
function result(tracks = [], status = 200) {
  return { ok: status === 200, status, json: async () => ({ radioId: 'new-session', tracks }) };
}
function setup(tracks = [track(0)]) {
  const S = {
    queue: tracks, currentIndex: tracks.length - 1, currentTrack: tracks.at(-1),
    radioMode: true, radioId: 'old-session', radioSeed: { artist: 'Original artist', title: 'Original title' }
  };
  S._radioQueueRef = tracks;
  const calls = [], toasts = [], played = [], halted = [], fallbacks = [];
  const context = vm.createContext({
    S, _playRequestId: 0, PROXY_URL: '/api', NATIVE_UPCOMING_COUNT: 5,
    console: { log() {}, warn() {}, error() {} },
    document: { querySelector: () => null },
    lsParse: () => [], getRadioPersonalization: () => ({}),
    moodTaste: () => [{ name: 'Nina Simone', weight: 3 }], markDecadeSeen() {},
    showToast: (...args) => toasts.push(args),
    playTrack: i => played.push(i), haltPlayback: text => halted.push(text),
    computeAutoNextIndex: () => S.currentIndex + 1 < S.queue.length ? S.currentIndex + 1 : -1,
    fetchWithRetry: async (url, options) => { calls.push({ url, body: options?.body ? JSON.parse(options.body) : null }); return result([]); },
    fetchDeezerRadio: async () => { fallbacks.push('artist'); throw new Error('Unexpected artist fallback'); },
    fetchSmartTracks: async () => { throw new Error('Unexpected smart fallback'); },
    searchYouTubeOne: async () => { fallbacks.push('youtube'); throw new Error('Unexpected YouTube fallback'); },
    renderRadioView() {}, applyView() {}, navigateTo() {},
    preloadNextForCrossfade: async () => {},
    nativeQueueChanged: () => calls.push({ url: 'native' }),
    syncPlayingMarkers() {},
    getPlayerDuration: () => 200, getPlayerTime: () => 0,
    navigator: { onLine: true }, _dl: { ids: new Set(), native: true }, _resolveCache: {},
    isDownloaded: () => false,
  });
  vm.runInContext([
    section('function radioPreparing(', 'function radioDuration('),
    section('function radioQueueTrack(', 'function mapRadioTrack('),
    section('function mapRadioTrack(', 'function getRadioPersonalization('),
    section('let _radioStartRequestId = 0;', 'function radioSeedTitleForArtist('),
    section('const DECADE_RADIOS = [', '// Goal-Gradient'),
    section('let _radioFetching = null;', '// ── Rendu des sections home'),
    section('async function loadRecommendedTracks(videoId)', '// Preload the next track'),
    section('function trackSkipped(', 'function markTrackDead('),
    section('function dlOffline(', 'let _dlWasOffline'),
    section('async function loadRecommendedTracksForCrossfade(videoId)', 'function toggleShuffle(')
  ].join('\n'), context);
  return { context, S, calls, toasts, played, halted, fallbacks };
}

test('le titre de départ se lance avant la réponse du serveur, la suite s’ajoute derrière', async () => {
  const { context, S, played } = setup();
  let resolve;
  context.fetchWithRetry = () => new Promise(r => { resolve = r; });
  const starting = context.startRadio('Sade', 'Smooth Operator');
  assert.deepEqual(played, [0]);
  assert.equal(S.queue.length, 1);
  assert.equal(S.queue[0].title, 'Smooth Operator');
  assert.equal(context.radioPreparing(), true);
  const queue = S.queue;
  resolve(result([{ title: 'Next', artist: 'Nearby', normalizedKey: 'nearby|next' }]));
  await starting;
  assert.equal(S.queue, queue);
  assert.equal(S.queue.length, 2);
  assert.equal(S.radioId, 'new-session');
  assert.equal(context.radioPreparing(), false);
  assert.deepEqual(played, [0]);
});

test('titre de départ déjà écouté : sa vidéo et sa pochette sont reprises', async () => {
  const { context, S } = setup();
  context.lsParse = key => key === 'sevenz_history' ? [{ id: 'yt-sade', title: 'Smooth Operator', channel: 'Sade', thumb: 'cover.jpg' }] : [];
  context.fetchWithRetry = async () => result([{ title: 'Next', artist: 'Nearby', normalizedKey: 'nearby|next' }]);
  await context.startRadio('Sade', 'Smooth Operator');
  assert.equal(S.queue[0].id, 'yt-sade');
  assert.equal(S.queue[0].thumb, 'cover.jpg');
});

test('autre lecture lancée pendant la préparation : la radio ne la touche pas', async () => {
  const { context, S, played } = setup();
  let resolve;
  context.fetchWithRetry = () => new Promise(r => { resolve = r; });
  const starting = context.startRadio('Sade', 'Smooth Operator');
  const other = S.queue = [track(5)];
  S.radioMode = false;
  resolve(result([{ title: 'Next', artist: 'Nearby', normalizedKey: 'nearby|next' }]));
  await starting;
  assert.equal(S.queue, other);
  assert.equal(other.length, 1);
  assert.deepEqual(played, [0]);
});

test('artiste non diffusé : on attend, puis la radio part sur le premier titre de la suite', async () => {
  const { context, S, played } = setup();
  context.spTrackOff = t => t.channel === 'Sade';
  context.fetchWithRetry = async () => result([{ title: 'Next', artist: 'Nearby', normalizedKey: 'nearby|next' }]);
  await context.startRadio('Sade', 'Smooth Operator');
  assert.deepEqual(played, [1]);
});

test('radio d’un titre en panne : le titre joue, message, aucun élargissement, et la suite est redemandée', async () => {
  const { context, S, toasts, played, fallbacks } = setup();
  context.fetchWithRetry = async () => result([], 503);
  await context.startRadio('Original artist', 'Original title');
  assert.deepEqual(played, [0]);
  assert.equal(S.queue.length, 1);
  assert.equal(toasts.at(-1)[1], 'error');
  assert.deepEqual(fallbacks, []);
  context.fetchWithRetry = async () => result([{ title: 'Next', artist: 'Nearby', normalizedKey: 'nearby|next' }]);
  await context.loadRecommendedTracks('v');
  assert.deepEqual(played, [0, 1]);
});

test('radio d’artiste : moteur vide ou en panne, on passe à la radio Deezer du même artiste', async () => {
  for (const status of [200, 503]) {
    const { context, S, played } = setup();
    context.fetchWithRetry = async () => result([], status);
    context.fetchDeezerRadio = async artist => {
      assert.equal(artist, 'Sade');
      return [track(1), track(2)];
    };
    await context.startRadio('Sade', 'Smooth Operator', { kind: 'artist' });
    assert.deepEqual([...S.queue].map(t => t.title), ['Smooth Operator', 'Title 1', 'Title 2']);
    assert.equal(S.radioSeed.artist, 'Sade');
    assert.deepEqual(played, [0]);
  }
});

test('expired session restarts from the initial title and excludes queued tracks', async () => {
  const { context, S, calls } = setup();
  context.fetchWithRetry = async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    return url.endsWith('/next') ? result([], 404) : result([{ title: 'Fresh', artist: 'Nearby', normalizedKey: 'nearby|fresh' }]);
  };
  await context.maybeExtendRadio();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.artist, 'Original artist');
  assert.equal(calls[1].body.title, 'Original title');
  assert.deepEqual(calls[1].body.playedKeys, ['artist|0']);
  assert.equal(S.radioId, 'new-session');
  assert.equal(S.queue.at(-1).title, 'Fresh');
});

test('empty or unavailable title batches never use artist or YouTube fallbacks', async () => {
  for (const status of [200, 503]) {
    const { context, S, fallbacks } = setup();
    context.fetchWithRetry = async () => result([], status);
    await context.maybeExtendRadio();
    assert.equal(S.queue.length, 1);
    assert.deepEqual(fallbacks, []);
  }
});

test('artist station remains anchored to its original artist', async () => {
  const { context, S } = setup();
  S.radioSeed = { artist: 'Original artist' };
  S.radioId = null;
  context.fetchDeezerRadio = async artist => {
    assert.equal(artist, 'Original artist');
    return [track(1)];
  };
  await context.maybeExtendRadio();
  assert.equal(S.queue.length, 2);
});

test('an old response cannot append into a newly selected station', async () => {
  const { context, S } = setup();
  let resolve;
  context.fetchWithRetry = () => new Promise(r => { resolve = r; });
  const pending = context.maybeExtendRadio();
  const newerQueue = [track(10)];
  S.queue = S._radioQueueRef = newerQueue;
  S.radioSeed = { artist: 'Other', title: 'Other song' };
  resolve(result([{ title: 'Stale', artist: 'Old', normalizedKey: 'old|stale' }]));
  await pending;
  assert.equal(S.queue, newerQueue);
  assert.equal(S.queue.length, 1);
});

test('compacting radio history preserves the current track and prepared next indices', async () => {
  const { context, S } = setup(Array.from({ length: 150 }, (_, i) => track(i)));
  S.currentIndex = 147;
  S.currentTrack = S.queue[147];
  S._autoNextIndex = 148;
  S._crossfadePendingIndex = 148;
  context.fetchWithRetry = async () => result(Array.from({ length: 20 }, (_, i) => ({
    title: `Fresh ${i}`, artist: 'Nearby', normalizedKey: `fresh|${i}`
  })));
  await context.maybeExtendRadio();
  assert.equal(S.queue.length, 150);
  assert.equal(S.currentIndex, 127);
  assert.equal(S.queue[S.currentIndex], S.currentTrack);
  assert.equal(S._autoNextIndex, 128);
  assert.equal(S._crossfadePendingIndex, 128);
});

test('end-of-queue playback waits for the active radio batch instead of broadening', async () => {
  const { context, S, played } = setup();
  let resolve;
  let requests = 0;
  context.fetchWithRetry = () => { requests++; return new Promise(r => { resolve = r; }); };
  const extending = context.maybeExtendRadio();
  const advancing = context.loadRecommendedTracks('current-video');
  resolve(result([{ title: 'Fresh', artist: 'Nearby', normalizedKey: 'nearby|fresh' }]));
  await Promise.all([extending, advancing]);
  assert.equal(requests, 1);
  assert.deepEqual(played, [1]);
  assert.equal(S.queue.length, 2);
});

test('crossfade exhaustion never requests generic YouTube recommendations', async () => {
  const { context, halted, calls } = setup();
  await context.loadRecommendedTracksForCrossfade('current-video');
  assert.equal(halted.length, 0);
  assert.deepEqual(calls.map(call => call.url), ['/api/radio/next']);
});


test('the latest station click wins even when an earlier start resolves last', async () => {
  const { context, S } = setup();
  let resolveFirst;
  context.fetchWithRetry = async (_url, options) => {
    const { artist } = JSON.parse(options.body);
    if (artist === 'First artist') return new Promise(resolve => { resolveFirst = resolve; });
    return result([{ title: 'New choice', artist: 'Second artist', normalizedKey: 'second|new' }]);
  };
  const first = context.startRadio('First artist', 'First title');
  await context.startRadio('Second artist', 'Second title');
  resolveFirst(result([{ title: 'Old choice', artist: 'First artist', normalizedKey: 'first|old' }]));
  await first;
  assert.equal(S.radioSeed.artist, 'Second artist');
  assert.deepEqual([...S.queue].map(t => t.title), ['Second title', 'New choice']);
});

test('a late session restart cannot overwrite the new station after response parsing', async () => {
  const { context, S } = setup();
  let parse;
  context.fetchWithRetry = async url => url.endsWith('/next') ? result([], 404) : {
    ok: true, status: 200, json: () => new Promise(resolve => { parse = resolve; })
  };
  const pending = context.maybeExtendRadio();
  while (!parse) await new Promise(resolve => setImmediate(resolve));
  const newerQueue = [track(10)];
  S.queue = S._radioQueueRef = newerQueue;
  S.radioSeed = { artist: 'Other', title: 'Other title' };
  S.radioId = 'other-session';
  parse({ radioId: 'obsolete-session', tracks: [{ title: 'Old', artist: 'Old' }] });
  await pending;
  assert.equal(S.radioId, 'other-session');
  assert.equal(S.queue, newerQueue);
});

// ── Graine en tête et retours d'écoute (18/12/2026) ─────────────────────
function seeded(tracks = []) {
  return {
    ok: true, status: 200,
    json: async () => ({ radioId: 'seeded', seed: { title: 'Seed (Deezer)', artist: 'Seed Artist', image: 'cover.jpg', normalizedKey: 'seedartist|seed' }, tracks })
  };
}

test('la graine ouvre la radio, avant les titres du serveur', async () => {
  const { context, S, played } = setup();
  S.isPlaying = false;
  context.fetchWithRetry = async () => seeded([{ title: 'Next', artist: 'Nearby', normalizedKey: 'nearby|next' }]);
  await context.startRadio('Seed Artist', 'Seed');
  assert.equal(S.queue[0].title, 'Seed');
  assert.equal(S.queue[0].channel, 'Seed Artist');
  assert.equal(S.queue[1].title, 'Next');
  assert.equal(S.radioSeed.kind, 'track');
  assert.deepEqual(played, [0]);
});

test('lancée depuis le titre en cours, la radio le garde sans le reprendre à zéro', async () => {
  const { context, S, played, calls } = setup();
  const current = { id: 'yt', title: 'Seed', channel: 'Seed Artist' };
  S.currentTrack = current;
  S.isPlaying = true;
  context.fetchWithRetry = async () => seeded([{ title: 'Next', artist: 'Nearby', normalizedKey: 'nearby|next' }]);
  await context.startRadio('Seed Artist', 'Seed');
  assert.equal(S.queue[0], current);
  assert.equal(S.currentIndex, 0);
  assert.deepEqual(played, []);
  assert.ok(calls.some(c => c.url === 'native'));
});

test('radio d’artiste : kind artist', async () => {
  const { context, S } = setup();
  context.fetchWithRetry = async () => seeded([{ title: 'Next', artist: 'Nearby', normalizedKey: 'nearby|next' }]);
  await context.startRadio('Seed Artist', 'Seed', { kind: 'artist' });
  assert.equal(S.radioSeed.kind, 'artist');
});

test('un signal part une seule fois par titre et par type, avec artiste et titre', async () => {
  const { context, S, calls } = setup();
  const t = S.queue[0];
  context.sendRadioSignal(t, 'skip');
  context.sendRadioSignal(t, 'skip');
  await new Promise(r => setImmediate(r));
  const sent = calls.filter(c => c.url.endsWith('/radio/feedback'));
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body.feedback[0], { trackKey: 'artist|0', type: 'skip', artist: 'Current artist', title: 'Title 0', tags: [] });
});

test('un signal perdu repart avec la demande de suite', async () => {
  const { context, S, calls } = setup();
  context.fetchWithRetry = async (url, options) => {
    calls.push({ url, body: options?.body ? JSON.parse(options.body) : null });
    if (url.endsWith('/radio/feedback')) throw new Error('offline');
    return result([{ title: 'Fresh', artist: 'Nearby', normalizedKey: 'nearby|fresh' }]);
  };
  context.sendRadioSignal(S.queue[0], 'like');
  await new Promise(r => setImmediate(r));
  assert.equal(S._radioPendingFeedback.length, 1);
  await context.maybeExtendRadio();
  const next = calls.find(c => c.url.endsWith('/radio/next'));
  assert.equal(next.body.feedback[0].type, 'like');
  assert.equal(S._radioPendingFeedback.length, 0);
});

test('aucun signal hors d’une radio active', async () => {
  const { context, S, calls } = setup();
  S.radioMode = false;
  context.sendRadioSignal(S.queue[0], 'like');
  await new Promise(r => setImmediate(r));
  assert.equal(calls.filter(c => c.url.endsWith('/radio/feedback')).length, 0);
});

test('radio de genre : 50 titres au départ, avec les goûts, puis des lots de 20 avec la file dans l’ordre', async () => {
  const { context, S, calls, played } = setup();
  context.fetchWithRetry = async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    return result([{ title: `Neuf ${calls.length}`, artist: 'X', normalizedKey: `x|${calls.length}` }]);
  };
  await context.startStation({ genre: 'jazz' });
  assert.equal(calls[0].url, '/api/genres/next');
  assert.equal(calls[0].body.genre, 'jazz');
  assert.equal(calls[0].body.limit, 50);
  assert.equal(calls[0].body.artists[0].name, 'Nina Simone');
  assert.equal(S.radioSeed.artist, 'Jazz');
  assert.deepEqual(played, [0]);

  await context.maybeExtendRadio();
  assert.equal(calls[1].body.limit, 20);
  assert.deepEqual(calls[1].body.excludeKeys, ['x|1']);
  assert.equal(S.queue.length, 2);
});

test('station épuisée : les anciens titres renvoyés par le serveur prolongent la radio', async () => {
  for (const ref of [{ genre: 'jazz' }, { decade: '1980' }]) {
    const { context, S } = setup();
    const again = { title: 'Déjà joué', artist: 'X', normalizedKey: 'x|deja' };
    context.fetchWithRetry = async () => result([again]);
    await context.startStation(ref);
    await context.maybeExtendRadio();
    assert.equal(S.queue.length, 2, JSON.stringify(ref));
  }
});

test('station indisponible : la file en cours ne bouge pas', async () => {
  const { context, S, toasts } = setup();
  const original = S.queue;
  context.fetchWithRetry = async () => result([], 502);
  await context.startStation({ genre: 'jazz' });
  assert.equal(S.queue, original);
  assert.equal(toasts.at(-1)[1], 'error');
});
