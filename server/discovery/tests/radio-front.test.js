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
    showToast: (...args) => toasts.push(args),
    playTrack: i => played.push(i), haltPlayback: text => halted.push(text),
    computeAutoNextIndex: () => S.currentIndex + 1 < S.queue.length ? S.currentIndex + 1 : -1,
    fetchWithRetry: async (url, options) => { calls.push({ url, body: options?.body ? JSON.parse(options.body) : null }); return result([]); },
    fetchDeezerRadio: async () => { fallbacks.push('artist'); throw new Error('Unexpected artist fallback'); },
    fetchSmartTracks: async () => { throw new Error('Unexpected smart fallback'); },
    searchYouTubeOne: async () => { fallbacks.push('youtube'); throw new Error('Unexpected YouTube fallback'); },
    renderRadioView() {}, applyView() {}, navigateTo() {},
    preloadNextForCrossfade: async () => {},
  });
  vm.runInContext([
    section('function mapRadioTrack(', 'function getRadioPersonalization('),
    section('let _radioStartRequestId = 0;', 'function radioSeedTitleForArtist('),
    section('let _radioFetching = null;', '// ── Rendu des sections home'),
    section('async function loadRecommendedTracks(videoId)', '// Preload the next track'),
    section('async function loadRecommendedTracksForCrossfade(videoId)', 'function toggleShuffle(')
  ].join('\n'), context);
  return { context, S, calls, toasts, played, halted, fallbacks };
}

test('failed title station keeps the current queue without silently broadening to artist radio', async () => {
  const { context, S, toasts, fallbacks } = setup();
  const original = S.queue;
  context.fetchWithRetry = async () => result([], 503);
  await context.startRadio('Original artist', 'Original title');
  assert.equal(S.queue, original);
  assert.ok(toasts.at(-1)[0].includes('indisponible'));
  assert.deepEqual(fallbacks, []);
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
  assert.equal(S.queue[0].title, 'New choice');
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
