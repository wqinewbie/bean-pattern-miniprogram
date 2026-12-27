const test = require('node:test');
const assert = require('node:assert/strict');
const { createCellRects } = require('../utils/canvas2d/cellRects');
const { drawBoard, drawPixel } = require('../utils/canvas2d/renderers/boardRenderer');

const identity = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
test('shared cell edges tile backing pixels at fractional DPR, pan and zoom', () => {
  for (const m of [identity, { ...identity, a: 5.774436090225564, d: 5.774436090225564, e: 98.1654135338, f: 485.052631579 }, { ...identity, a: 1.37, d: 2.21, e: -.7, f: 1.25 }, { ...identity, a: -2.3, d: -1.7, e: 45.2, f: 36.8 }]) {
    const rect = createCellRects({ getTransform: () => m }, 31 / 7, 4, 2);
    for (let r = 0; r < 5; r++) for (let c = 0; c < 7; c++) {
      const [x, y, w, h] = rect(c, r), right = rect(c + 1, r), below = rect(c, r + 1);
      assert.ok(Math.abs((x + w) - right[0]) < 1e-12);
      assert.ok(Math.abs((y + h) - below[1]) < 1e-12);
      for (const n of [x * m.a + m.e, (x + w) * m.a + m.e, y * m.d + m.f, (y + h) * m.d + m.f]) assert.ok(Math.abs(n - Math.round(n)) < 1e-10);
    }
  }
});

test('rotated, unavailable and throwing transform APIs retain existing geometry', () => {
  for (const ctx of [{}, { getTransform() { throw Error('unsupported'); } }, { getTransform: () => ({ ...identity, b: .5 }) }, { getTransform: () => ({ ...identity, a: 0 }) }]) {
    assert.deepEqual(createCellRects(ctx, 4.25, 1.5, 2.5)(2, 3), [10, 15.25, 4.25, 4.25]);
  }
});

test('single-cell repaint clears exactly its full-render footprint without changing grid', () => {
  const fills = [], clears = [];
  const ctx = { getTransform: () => ({ ...identity, a: 2.7, d: 2.7, e: .35, f: -.6 }), clearRect: (...r) => clears.push(r), fillRect: (...r) => fills.push(r) };
  const grid = Array.from({ length: 3 }, () => Array(7).fill('#FF0000')), frozen = JSON.stringify(grid);
  drawBoard(ctx, { width: 31, height: 93 / 7, gridSize: 7, gridRows: 3, gridData: grid, hasBackground: true, skipCodeLayer: true, skipGridLayer: true });
  const original = fills[10];fills.length = 0;clears.length = 0;
  drawPixel(ctx, { width: 31, gridSize: 7, row: 1, col: 3, color: '#00FF00', showGrid: false, hasBackground: true });
  assert.deepEqual(fills, [original]);assert.deepEqual(clears, [original]);assert.equal(JSON.stringify(grid), frozen);
});
