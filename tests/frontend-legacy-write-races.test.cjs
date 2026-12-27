'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, flush, clone } = require('./protocol-harness.cjs');

// Actual candidate draw page and request wrapper, synthetic wx transport only.
// These ids are deliberately adjacent signed-long values above JS safe integers.
const ORIGINAL_ID = '9007199254740993';
const ROUNDED_ID = '9007199254740992';

async function openedDraft(id = ORIGINAL_ID) {
  const f = fixture();
  await f.loadDraft(id);
  f.edit('#654321');
  assert.equal(String(f.page.data.editingDraftId), String(id));
  assert.equal(f.page._hasUnsavedChanges, true);
  const actualMarkSaved = f.page._markRecoverySaved;
  f.markSavedCalls = [];
  f.page._markRecoverySaved = function (...args) {
    f.markSavedCalls.push(clone(args));
    return actualMarkSaved.apply(this, args);
  };
  return f;
}

async function overwrite(f) {
  const work = f.page._saveDraft('Synthetic edited draft', 'overwrite');
  await flush();
  const request = f.pending('/draft/save');
  assert.equal(request.method, 'POST');
  return { work, request };
}

test('[LEGACY-ID-01] draft overwrite sends the original decimal string above MAX_SAFE_INTEGER', async () => {
  const f = await openedDraft();
  const { work, request } = await overwrite(f);
  // Settle the synthetic network operation before testing its immutable wire body.
  f.reject(request);
  await work;
  assert.equal(request.body.id, ORIGINAL_ID, 'the intended draft id must survive the wire projection exactly');
  assert.equal(f.markSavedCalls.length, 0);
  assert.equal(f.page._hasUnsavedChanges, true);
});

test('[LEGACY-ID-02] a receipt matching the original large draft id confirms the clicked snapshot', async () => {
  const f = await openedDraft();
  const { work, request } = await overwrite(f);
  f.respond(request, { id: ORIGINAL_ID, draftWriteToken: 'b'.repeat(64), name: 'Synthetic edited draft' });
  await work;
  assert.equal(f.markSavedCalls.length, 1, 'matching original identity should be accepted without comparison to a rounded Number');
  assert.equal(String(f.markSavedCalls[0][0]), ORIGINAL_ID);
  assert.equal(String(f.page.data.editingDraftId), ORIGINAL_ID);
  assert.equal(f.page._hasUnsavedChanges, false);
});

test('[LEGACY-ID-03] a receipt for the rounded adjacent id never marks the original draft saved', async () => {
  const f = await openedDraft();
  const before = f.page._recoveryContentSignature();
  const { work, request } = await overwrite(f);
  f.respond(request, { id: ROUNDED_ID, draftWriteToken: 'b'.repeat(64), name: 'Different synthetic draft' });
  await work;
  assert.equal(f.markSavedCalls.length, 0, 'a different resource receipt cannot acknowledge the original draft');
  assert.equal(String(f.page.data.editingDraftId), ORIGINAL_ID);
  assert.equal(f.page._hasUnsavedChanges, true);
  assert.equal(f.page._recoveryContentSignature(), before);
  assert.ok(f.storage.get(f.page._recoveryStorageKey, null), 'edited canvas recovery remains available');
  assert.equal(f.state.toasts.some(toast => /已覆盖|已保存|已关联保存/.test(toast.title)), false);
});

test('[LEGACY-ID-04] an exact safe-range legacy draft id remains compatible', async () => {
  const f = await openedDraft(31);
  const { work, request } = await overwrite(f);
  f.respond(request, { id: '31', draftWriteToken: 'b'.repeat(64), name: 'Synthetic edited draft' });
  await work;
  assert.equal(String(request.body.id), '31');
  assert.equal(f.markSavedCalls.length, 1);
  assert.equal(String(f.page.data.editingDraftId), '31');
  assert.equal(f.page._hasUnsavedChanges, false);
});

test('[LEGACY-ID-05] linked BOX identity remains an exact decimal string during overwrite', async () => {
  const f = await openedDraft();
  const linkedId = '9007199254740995';
  f.page.data.editingBoxId = linkedId;
  const {work, request} = await overwrite(f);
  assert.equal(request.body.boxId, linkedId);
  f.respond(request, {id: ORIGINAL_ID, boxId: linkedId, draftWriteToken: 'b'.repeat(64)});
  await work;
  assert.equal(f.page.data.editingBoxId, linkedId);
  assert.equal(f.markSavedCalls.length, 1);
});

