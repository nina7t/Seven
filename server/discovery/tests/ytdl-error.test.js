const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { summarizeYtdlError, createRefusalMemory } = require('../../ytdl-error');

const fail = (stderr, extra = {}) => Object.assign(new Error(stderr), { stderr, exitCode: 1, signalCode: null, ...extra });
const FINAL = 'ERROR: [youtube] abc: Failed to extract any player response; please report this issue';

describe('échec de yt-dlp', () => {
  test('la raison vient des avertissements, sans se mêler au message', () => {
    const r = summarizeYtdlError(fail([
      'WARNING: [youtube] Unable to download webpage: HTTP Error 429: Too Many Requests (caused by <HTTPError 429>)',
      'WARNING: [youtube] abc: some formats are not available',
      FINAL
    ].join('\n')), 20000);
    assert.equal(r.message, FINAL);
    assert.equal(r.cause, 'HTTP Error 429: Too Many Requests');
    assert.equal(r.warnings.length, 2);
  });

  test('délai dépassé : dit combien de temps, et garde la raison déjà connue', () => {
    const r = summarizeYtdlError(fail('WARNING: [youtube] Read timed out.', { exitCode: null, signalCode: 'SIGTERM' }), 20000);
    assert.equal(r.message, 'Extraction interrompue après 20 s');
    assert.equal(r.cause, 'timed out');
  });

  test('raison non reconnue : l’avertissement tel quel', () => {
    assert.equal(summarizeYtdlError(fail(`WARNING: [youtube] Drôle de panne\n${FINAL}`), 20000).cause, '[youtube] Drôle de panne');
  });

  test('sans sortie de yt-dlp, garde le message d’origine', () => {
    assert.deepEqual(summarizeYtdlError(new Error('spawn ENOENT'), 20000), { message: 'spawn ENOENT', cause: null, warnings: [] });
  });
});

describe('mémoire d’un refus de YouTube', () => {
  test('répond tout de suite pendant le délai, puis laisse réessayer', () => {
    let time = 0;
    const memory = createRefusalMemory(1000, () => time);
    assert.equal(memory.current(), null);
    memory.note('HTTP Error 429: Too Many Requests');
    time = 999;
    assert.equal(memory.current(), 'HTTP Error 429: Too Many Requests');
    time = 1000;
    assert.equal(memory.current(), null);
  });

  test('un échec propre à une vidéo ou au réseau ne bloque pas les autres', () => {
    const memory = createRefusalMemory(1000, () => 0);
    ['timed out', 'Sign in to confirm your age', 'HTTP Error 404: Not Found', null].forEach(c => memory.note(c));
    assert.equal(memory.current(), null);
    memory.note("Sign in to confirm you're not a bot");
    assert.notEqual(memory.current(), null);
  });
});
