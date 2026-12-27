const test = require('node:test');
const assert = require('node:assert/strict');
const kits = require('../utils/material-kits');

const old = { code: 'R11', name: '粉白', hex: '#FFEBFA' };
const fixed = { ...old, hex: '#FFEBFB' };
const other = { code: 'Q4', name: '粉白', hex: old.hex };
const kit = (id, rows) => ({ kit: { id, colorCount: rows.length }, rows });

test('only selectable complete kits are offered and AI edits stay on the fixed palette', () => {
  const rows = [{ id: '77', colorCount: 2, colorTotal: 1 }, { id: '78', colorCount: 2, colorTotal: '2' }];
  assert.deepEqual(kits.options('MARD', rows, false).map(k => k.id), ['78', kits.STANDARD]);
  assert.deepEqual(kits.options('MARD', rows, true).map(k => k.id), [kits.STANDARD]);
  assert.deepEqual(kits.options('DODO', rows, false).map(k => k.id), ['78']);
  assert.ok(kits.verified(rows[1], [old, other]));
  assert.equal(kits.verified(rows[1], [old, fixed]), false);
  assert.equal(kits.verified(rows[1], [old, { ...other, b: 2 }]), false);
});

test('a known material requires its exact RGB even when a previous kit id or another number matches', () => {
  const live = kit('78', [old, other]);
  const standard = kit(kits.STANDARD, [fixed, other]);
  assert.equal(kits.match([live, standard], [fixed], '78').kit.id, kits.STANDARD);
  assert.equal(kits.match([live, standard], [old], kits.STANDARD).kit.id, '78');
  assert.equal(kits.match([live, standard], [fixed, old]), null);
  assert.equal(kits.match([live, standard], [{ ...old, code: '粉白' }]), null);
  assert.equal(kits.canSwitch(live.kit, standard.kit, standard.rows, [old]), false);
  assert.equal(kits.canSwitch(standard.kit, live.kit, live.rows, [other]), true);
});

test('a drawing spanning several physical kits may still switch within its own brand', () => {
  const a = kit('32', [old]), b = kit('33', [other]), c = kit('34', [other, old]);
  assert.equal(kits.match([a, b, null], [old, other], '33').kit.id, '33');
  assert.equal(kits.match([c, a], [old]).kit.id, '32');
  assert.equal(kits.canSwitch(a.kit, b.kit, b.rows, [old]), true);
});
