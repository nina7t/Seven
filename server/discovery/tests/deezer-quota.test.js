const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const { deezerGet } = require('../providers/deezer');

const quota = { data: { error: { type: 'Exception', message: 'Quota limit exceeded', code: 4 } } };

// Attentes réelles raccourcies : seul le nombre d'essais compte ici.
function setup(t, answers) {
  const realSetTimeout = globalThis.setTimeout;
  mock.method(globalThis, 'setTimeout', fn => realSetTimeout(fn, 0));
  const get = mock.method(axios, 'get', async () => answers.length > 1 ? answers.shift() : answers[0]);
  t.after(() => mock.restoreAll());
  return get.mock;
}

test('quota Deezer dépassé : on redemande au lieu de perdre la réponse', async t => {
  const get = setup(t, [quota, quota, { data: { data: ['ok'] } }]);
  assert.deepEqual(await deezerGet('/artist/202/related'), { data: ['ok'] });
  assert.equal(get.callCount(), 3);
});

test('quota Deezer toujours dépassé : erreur après trois essais', async t => {
  const get = setup(t, [quota]);
  await assert.rejects(deezerGet('/artist/202/related'), /Quota/);
  assert.equal(get.callCount(), 3);
});

test('autre erreur Deezer : pas de nouvel essai', async t => {
  const get = setup(t, [{ data: { error: { message: 'no data', code: 800 } } }]);
  await assert.rejects(deezerGet('/artist/0'), /no data/);
  assert.equal(get.callCount(), 1);
});
