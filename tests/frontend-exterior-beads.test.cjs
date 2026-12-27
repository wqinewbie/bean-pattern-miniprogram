'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./protocol-harness.cjs');

function editor(lines) {
  const f = fixture(), p = f.page;
  const hex = { '.': '#FFFFFF', 'o': '#FEFFFF', '+': '#FBFDFE', '#': '#123456', '_': null };
  const grid = lines.map(line => Array.from(line, cell => hex[cell]));
  p._pixelStore = f.PixelStore.fromGridData(grid);
  Object.assign(p.data, { gridSize: grid[0].length, gridRows: grid.length });
  p._scheduleLocalRecoveryDraft = () => { f.backup = p._recoveryContentSignature(); };
  return f;
}

test('remove only the four-connected outside, including the two edge whites, in one reversible edit', () => {
  const f = editor(['...o...', '..###..', '.##.#..', '..##...', 'o......']);
  const p = f.page, store = p._pixelStore;
  // The centre is adjacent to an outside cell only diagonally.
  store.labelOverrides = { 0: { id: 'A', hex: '#FFFFFF', name: 'edge' }, 17: { id: 'B', hex: '#FFFFFF', name: 'inside' } };
  const before = p._recoveryContentSignature();
  p.onRemoveRim();
  p.onRemoveRim();
  assert.equal(f.state.modals.length, 1);
  f.modal(false);
  assert.equal(p._recoveryContentSignature(), before);
  p.onRemoveRim();
  f.modal();
  assert.equal(store.getPixelHex(2, 3), '#FFFFFF');
  assert.equal(store.getPixelHex(3, 4), '');
  assert.equal(store.getColorUsageMap().get('#123456'), 8);
  assert.equal(store.getColorUsageMap().get('#FFFFFF'), 1);
  assert.equal(store.getColorUsageMap().has('#FEFFFF'), false);
  assert.equal(store.labelOverrides[0], undefined);
  assert.equal(store.labelOverrides[17].name, 'inside');
  assert.equal(f.backup, p._recoveryContentSignature());
  const after = f.backup;
  p.onUndo();
  assert.equal(p._recoveryContentSignature(), before);
  p.onRedo();
  assert.equal(p._recoveryContentSignature(), after);
});

test('never infer a background across missing, unrelated or all-solid edges, nor add an interior shade', () => {
  for (const rows of [
    ['...', '...', '...'], ['.o.', 'o.o', '...'], ['.#.', '.#.', '...'],
    ['._.', '.#.', '...'], ['.+.', '.#.', '...'], ['..', '.#']
  ]) assert.equal(editor(rows).page._pixelStore.rimColors(), null);
  const f = editor(['.....', '.oo#.', '.....']);
  f.page.onRemoveRim();
  f.modal();
  assert.equal(f.page._pixelStore.getColorUsageMap().get('#FEFFFF'), 2);
});

test('a late confirmation cannot apply to new strokes, another document or a hidden page', () => {
  for (const change of [
    p => p._pixelStore.setPixelHex(0, 0, '#123456'),
    p => { p._drawDocumentGeneration = 9; },
    p => { p._patternVisible = false; },
    p => { p.data.activeLayer = 'background'; }
  ]) {
    const f = editor(['...', '.#.', '...']);
    f.page.onRemoveRim();
    change(f.page);
    const active = f.page._recoveryContentSignature();
    f.modal();
    assert.equal(f.page._recoveryContentSignature(), active);
    assert.equal(f.backup, undefined);
  }
});

function pickSmallest() {
  const f = editor(['.##', '#o#']);
  const p = f.page;
  p.data.usedColors = Array.from(p._pixelStore.getColorUsageMap(), ([hex, count]) => ({ hex, count, code: p._getColorCode(hex) }));
  p.data.currentColor = '#FFFFFF';
  p.onChooseReplacement();
  assert.deepEqual(Array.from(p.data.replaceOptions, r => r.count), [1, 4]);
  p.onReplaceColor({ currentTarget: { dataset: { color: '#FEFFFF' } } });
  assert.equal(p.data.showReplaceModal, true);
  assert.equal(p.data.replaceCount, 1);
  return f;
}

test('tap replacement and drag share an explicit reversible confirmation tied to the exact grid', () => {
  const f = pickSmallest(), p = f.page;
  const original = p._recoveryContentSignature();
  p.onConfirmReplaceColor();
  p.onConfirmReplaceColor();
  assert.equal(p._pixelStore.getPixelHex(1, 1), '#FFFFFF');
  assert.equal(p._pixelStore.getColorUsageMap().get('#123456'), 4);
  assert.equal(p._recoveryContentSignature(), f.backup);
  p.onUndo();
  assert.equal(p._recoveryContentSignature(), original);
  for (const change of [
    x => x.page._pixelStore.setPixelHex(0, 0, '#123456'),
    x => x.values.set('sessionId', 'SYNTHETIC_NEXT_OWNER'),
    x => { x.page._flowBoardSaveBusy = true; },
    x => x.page.onCancelReplaceColor()
  ]) {
    const x = pickSmallest();
    change(x);
    x.page.onConfirmReplaceColor();
    assert.equal(x.page._pixelStore.getPixelHex(1, 1), '#FEFFFF');
    assert.equal(x.backup, undefined);
  }
});
