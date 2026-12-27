const test = require('node:test');
const assert = require('node:assert/strict');
const { prepareKit, rowsFor, copyText } = require('../components/bead-kit/model');
const { indexSavedMaterials } = require('../utils/material-color');
const a = {id: 'A10', hex: '#000000', name: '合成旧色名'};
const b = {id: 'A2', hex: '#ffeecc'};
const c = {id: 'A2', hex: '#eeeeee'};
const fixture = [[a, a, a, b, c], [b, a, a, a, { isExternal: true }]];

test('supply list keeps canvas indices and duplicate historical codes intact', () => {
  const { gridData, colorPalette } = indexSavedMaterials(fixture);
  const before = JSON.stringify({ gridData, colorPalette });
  const kit = prepareKit(colorPalette, 9, 'mard');
  const ready = new Set([0, 2]);
  assert.deepEqual(rowsFor(kit, 'count', false, ready).map(x => x.count), [6, 2, 1]);
  assert.deepEqual(rowsFor(kit, 'code', true, ready).map(x => [x.note, x.checked]),
    [['#FFEECC', false], ['#EEEEEE', true]]);
  assert.equal(copyText(kit), 'MARD · 3 色 / 9 颗\nA2 #FFEECC × 2\nA2 #EEEEEE × 1\nA10 × 6');
  assert.equal(JSON.stringify({ gridData, colorPalette }), before);
  assert.equal(prepareKit(colorPalette, 10, 'mard'), null);
  assert.equal(prepareKit([{ id: 'H', count: 1 }], 1), null);
});

test('clipboard refusal and a late reply cannot claim success on a replacement pattern', () => {
  const requests = [];
  let definition;
  global.Component = c => { definition = c; };
  global.wx = { setClipboardData: req => requests.push(req) };
  require('../components/bead-kit/index');
  const instance = {
    ...definition.methods,
    data: { ...definition.data, total: 9, colors: indexSavedMaterials(fixture).colorPalette, brand: 'MARD' },
    setData(patch) { Object.assign(this.data, patch); }
  };
  try {
    definition.lifetimes.attached.call(instance);
    instance.toggleOpen();
    instance.changeView({ currentTarget: { dataset: { action: 'small' } } });
    instance.copyAll();
    instance.copyAll();
    assert.equal(requests.length, 1);
    assert.match(requests[0].data, /A10 × 6/);
    requests[0].fail();
    assert.match(instance.data.copyState, /未能复制/);
    instance.copyAll();
    instance.data.colors = [{ ...b, count: 6 }];
    instance.data.total = 6;
    definition.observers['colors, total, brand'].call(instance);
    requests[1].success();
    assert.equal(instance.data.copyState, '');
    assert.equal(instance.data.rows.length, 1);
    instance.copyAll();
    requests[2].success();
    assert.match(instance.data.copyState, /已复制全部/);
  } finally {
    definition.lifetimes.detached.call(instance);
    delete global.Component;
    delete global.wx;
  }
});
