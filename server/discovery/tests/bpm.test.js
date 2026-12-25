const { test } = require('node:test');
const assert = require('node:assert/strict');
const BPM = require('../data/bpm.json');
const { bpmOf, near } = require('../bpm');

test('bpm : valeurs entières et plausibles', () => {
  const all = Object.values(BPM);
  assert.ok(all.length > 5000);
  assert.ok(all.every(b => Number.isInteger(b) && b >= 40 && b <= 210));
});

test('bpm : inconnu = null, jamais une valeur inventée', () => {
  const id = Object.keys(BPM)[0];
  assert.equal(bpmOf(id), BPM[id]);
  assert.equal(bpmOf(Number(id)), BPM[id]);
  for (const v of [undefined, null, '', 'toString', '0']) assert.equal(bpmOf(v), null);
});

test('near : bornes incluses, sans doublement, inconnu écarté', () => {
  assert.equal(near(120, 120, 125), true);
  assert.equal(near(60, 118, 122), false);
  assert.equal(near(null, 0, 300), false);
});
