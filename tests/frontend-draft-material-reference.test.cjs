'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, flush } = require('./protocol-harness.cjs');

test('an integer palette slot keeps its material when another material is named "0", including on overwrite', async () => {
  const f = fixture();
  const red = { id: 'RED', name: 'Red', hex: '#DD4433' };
  const blue = { id: 'BLUE', name: '0', hex: '#4466EE' };
  const loading = f.page._loadDraftForEdit('55');
  f.respond('/draft/detail/55', { id: '55', draftWriteToken: 'b'.repeat(64), mappedPixelData: [[red, blue], [blue, red]] });
  await loading;
  const saving = f.page._saveDraft('Synthetic two-color draft', 'overwrite');
  await flush();
  const request = f.pending('/draft/save');
  const grid = JSON.parse(request.body.mappedPixelData);
  assert.deepEqual(grid.map(line => line.map(cell => [cell.id, cell.name, cell.hex])), [
    [['RED', 'Red', '#DD4433'], ['BLUE', '0', '#4466EE']], [['BLUE', '0', '#4466EE'], ['RED', 'Red', '#DD4433']]
  ]);
  assert.equal(request.body.expectedDraftWriteToken, 'b'.repeat(64));
  assert.equal(request.body.id, '55');
  f.respond(request, { id: '55', draftWriteToken: 'c'.repeat(64) });
  await saving;
});

test('ambiguous older string references cannot replace a loaded canvas', () => {
  const f = fixture();
  const previous = f.page._pixelStore;
  const key = f.patternOp.stageEditHandoff({
    gridData: [['0']], colorPalette: [
      { id: 'RED', hex: '#DD4433' }, { id: 'BLUE', name: '0', hex: '#4466EE' }
    ]
  });
  assert.equal(f.page._loadDrawData(key), false);
  assert.equal(f.page._pixelStore, previous);
  assert.match(f.page.data.drawLoadError, /色号引用不明确/);
  assert.ok(!f.page._draftWriteToken);
});

test('per-cell material names follow mirror, centered resize, undo and recovery', async () => {
  const f = fixture();
  const red = { id: 'R25', name: '陶红', hex: '#C9675E' };
  const pink = { id: 'P4', name: '0', hex: '#FEA49F' };
  const rows = [[red, pink, { ...red, name: '耳缘红' }], [red, red, { isExternal: true }]];
  const loading = f.page._loadDraftForEdit('55');
  f.respond('/draft/detail/55', { id: '55', mappedPixelData: rows, draftWriteToken: 'b'.repeat(64) });
  await loading;
  const names = page => JSON.parse(page._buildBoxSavePayload('Synthetic').mappedPixelData)
    .map(line => line.map(c => c.isExternal ? null : c.name));
  const initial = [['陶红', '0', '耳缘红'], ['陶红', '陶红', null]];
  const mirrored = initial.map(row => row.slice().reverse());
  assert.deepEqual(names(f.page), initial);
  f.page.setData({ activeLayer: 'canvas', hasPixels: true });
  f.page.onToggleMirror();
  assert.deepEqual(names(f.page), mirrored);
  f.page._applyHistoryRecord(f.page._history.undo());
  assert.deepEqual(names(f.page), initial);
  f.page._applyHistoryRecord(f.page._history.redo());
  assert.deepEqual(names(f.page), mirrored);
  f.page._writeLocalRecoveryPayload(f.page._buildLocalRecoverySnapshot());
  const next = fixture({ values: f.values });
  next.page._tryRestoreLocalDraft();
  next.modal(true);
  await flush();
  assert.deepEqual(names(next.page), mirrored);
  next.page._pixelStore = next.page._pixelStore.resize(5, true, 4);
  next.page.setData({ gridSize: 5, gridRows: 4 });
  assert.deepEqual(names(next.page).slice(1, 3).map(row => row.slice(1, 4)), mirrored);
  next.page._setPixelColor(1, 1, pink.hex);
  assert.equal(names(next.page)[1][1], '0');
});
