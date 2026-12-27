'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {fixture, flush} = require('./protocol-harness.cjs');

for (const pageKind of ['preview', 'result']) {
  for (const fault of ['diskFull', 'discardWrites']) {
    test(pageKind + ' preserves the document when the editor transfer fails: ' + fault, () => {
      const f = fixture();
      const page = f[pageKind]();
      const grid = JSON.stringify(page.data.gridData);
      f.state[fault] = true;
      page.handleToggleEditMode();
      assert.equal(f.state.routes.length, 0);
      assert.match(f.state.toasts.at(-1)?.title || '', /本机存储/);
      assert.equal(JSON.stringify(page.data.gridData), grid);
      assert.equal(f.state.requests.length, 0);
      f.state[fault] = false;
      page.handleToggleEditMode();
      const key = f.state.routes.at(-1).split('storageKey=')[1];
      assert.ok(f.patternOp.currentHandoff(key));
      assert.equal(JSON.stringify(f.storage.getJSON(key).gridData), grid);
    });
  }
}

test('saved AI result stays on its document when the verified edit transfer fails', async () => {
  const f = fixture();
  const p = f.tempBetaResult();
  f.state.discardWrites = true;
  await p.openSavedFlowEdit('7', {get: async () => ({
    resultKind:'AI_DESIGN_PREVIEW', patternKind:'EXPERIENCE_PATTERN', experiencePatternReady:true,
    mappedPixelData:[[{id:'B1',hex:'#AABBCC',r:170,g:187,b:204}]], name:'Synthetic',
  })});
  assert.equal(f.state.routes.length, 0);
  assert.match(p.data.betaError || '', /本机存储/);
  assert.equal(p.data.boxId, '7');
});

test('failed navigation releases only its staged file and ownership token', () => {
  const f = fixture();
  const p = f.preview();
  f.state.routeFail = true;
  p.handleToggleEditMode();
  const firstKey = f.state.writes.at(-1).key;
  assert.equal(f.patternOp.currentHandoff(firstKey), false);
  assert.equal(f.storage.getJSON(firstKey, null), null);
  assert.match(f.state.toasts.at(-1).title, /编辑器未打开/);
  f.state.routeFail = false;
  p.handleToggleEditMode();
  const retryKey = f.state.routes.at(-1).split('storageKey=')[1];
  assert.notEqual(retryKey, firstKey);
  assert.ok(f.patternOp.currentHandoff(retryKey));
});

test('draft editor identifies local transfer failure and retries the retained draft', async () => {
  const f = fixture();
  const detail = {id:31, draftWriteToken:'a'.repeat(64), mappedPixelData:[[{id:'B1',hex:'#AABBCC',r:170,g:187,b:204}]]};
  f.state.diskFull = true;
  const load = f.page._loadDraftForEdit(31);
  f.respond('/draft/detail/31', detail);
  await load;
  assert.match(f.page.data.drawLoadError || '', /本机存储/);
  assert.equal(f.page.data.editBlocked, true);
  assert.equal(f.page.data.drawLoadCanRetry, true);
  f.state.diskFull = false;
  f.page.setData({brandList: ['MARD']});
  const retry = f.page.onRetryDraftLoad();
  f.respond('/draft/detail/31', detail);
  await retry;
  await flush();
  assert.equal(f.page.data.editBlocked, false);
  assert.equal(f.page.data.editingDraftId, 31);
  assert.equal(f.state.requests.filter(x=>x.method === 'POST').length, 0);
});

test('opening a saved hex-only draft restores its RGB and keeps the empty cell separate', async () => {
  const f = fixture();
  const detail = {id:31, gridSize:3, draftWriteToken:'a'.repeat(64),
    mappedPixelData:[[{id:'P5',hex:'#ee8c3e'},{isExternal:true},{id:'T1',hex:'#FFFFFF'}]]};
  const raw = JSON.stringify(detail);
  const load = f.page._loadDraftForEdit(31);
  f.respond('/draft/detail/31',detail);
  await load;
  assert.equal(f.page.data.editBlocked,false);
  assert.equal(f.page.data.gridRows,1);
  assert.equal(f.page.data.gridSize,3);
  assert.equal(f.page._pixelStore.getPixelHex(0,0).toLowerCase(),'#ee8c3e');
  assert.ok(!f.page._pixelStore.getPixelHex(0,1));
  assert.equal(f.page._pixelStore.getPixelHex(0,2).toUpperCase(),'#FFFFFF');
  const restored = f.page._originalColorPalette.find(c=>c.id==='P5');
  assert.deepEqual([restored.r,restored.g,restored.b],[238,140,62]);
  assert.equal(JSON.stringify(detail),raw);
});