test('[LEGACY-ID-06] an already-imprecise numeric draft id cannot dispatch any overwrite', async () => {
  const f = await openedDraft();
  f.page.data.editingDraftId = Number(ORIGINAL_ID);
  await f.page._saveDraft('Synthetic edited draft', 'overwrite');
  assert.equal(f.requests('/draft/save', 'POST').length, 0);
  assert.equal(f.markSavedCalls.length, 0);
  assert.equal(f.page._hasUnsavedChanges, true);
  assert.match(f.page.data.boxSaveMessage, /标识不能精确确认/);
});

test('[DRAFT-BASE-01] the displayed draft baseline is sent and advances only after an exact receipt', async () => {
  const f = await openedDraft();
  const {work, request} = await overwrite(f);
  assert.equal(request.body.expectedDraftWriteToken, 'a'.repeat(64));
  f.edit('#ABCDEF');
  f.respond(request, {id: ORIGINAL_ID, draftWriteToken: 'b'.repeat(64)});
  await work;
  assert.equal(f.page._draftWriteToken, 'b'.repeat(64));
  assert.equal(f.page._hasUnsavedChanges, true, 'edits after the clicked snapshot stay dirty');
  const next = await overwrite(f);
  assert.equal(next.request.body.expectedDraftWriteToken, 'b'.repeat(64));
  f.respond(next.request, {id: ORIGINAL_ID, draftWriteToken: 'c'.repeat(64)});
  await next.work;
  assert.equal(f.page._hasUnsavedChanges, false);
});

test('[DRAFT-BASE-02] a conflicting overwrite retains pixels and its old baseline without a fresh GET', async () => {
  const f = await openedDraft();
  const before = f.page._recoveryContentSignature();
  const {work, request} = await overwrite(f);
  f.error(request, 'DRAFT_WRITE_CONFLICT', 409, {errorKey:'DRAFT_WRITE_CONFLICT'});
  await work;
  assert.equal(f.page._draftWriteToken, 'a'.repeat(64));
  assert.equal(f.page._recoveryContentSignature(), before);
  assert.equal(f.page._hasUnsavedChanges, true);
  assert.equal(f.markSavedCalls.length, 0);
  assert.equal(f.requests('/draft/detail/' + ORIGINAL_ID).length, 1);
  const again = await overwrite(f);
  assert.equal(again.request.body.expectedDraftWriteToken, 'a'.repeat(64));
  f.reject(again.request); await again.work;
});

test('[DRAFT-BASE-03] recovery preserves the old draft baseline with edited pixels', async () => {
  const first = await openedDraft();
  assert.equal(first.page._checkpointDrawRecovery(), true);
  const saved = first.storage.get(first.page._recoveryStorageKey, null);
  assert.equal(saved.provenance.draftWriteToken, 'a'.repeat(64));
  const restored = fixture({values:first.values});
  restored.page._tryRestoreLocalDraft(); restored.modal(true); await flush();
  assert.equal(restored.page._draftWriteToken, 'a'.repeat(64));
  assert.equal(restored.page.data.editingDraftId, ORIGINAL_ID);
  const {work,request} = await overwrite(restored);
  assert.equal(request.body.expectedDraftWriteToken, 'a'.repeat(64));
  assert.equal(restored.requests('/draft/detail/' + ORIGINAL_ID).length, 0);
  restored.reject(request); await work;
});

test('[DRAFT-BASE-04] an old recovery without a baseline refuses modification and retains a backup', async () => {
  const f = await openedDraft();
  f.page._draftWriteToken = null;
  await f.page._saveDraft('Synthetic edited draft', 'overwrite');
  assert.equal(f.requests('/draft/save','POST').length, 0);
  assert.equal(f.page._hasUnsavedChanges, true);
  assert.equal(f.markSavedCalls.length, 0);
  assert.ok(f.storage.get(f.page._recoveryStorageKey,null));
  assert.match(f.page.data.boxSaveMessage, /保存基线/);
});

for (const token of [undefined, 'a'.repeat(63), 'A'.repeat(64)]) {
  test(`[DRAFT-BASE-05] invalid receipt baseline ${token === undefined ? 'missing' : token[0] + token.length} cannot mark saved`, async () => {
    const f = await openedDraft();
    const {work,request} = await overwrite(f);
    f.respond(request, {id: ORIGINAL_ID, draftWriteToken: token}); await work;
    assert.equal(f.markSavedCalls.length, 0);
    assert.equal(f.page._draftWriteToken, 'a'.repeat(64));
    assert.equal(f.page._hasUnsavedChanges, true);
  });
}
