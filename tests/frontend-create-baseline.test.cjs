'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {fixture, flush, clone, IDENTITY_CAP} = require('./protocol-harness.cjs');

// Actual draw page and recovery protocol; all network responses are synthetic.
const CAP = {...IDENTITY_CAP, enabled:true, requestHashVersion:1, protocols:['DRAFT_CREATE_V1']};
const TOKEN = 'b'.repeat(64);
async function begin(f) {
  const work = f.page._saveDraft('Synthetic new draft','new'); await flush();
  f.respond('/save-protocol-capability',CAP); await flush();
  const pending = clone(f.page._protocolPendingFor('draft'));
  assert.ok(pending); return {work,pending,request:f.pending('/draft/create-v1')};
}
function committed(pending,patch={}) {
  return {accountIdentity:pending.accountIdentity, protocol:pending.protocol, operation:pending.operation,
    requestId:pending.requestId, hashVersion:1, payloadSha256:pending.payloadSha256, terminal:true,
    outcome:'COMMITTED', resourceType:'DRAFT', id:'31', committedAt:'2026-10-16T00:00:00',
    currentResourceState:'AVAILABLE', currentDraftWriteRevision:'0', replayed:false, draftWriteToken:TOKEN, ...patch};
}
async function overwrite(f) {
  const work=f.page._saveDraft('Synthetic new draft','overwrite'); await flush();
  return {work,request:f.pending('/draft/save')};
}

test('[CREATE-BASE-01] first create receipt permits continuing the same draft without reopening',async()=>{
  const f=fixture(),x=await begin(f);f.respond(x.request,committed(x.pending));await x.work;
  assert.equal(f.page._draftWriteToken,TOKEN);assert.equal(f.page.data.editingDraftId,'31');
  f.edit('#654321');const next=await overwrite(f);
  assert.equal(next.request.body.expectedDraftWriteToken,TOKEN);assert.equal(next.request.body.id,'31');
  assert.equal(f.requests('/draft/detail/31').length,0);
  f.respond(next.request,{id:'31',draftWriteToken:'c'.repeat(64)});await next.work;
  assert.equal(f.page._hasUnsavedChanges,false);
});

test('[CREATE-BASE-02] edits made while creation waits stay dirty and use the committed snapshot baseline',async()=>{
  const f=fixture(),x=await begin(f);f.edit('#654321');const edited=f.page._recoveryContentSignature();
  f.respond(x.request,committed(x.pending));await x.work;
  assert.equal(f.page._hasUnsavedChanges,true);assert.equal(f.page._recoveryContentSignature(),edited);
  assert.equal(f.page._draftWriteToken,TOKEN);
  const next=await overwrite(f);assert.equal(next.request.body.expectedDraftWriteToken,TOKEN);
  f.reject(next.request);await next.work;assert.equal(f.page._hasUnsavedChanges,true);
});

test('[CREATE-BASE-03] first response baseline persists with later edits through local process restart',async()=>{
  const first=fixture(),x=await begin(first);first.respond(x.request,committed(x.pending));await x.work;
  first.edit('#654321');assert.equal(first.page._checkpointDrawRecovery(),true);
  const snapshot=first.storage.get(first.page._recoveryStorageKey,null);
  assert.equal(snapshot.provenance.draftWriteToken,TOKEN);
  const f=fixture({values:first.values});f.page._tryRestoreLocalDraft();f.modal(true);await flush();
  assert.equal(f.page._draftWriteToken,TOKEN);assert.equal(f.page.data.editingDraftId,'31');
  const next=await overwrite(f);assert.equal(next.request.body.expectedDraftWriteToken,TOKEN);
  f.reject(next.request);await next.work;
});

for (const patch of [{draftWriteToken:undefined},{draftWriteToken:'B'.repeat(64)},{draftWriteToken:'b'.repeat(63)},
  {replayed:true},{replayed:undefined}]) {
  test(`[CREATE-BASE-04] unsupported baseline ${JSON.stringify(patch)} preserves legacy safe reopen behavior`,async()=>{
    const f=fixture(),x=await begin(f);f.respond(x.request,committed(x.pending,patch));await x.work;
    assert.equal(f.page._draftWriteToken,null);assert.equal(f.page._protocolPendingFor('draft'),null);
    f.edit('#654321');await f.page._saveDraft('Synthetic new draft','overwrite');
    assert.equal(f.requests('/draft/save','POST').length,0);assert.equal(f.page._hasUnsavedChanges,true);
    assert.ok(f.storage.get(f.page._recoveryStorageKey,null));assert.match(f.page.data.boxSaveMessage,/保存基线/);
  });
}

for (const state of ['EXPIRED','DELETED_OR_MISSING']) {
  test(`[CREATE-BASE-04] ${state} historical commit cannot rebind draft or grant its attached token`,async()=>{
    const f=fixture(),x=await begin(f);const before=f.page._recoveryContentSignature();
    f.respond(x.request,committed(x.pending,{currentResourceState:state}));await x.work;
    assert.notEqual(f.page._draftWriteToken,TOKEN);assert.notEqual(f.page.data.editingDraftId,'31');
    assert.equal(f.page._protocolPendingFor('draft'),null);assert.equal(f.page._hasUnsavedChanges,true);
    assert.equal(f.page._recoveryContentSignature(),before);assert.ok(f.storage.get(f.page._recoveryStorageKey,null));
    assert.match(f.page.data.boxSaveMessage,/删除、过期/);assert.equal(f.requests('/draft/save','POST').length,0);
  });
}

test('[CREATE-BASE-05] lost first ACK followed by receipt lookup cannot borrow an attached current token',async()=>{
  const f=fixture(),x=await begin(f);f.reject(x.request);await x.work;f.edit('#654321');
  const work=f.page.onRetryProtocolSave();await flush();
  f.respond('/save-requests/'+x.pending.operation+'/'+x.pending.requestId,committed(x.pending,{replayed:true}));await work;
  assert.equal(f.page._draftWriteToken,null);assert.equal(f.page._hasUnsavedChanges,true);
  assert.equal(f.requests('/draft/create-v1','POST').length,1);
  await f.page._saveDraft('Synthetic new draft','overwrite');assert.equal(f.requests('/draft/save','POST').length,0);
});

test('[CREATE-BASE-06] an identity-mismatched first response cannot grant a draft baseline',async()=>{
  const f=fixture(),x=await begin(f);f.respond(x.request,committed(x.pending,{accountIdentity:'22222222-2222-4222-8222-222222222222'}));await x.work;
  assert.notEqual(f.page._draftWriteToken,TOKEN);assert.ok(f.page._protocolPendingFor('draft'));
  assert.equal(f.page._hasUnsavedChanges,true);assert.ok(f.storage.get(f.page._recoveryStorageKey,null));
});
