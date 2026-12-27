'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {fixture, flush, clone} = require('./protocol-harness.cjs');

const gold = {id: 'A6', hex: '#FEAC4C'};
const grid = [[gold, null], [null, gold]];
const doc = {id: '31', boxId: '7', sourceType: 'DRAW', draftWriteToken: 'a'.repeat(64), mappedPixelData: grid};

async function open(f, p, body = doc, id = '31') {
  p.setData({sourceType: 'DRAFT', draftId: id});
  p.loadDetail('DRAFT', id);
  f.respond('/draft/detail/' + id, body);
  await flush();
}

test('a later drawing in the linked box cannot redirect a draft after initial confirmation', async () => {
  const f = fixture();
  f.load('utils/safe-area.js').getSafeAreaLayout = () => ({navTop: 88});
  const p = f.preview();
  p.onLoad({sourceType: 'DRAFT', boxId: '7', draftId: '31'});
  f.respond('/draft/detail/31', doc);
  await flush();
  assert.equal(p.data.isSaved, false);
  f.respond('/box/detail/7', {id: '7', mappedPixelData: JSON.stringify(grid)});
  await flush();
  assert.equal(p.data.boxId, '7');
  const action = p.onPrimaryPatternAction();
  await flush();
  f.respond('/box/detail/7', {id: '7', mappedPixelData: [[gold]]});
  await action;
  assert.equal(p.data.isSaved, false);
  assert.equal(p.data.canEnterFocusMode, false);
  assert.match(p.data.flowSaveError, /内容已变化/);
  assert.equal(f.state.routes.length, 0);
  assert.equal(f.state.requests.filter(r => r.method === 'POST').length, 0);
  assert.deepEqual(clone(p.data.gridData), [[0,-1],[-1,0]]);
});

test('a late linked lookup cannot attach to the next draft even if its pixels are identical', async () => {
  const f = fixture(), p = f.preview();
  await open(f, p);
  await open(f, p, {...doc, id: '32', boxId: null}, '32');
  f.respond('/box/detail/7', {id: '7', mappedPixelData: grid});
  await flush();
  assert.equal(p.data.boxId, null);
  assert.equal(p.data.draftId, '32');
  p.onRetryLoad();
  assert.equal(f.requests('/draft/detail/32').length, 2);
});

test('an earlier linked lookup cannot turn an unsuccessful explicit save into a saved badge', async () => {
  const f = fixture(), p = f.preview();
  await open(f, p);
  const action = p.onPrimaryPatternAction();
  await flush();
  f.reject('/user/profile');
  await action;
  f.respond('/box/detail/7', {id: '7', mappedPixelData: grid});
  await flush();
  assert.equal(p.data.isSaved, false);
  assert.equal(p.data.boxId, null);
  assert.ok(p.data.flowSaveError);
  assert.deepEqual(clone(p.data.gridData), [[0,-1],[-1,0]]);
});

test('lookup failure leaves a true one-bead draft usable; a wrong draft ID cannot hydrate it', async () => {
  const f = fixture(), p = f.preview();
  await open(f, p, {...doc, mappedPixelData: [[gold]]});
  f.reject('/box/detail/7');
  await flush();
  assert.deepEqual(clone(p.data.gridData), [[0]]);
  assert.equal(p.data.totalBeads, 1);
  assert.equal(p.data.isSaved, false);
  await open(f, p, {...doc, id: '32'});
  assert.match(p.data.loadError, /编号不匹配/);
  assert.equal(p.data.hasPatternData, false);
});

test('a recovered compact grid can be forked only with eligible lineage', async () => {
  for (const [meta, expectedParent, readOnly] of [
    [{}, null, false], [{sourceBoxId: '17'}, '17', false], [{sourceTaskId: 'previous-ai'}, null, true]
  ]) {
    const f = fixture(), p = f.preview();
    await open(f, p, {...doc, ...meta, mappedPixelData: [[{}]], gridData: [[0,0]], colorPalette: [gold]});
    assert.equal(p.data.compactDraftRecovery, true);
    assert.equal(p.data.compactDraftReadOnly, readOnly);
    assert.equal(p.data.boxId, null);
    assert.equal(p._trustedDraftToken, null);
    assert.equal(f.requests('/box/detail/7').length, 0);
    assert.throws(() => p.saveFlowSnapshot('修订', {}), /恢复副本/);
    p.onPrimaryPatternAction();
    if (readOnly) assert.equal(f.state.routes.length, 0);
    else {
      const key = new URL('https://local' + f.state.routes.at(-1)).searchParams.get('storageKey');
      const handoff = JSON.parse(f.values.get(key));
      assert.equal(handoff.draftId, null);
      assert.equal(handoff.boxId, null);
      assert.equal(handoff.sourceBoxId || null, expectedParent);
      assert.equal(handoff.gridSize, 2);
      assert.equal(handoff.gridRows, 1);
    }
  }
});
