'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,flush,clone,IDENTITY_A,IDENTITY_B,OWNER_A,OWNER_B,IDENTITY_CAP,unboundCapabilities}=require('./protocol-harness.cjs');

// Scope: real draw methods, request wrapper, storage and protocol helpers.
// All HTTP results below are isolated fixtures, not backend/HTTP-auth evidence.
const CAP={...IDENTITY_CAP,enabled:true,requestHashVersion:1,protocols:['BOX_CREATE_V1','DRAFT_CREATE_V1','DRAWING_UPDATE_V2']};
const recovery=f=>clone(f.storage.get(f.page._recoveryStorageKey,null));
const pending=(f,channel='box')=>clone(f.page._protocolPendingFor(channel));
const content=f=>{const s=f.page._buildLocalRecoverySnapshot();return clone({state:s.state,materials:s.materials});};
const posts=f=>f.state.requests.filter(r=>r.method==='POST');
const routes={box:'/box/create-v1',draft:'/draft/create-v1',update:'/box/drawing-update-v2'};

for(const channel of ['box','draft']) {
  for(const [label,capability] of unboundCapabilities(CAP)) {
    test(`[CAP-02] ${channel} ${label} prevents a new request and preserves canvas/recovery`,async()=>{
      const f=fixture(),before=content(f),work=invoke(f,channel);await flush();
      f.respond('/save-protocol-capability',capability);await work;
      assert.equal(posts(f).length,0);assert.equal(pending(f,channel),null);assert.equal(f.state.randomCalls,0);
      assert.deepEqual(content(f),before);assert.equal(f.page._hasUnsavedChanges,true);assert.ok(recovery(f));
      assert.equal(f.page.data.showBoxSaveRecovery,true);assert.match(f.page.data.boxSaveMessage,/安全保存/);
      assert.equal(f.state.toasts.some(t=>/^已保存/.test(t.title)),false);
    });
  }
}

test('[CAP-04] existing BOX overwrite cannot proceed against a legacy identity-unbound service',async()=>{
  const f=fixture();await savedBox(f);f.edit();const before=content(f),work=invoke(f);await flush();
  f.respond('/save-protocol-capability',unboundCapabilities(CAP)[0][1]);await work;
  assert.equal(f.requests(routes.update,'POST').length,0);assert.equal(f.requests(routes.box,'POST').length,1);
  assert.equal(pending(f),null);assert.equal(f.page._boxDrawingRevision,'0');assert.equal(f.page._boxOwnedSaveId,'7');
  assert.deepEqual(content(f),before);assert.equal(f.page._hasUnsavedChanges,true);assert.ok(recovery(f));
});
function committed(p,patch={}) {
  return {accountIdentity:p.accountIdentity,protocol:p.protocol,operation:p.operation,requestId:p.requestId,hashVersion:1,payloadSha256:p.payloadSha256,terminal:true,outcome:'COMMITTED',resourceType:p.operation==='DRAFT_CREATE_V1'?'DRAFT':'BOX',id:p.body.id || (p.operation==='DRAFT_CREATE_V1'?'31':'7'),committedDrawingRevision:p.body.id?String(BigInt(p.body.expectedDrawingRevision)+1n):'0',committedAt:'2026-10-16T00:00:00Z',currentResourceState:'AVAILABLE',currentDrawingRevision:p.body.id?String(BigInt(p.body.expectedDrawingRevision)+1n):'0',currentDraftWriteRevision:'0',...patch};
}
function rejected(p,errorKey='DRAWING_VERSION_CONFLICT',patch={}) {
  return {accountIdentity:p.accountIdentity,protocol:p.protocol,operation:p.operation,requestId:p.requestId,hashVersion:1,payloadSha256:p.payloadSha256,terminal:true,outcome:'REJECTED',errorKey,recordedAt:'2026-10-16T00:00:00Z',...patch};
}
function invoke(f,channel='box',name='Synthetic drawing') {
  return channel==='draft'?f.page._saveDraft(name,'new'):f.page._saveToBox(name);
}
async function begin(f,channel='box',options={}) {
  const work=invoke(f,channel,options.name);
  await flush();
  f.respond('/save-protocol-capability',options.capability || CAP);
  await flush();
  if(options.backgroundConfirm!==undefined) {f.modal(options.backgroundConfirm);await flush();}
  const p=pending(f,channel);
  assert.ok(p,'real page created durable pending');
  const route=p.operation==='BOX_DRAWING_UPDATE_V2'?routes.update:routes[channel];
  return {work,request:f.pending(route),pending:p,route};
}
async function savedBox(f) {const x=await begin(f);f.respond(x.request,committed(x.pending));await x.work;return x;}
async function unknown(f,channel='box') {const x=await begin(f,channel);f.reject(x.request);await x.work;return x;}

for(const channel of ['box','draft']) {
  for(const capability of [{...IDENTITY_CAP,enabled:false,requestHashVersion:1,protocols:CAP.protocols},{...IDENTITY_CAP,enabled:true,requestHashVersion:1,protocols:['DRAWING_UPDATE_V1']}]) {
    test(`[C08 M03] ${channel} unsupported capability refuses without legacy fallback`,async()=>{
      const f=fixture(),before=content(f),work=invoke(f,channel);
      await flush();f.respond('/save-protocol-capability',capability);await work;
      assert.equal(posts(f).length,0);assert.equal(pending(f,channel),null);
      assert.deepEqual(content(f),before);assert.equal(f.page._hasUnsavedChanges,true);
      assert.equal(f.page.data.showBoxSaveRecovery,true);
    });
  }
  for(const failureMode of ['diskFull','discardWrites','randomFail']) {
    test(`[C01] ${channel} ${failureMode} prevents POST and retains canvas`,async()=>{
      const f=fixture(),before=content(f);f.state[failureMode]=true;
      const work=invoke(f,channel);await flush();f.respond('/save-protocol-capability',CAP);await work;
      assert.equal(posts(f).length,0);assert.deepEqual(content(f),before);
      assert.equal(f.page._hasUnsavedChanges,true);
    });
  }
}

test('[C01 I01] BOX dispatch occurs only after exact pending is stored and rapid clicks do not multiply it',async()=>{
  const f=fixture();const x=await begin(f);
  const dispatch=f.state.events.findIndex(e=>e.type==='request'&&e.method==='POST');
  const writes=f.state.events.slice(0,dispatch).filter(e=>e.type==='write');
  assert.ok(writes.some(e=>e.value.provenance?.protocolPending?.box?.bodyText===JSON.stringify(x.request.body)));
  invoke(f);invoke(f);await flush();
  assert.equal(posts(f).length,1);assert.equal(f.state.randomCalls,1);
  f.respond(x.request,committed(x.pending));await x.work;
  const count=posts(f).length;
  for(let i=0;i<2;i++) {
    const check=f.page.onSaveToBox();await flush();
    f.respond('/box/detail/7',{id:'7',drawingRevision:'0'});await check;
  }
  assert.equal(f.requests('/box/detail/7').length,2);
  assert.equal(posts(f).length,count,'confirmed identical public save does not allocate again');
});

for(const channel of ['box','draft']) {
  for(const delayedAt of ['capability','random']) {
    test(`[C02] ${channel} A freezes before deferred ${delayedAt}; B remains dirty after A ACK`,async()=>{
      const f=fixture();if(delayedAt==='random')f.state.deferRandom=true;
      const original=f.page._buildBoxSavePayload('Synthetic drawing').mappedPixelData;
      const work=invoke(f,channel);await flush();
      if(delayedAt==='random') {f.respond('/save-protocol-capability',CAP);await flush();assert.equal(typeof f.state.releaseRandom,'function');}
      f.edit('#123456');const edited=content(f);
      if(delayedAt==='capability')f.respond('/save-protocol-capability',CAP);else f.state.releaseRandom();
      await flush();const p=pending(f,channel),request=f.pending(routes[channel]);
      assert.equal(request.body.drawing.mappedPixelData,original,'POST is the A snapshot captured at intent');
      assert.notEqual(p.context.signature,f.page._recoveryContentSignature(),'saved signature cannot be recaptured from B');
      f.respond(request,committed(p));await work;
      assert.deepEqual(content(f),edited);assert.equal(f.page._hasUnsavedChanges,true);
      assert.ok(recovery(f),'B recovery survives A acknowledgment');
    });
  }
}

test('[C02 I07 I11 B01 B09] receipt for A leaves later B dirty and next full-capacity update uses A revision',async()=>{
  const f=fixture();const x=await begin(f);
  const frozen=x.pending.bodyText;f.edit('#123456');const edited=content(f);
  assert.equal(pending(f).bodyText,frozen);
  f.respond(x.request,committed(x.pending,{capacityAtCommit:{used:10,limit:10}}));await x.work;
  assert.deepEqual(content(f),edited);assert.equal(f.page._hasUnsavedChanges,true);
  assert.equal(f.page._boxSavedPixelBaseline,x.request.body.drawing.mappedPixelData);
  assert.equal(f.page._boxDrawingRevision,'0');assert.equal(f.page._boxOwnedSaveId,'7');
  const update=await begin(f,'box',{name:'Local display rename'});
  assert.equal(update.route,routes.update);assert.equal(update.request.body.id,'7');
  assert.equal(update.request.body.expectedDrawingRevision,'0');
  assert.equal(Object.hasOwn(update.request.body,'name'),false,'drawing update cannot overwrite remote name');
  assert.equal(f.requests('/box/create-v1','POST').length,1);
  assert.equal(f.requests('/box/detail/7').length,0,'no new GET substitutes a baseline');
  f.respond(update.request,committed(update.pending,{capacityAtCommit:{used:10,limit:10}}));await update.work;
  assert.equal(f.page._boxDrawingRevision,'1');assert.equal(f.page._boxOwnedSaveId,'7');
});

for(const [field,value] of [['id','8'],['requestId','Wrong_Request_00000001'],['operation','DRAFT_CREATE_V1'],['protocol','DRAWING_UPDATE_V1'],['hashVersion',2],['payloadSha256','f'.repeat(64)],['terminal',false]]) {
  test(`[C03] wrong update ACK ${field} preserves frozen request and current edits`,async()=>{
    const f=fixture();await savedBox(f);f.edit();const before=content(f);
    const x=await begin(f);f.respond(x.request,committed(x.pending,{[field]:value}));await x.work;
    assert.equal(pending(f).bodyText,x.pending.bodyText);assert.equal(f.page._boxDrawingRevision,'0');
    assert.equal(f.page._boxOwnedSaveId,'7');assert.deepEqual(content(f),before);assert.equal(f.page._hasUnsavedChanges,true);
    assert.equal(f.requests('/box/save','POST').length,0);
  });
}

for(const channel of ['box','draft']) {
  test(`[I01 I07 I10 C02 C08] ${channel} UNKNOWN then NOT_FOUND retries frozen key/body without capability fallback`,async()=>{
    const f=fixture();const x=await unknown(f,channel);f.edit();const edited=content(f);
    const work=invoke(f,channel,'different name must not replace pending');await flush();
    const route='/save-requests/'+x.pending.operation+'/'+x.pending.requestId;
    f.error(route,'NOT_FOUND',404,{errorKey:'NOT_FOUND'},404);await flush();
    const replay=f.pending(x.route);assert.deepEqual(replay.body,x.request.body);
    assert.equal(pending(f,channel).requestId,x.pending.requestId);assert.equal(f.state.randomCalls,1);
    assert.equal(f.requests('/save-protocol-capability').length,1);
    f.respond(replay,committed(x.pending,{replayed:true}));await work;
    assert.equal(pending(f,channel),null);assert.deepEqual(content(f),edited);assert.equal(f.page._hasUnsavedChanges,true);
  });

  test(`[I05 I07 C04] ${channel} process restart restores frozen pending and confirms existing receipt without a POST`,async()=>{
    const first=fixture();const x=await unknown(first,channel);first.edit();first.page._checkpointDrawRecovery();
    const saved=recovery(first);const f=fixture({values:first.values});
    f.page._tryRestoreLocalDraft();f.modal(true);await flush();
    assert.equal(pending(f,channel).bodyText,x.pending.bodyText);assert.deepEqual(content(f),{state:saved.state,materials:saved.materials});
    const work=f.page.onRetryProtocolSave();await flush();
    f.respond('/save-requests/'+x.pending.operation+'/'+x.pending.requestId,committed(x.pending,{replayed:true,capacityAtCommit:{used:10,limit:10}}));await work;
    assert.equal(posts(f).length,0);assert.equal(pending(f,channel),null);assert.equal(f.page._hasUnsavedChanges,true);
  });
}

test('[I02 C03] same-key payload-conflict error cannot terminate original UNKNOWN',async()=>{
  const f=fixture();const x=await unknown(f);
  const work=f.page.onRetryProtocolSave();await flush();
  const lookup='/save-requests/'+x.pending.operation+'/'+x.pending.requestId;
  f.error(lookup,'NOT_FOUND',404,{errorKey:'NOT_FOUND'},404);await flush();
  f.error(x.route,'IDEMPOTENCY_PAYLOAD_CONFLICT',409,rejected(x.pending,'IDEMPOTENCY_PAYLOAD_CONFLICT',{payloadSha256:'f'.repeat(64)}));await work;
  assert.equal(pending(f).bodyText,x.pending.bodyText);assert.equal(pending(f).requestId,x.pending.requestId);
  assert.equal(f.requests('/box/create-v1','POST').length,2);assert.equal(f.state.randomCalls,1);
});

test('[B02 B04 C03] bound version rejection preserves edit baseline and does not GET or retry automatically',async()=>{
  const f=fixture();await savedBox(f);f.edit();const before=content(f);const x=await begin(f);
  f.error(x.request,'DRAWING_VERSION_CONFLICT',409,rejected(x.pending));await x.work;
  assert.equal(pending(f),null);assert.equal(f.page._boxDrawingRevision,'0');
  assert.deepEqual(content(f),before);assert.equal(f.page._hasUnsavedChanges,true);
  assert.equal(f.requests('/box/detail/7').length,0);assert.equal(f.requests(routes.update,'POST').length,1);
  assert.equal(f.page.data.showBoxSaveRecovery,true);
});

test('[I06 C03] terminal capacity rejection requires a new explicit save intent to obtain a new key',async()=>{
  const f=fixture();const x=await begin(f);f.error(x.request,'CAPACITY_FULL',409,rejected(x.pending,'CAPACITY_FULL'));await x.work;
  assert.equal(pending(f),null);assert.equal(f.page._hasUnsavedChanges,true);assert.equal(posts(f).length,1);
  const next=await begin(f);assert.notEqual(next.pending.requestId,x.pending.requestId);
  f.respond(next.request,committed(next.pending));await next.work;
});

test('[C03] truncated REJECTED error is not a terminal result',async()=>{
  const f=fixture(),x=await begin(f);const bad=rejected(x.pending);delete bad.terminal;
  f.error(x.request,'DRAWING_VERSION_CONFLICT',409,bad);await x.work;
  assert.equal(pending(f).requestId,x.pending.requestId);assert.equal(f.page._hasUnsavedChanges,true);
});

for(const state of ['DELETED','EXPIRED','MISSING']) {
  test(`[I13] historical ${state} receipt never rebinds or recreates a resource`,async()=>{
    const f=fixture(),x=await unknown(f),before=content(f);const work=f.page.onRetryProtocolSave();await flush();
    f.respond('/save-requests/'+x.pending.operation+'/'+x.pending.requestId,committed(x.pending,{replayed:true,currentResourceState:state}));await work;
    assert.equal(pending(f),null);assert.ok(!f.page._boxOwnedSaveId);assert.ok(!f.page.data.editingBoxId);
    assert.deepEqual(content(f),before);assert.equal(f.page._hasUnsavedChanges,true);assert.equal(posts(f).length,1);
  });
}

test('[C04 I15] owner switch cannot apply a late receipt or replay owner A under B',async()=>{
  const f=fixture(),x=await begin(f),backup=recovery(f);f.values.set('sessionId','SYNTHETIC_OWNER_B');
  f.respond(x.request,committed(x.pending));await x.work;
  assert.ok(!f.page._boxOwnedSaveId);assert.equal(pending(f).requestId,x.pending.requestId);
  assert.equal(recovery(f).provenance.protocolPending.box.requestId,backup.provenance.protocolPending.box.requestId);
  await f.page.onRetryProtocolSave();assert.equal(posts(f).length,1);
});

test('[C04] document generation guard ignores an old completion without clearing newer recovery',async()=>{
  const f=fixture(),x=await begin(f);
  f.page._drawDocumentGeneration=(f.page._drawDocumentGeneration || 0)+1;
  f.edit('#AAAAAA');const newer=content(f);f.page._checkpointDrawRecovery();
  f.respond(x.request,committed(x.pending));await x.work;
  assert.deepEqual(content(f),newer);assert.equal(pending(f).requestId,x.pending.requestId);
  assert.ok(!f.page._boxOwnedSaveId);assert.equal(f.page._hasUnsavedChanges,true);
});

for(const channel of ['box','draft']) {
  test(`[C05] ${channel} first-dispatch 401 clears only that new pending, retaining other UNKNOWN`,async()=>{
    const f=fixture(),other=channel==='box'?'draft':'box';const old=await unknown(f,other);
    const x=await begin(f,channel);f.respond(x.request,null,401);await x.work;
    assert.equal(pending(f,channel),null);assert.equal(pending(f,other).requestId,old.pending.requestId);
    assert.equal(f.page._hasUnsavedChanges,true);assert.ok(recovery(f));
  });
  test(`[C05] ${channel} lookup 401 after UNKNOWN cannot disprove the original commit`,async()=>{
    const f=fixture(),x=await unknown(f,channel);const work=invoke(f,channel);await flush();
    f.respond('/save-requests/'+x.pending.operation+'/'+x.pending.requestId,null,401);await work;
    assert.equal(pending(f,channel).requestId,x.pending.requestId);assert.equal(pending(f,channel).hadUnknown,true);
    assert.equal(posts(f).length,1);assert.ok(recovery(f));
  });
}

for(const kind of ['500','cancel']) {
  test(`[C05 C08] ${kind} keeps UNKNOWN and never falls back to a legacy create`,async()=>{
    const f=fixture(),x=await begin(f);
    if(kind==='500')f.error(x.request,'synthetic server failure',500,null,500);else f.reject(x.request,'request:fail abort');
    await x.work;assert.equal(pending(f).requestId,x.pending.requestId);assert.equal(pending(f).hadUnknown,true);
    assert.equal(f.requests('/box/save','POST').length,0);assert.equal(f.page._hasUnsavedChanges,true);
  });
}

test('[C06] legacy UNKNOWN containing only attemptId is not upgraded to a new request key',async()=>{
  const f=fixture();f.page._boxSaveUncertain=true;f.page._boxSaveAttemptId='legacy_only_attempt';f.page._checkpointDrawRecovery();
  await f.page._saveToBox('Legacy unknown');await flush();
  assert.equal(f.state.requests.length,0);assert.equal(f.state.randomCalls,0);
  assert.equal(recovery(f).provenance.boxSaveAttemptId,'legacy_only_attempt');assert.equal(f.page._hasUnsavedChanges,true);
});

test('[C07 B04] confirmed BOX without revision does not fetch a new version to authorize an old edit',async()=>{
  const f=fixture();f.page._boxOwnedSaveId='7';f.page.data.editingBoxId='7';f.edit();const before=content(f);
  await f.page._saveToBox('Legacy confirmed');await flush();
  assert.equal(f.state.requests.length,0);assert.equal(f.state.randomCalls,0);assert.deepEqual(content(f),before);
  assert.equal(f.page.data.showBoxSaveRecovery,true);
});

test('[B04 C07] real draw handoff keeps displayed revision with its grid until an overwrite',async()=>{
  const f=fixture();const cell={id:'A1',name:'A1',hex:'#123456',r:18,g:52,b:86};
  const handoff={gridSize:2,gridData:[[cell,-1],[cell,cell]],colorPalette:[cell],brand:'MARD',colorCount:1,editSourceType:'DRAW',boxId:'7',name:'Opened version 4',isEditRevision:false,drawingRevision:'4',rawMappedPixelData:JSON.stringify([[cell,{isExternal:true}],[cell,cell]])};
  f.storage.setJSON('synthetic_handoff',handoff);f.patternOp.claimHandoff('synthetic_handoff');
  f.page._loadDrawData('synthetic_handoff');
  assert.equal(f.page._boxDrawingRevision,'4');assert.equal(f.page._boxOwnedSaveId,'7');
  assert.equal(f.page._boxSavedPixelBaseline,handoff.rawMappedPixelData);
  assert.equal(f.page._pixelStore.getPixelHex(0,0),'#123456');
  f.edit('#123456');const x=await begin(f);
  assert.equal(x.route,routes.update);assert.equal(x.request.body.expectedDrawingRevision,'4');
  assert.equal(f.requests('/box/detail/7').length,0);
  f.error(x.request,'DRAWING_VERSION_CONFLICT',409,rejected(x.pending));await x.work;
  assert.equal(f.page._boxDrawingRevision,'4');assert.equal(f.page._hasUnsavedChanges,true);
});

for(const channel of ['box','draft']) {
  test(`[C09] ${channel} background requires explicit consent and remains in local recovery after cloud ACK`,async()=>{
    const f=fixture();Object.assign(f.page.data,{backgroundImage:'synthetic-local-background',backgroundImageWidth:20,backgroundImageHeight:10,backgroundScale:1});
    const work=invoke(f,channel);await flush();f.respond('/save-protocol-capability',CAP);await flush();
    assert.equal(posts(f).length,0);assert.match(f.state.modals.at(-1).content,/背景/);
    f.modal(true);await flush();const p=pending(f,channel),req=f.pending(routes[channel]);
    assert.equal(Object.hasOwn(req.body,'backgroundState'),false);f.respond(req,committed(p));await work;
    assert.equal(f.page.data.backgroundImage,'synthetic-local-background');assert.equal(f.page._hasUnsavedChanges,true);
    assert.equal(recovery(f).state.backgroundImage,'synthetic-local-background');
    assert.ok(f.state.toasts.some(t=>t.title.includes('背景仅保留本机')));
  });
}

test('[C09] declining cloud drawing-only consent keeps the background and sends zero POSTs',async()=>{
  const f=fixture();f.page.data.backgroundImage='synthetic-local-background';const work=invoke(f,'draft');
  await flush();f.respond('/save-protocol-capability',CAP);await flush();f.modal(false);await work;
  assert.equal(posts(f).length,0);assert.equal(pending(f,'draft'),null);assert.equal(f.page.data.backgroundImage,'synthetic-local-background');
});

test('[B01 B09] public BOX button with an existing source URL confirms update and never enters create capacity flow',async()=>{
  const f=fixture();await savedBox(f);f.page.data.editingSourceUrl='https://synthetic.invalid/original-preview.png';f.edit('#123456');
  await f.page.onSaveToBox();await flush();
  assert.equal(f.state.modals.at(-1).title,'更新当前图纸');
  assert.equal(f.requests('/privilege/check/pattern-box').length,0);
  f.modal(true);await flush();f.respond('/save-protocol-capability',CAP);await flush();
  const req=f.pending(routes.update),p=pending(f);
  assert.equal(req.body.id,'7');assert.equal(req.body.expectedDrawingRevision,'0');
  assert.equal(Object.hasOwn(req.body,'sourceUrl'),false);assert.equal(Object.hasOwn(req.body,'name'),false);
  f.respond(req,committed(p));await flush();assert.equal(f.page._flowBoardSaveBusy,false);
  assert.equal(f.page.data.editingSourceUrl,'https://synthetic.invalid/original-preview.png');
  assert.equal(f.requests(routes.box,'POST').length,1);assert.equal(f.requests(routes.update,'POST').length,1);
});

test('[B09] public BOX button treats a local display name change separately from drawing identity',async()=>{
  const f=fixture();await savedBox(f);const requests=f.state.requests.length,modals=f.state.modals.length;
  f.page.data.editingName='Only local display name changed';const check=f.page.onSaveToBox();await flush();
  f.respond('/box/detail/7',{id:'7',drawingRevision:'0'});await check;
  assert.equal(f.state.requests.length,requests+1);assert.equal(f.state.modals.length,modals);
  assert.equal(f.page._boxDrawingRevision,'0');assert.equal(f.page.data.editingName,'Only local display name changed');
});

for(const origin of [{editingTaskId:'8'},{editingHistoryId:'9'},{sourceRecordType:'AI'}]) {
  test(`[I18 B11] public new-draft action refuses retained provenance ${Object.keys(origin)[0]}`,async()=>{
    const f=fixture();Object.assign(f.page.data,origin);const before=content(f);
    await f.page.onSave();await flush();
    // The public name dialog is an actual page callback, not a direct save call.
    if(f.state.modals.length)f.modal(true,'Synthetic protected draft');await flush();
    const cap=f.state.requests.find(r=>!r.settled&&r.url.endsWith('/save-protocol-capability'));
    if(cap){f.respond(cap,CAP);await flush();}
    assert.equal(posts(f).length,0);assert.deepEqual(content(f),before);
    assert.equal(f.page._hasUnsavedChanges,true);assert.equal(pending(f,'draft'),null);
  });
}

test('[I18 B11] public BOX action cannot drop a retained task identity when building its normal payload',async()=>{
  const f=fixture();f.page.data.editingTaskId='8';const work=f.page.onSaveToBox();await flush();
  const capacity=f.state.requests.find(r=>!r.settled&&r.url.endsWith('/privilege/check/pattern-box'));
  if(capacity)f.respond(capacity,{canAdd:true,current:0,limit:10});await work;await flush();
  if(f.state.modals.length)f.modal(true,'Synthetic protected box');await flush();
  const cap=f.state.requests.find(r=>!r.settled&&r.url.endsWith('/save-protocol-capability'));
  if(cap){f.respond(cap,CAP);await flush();}
  assert.equal(posts(f).length,0);assert.equal(f.page.data.editingTaskId,'8');assert.equal(f.page._hasUnsavedChanges,true);
});

for(const origin of [{editingTaskId:'8'},{editingSourceUrl:'https://synthetic.invalid/original.png'}]) {
  test(`[I18 C04] actual recovery preserves ${Object.keys(origin)[0]} and cannot downgrade the resumed draft`,async()=>{
    const first=fixture();Object.assign(first.page.data,origin);assert.equal(first.page._checkpointDrawRecovery(),true);
    const saved=recovery(first);assert.equal(saved.provenance[Object.keys(origin)[0]],Object.values(origin)[0]);
    const f=fixture({values:first.values});f.page._tryRestoreLocalDraft();f.modal(true);await flush();
    assert.equal(f.page.data[Object.keys(origin)[0]],Object.values(origin)[0]);
    const work=f.page._saveDraft('Protected recovered draft','new');await flush();
    const cap=f.state.requests.find(r=>!r.settled&&r.url.endsWith('/save-protocol-capability'));
    if(cap)f.respond(cap,CAP);await flush();
    // Observe the bounded transport queue before waiting for the save promise.
    // A forbidden ordinary POST would otherwise wait forever for a fixture ACK
    // that this refusal scenario deliberately never supplies.
    assert.equal(posts(f).length,0,'recovered provenance must not dispatch an ordinary create');
    assert.equal(f.state.requests.filter(r=>!r.settled).length,0,'refusal must not leave an unhandled network request');
    await work;await flush();
    assert.equal(posts(f).length,0);assert.equal(f.page._hasUnsavedChanges,true);
  });
}

for(const field of ['hashVersion','protocol']) {
  test(`[C08 C04] actual restore and checkpoint retain an unsupported pending ${field} byte-for-byte`,async()=>{
    const first=fixture(),x=await unknown(first),saved=recovery(first),raw=saved.provenance.protocolPending.box;
    raw[field]=field==='hashVersion'?2:'FUTURE_PROTOCOL';
    first.values.set(first.page._recoveryStorageKey,clone(saved));
    const f=fixture({values:first.values});f.page._tryRestoreLocalDraft();f.modal(true);await flush();
    assert.equal(pending(f),null);assert.equal(f.page._boxSaveUncertain,true);
    assert.equal(f.page._checkpointDrawRecovery(),true);
    assert.deepEqual(recovery(f).provenance.protocolPending.box,raw,'unsupported command remains available for a compatible client');
    await f.page.onSaveToBox();await flush();assert.equal(posts(f).length,0);assert.equal(f.state.randomCalls,0);
    assert.equal(recovery(f).provenance.protocolPending.box.requestId,x.pending.requestId);
  });
}

for(const ackId of [31,99]) {
  test(`[M03 C03] public existing-draft overwrite retains R2 route and ${ackId===31?'accepts matching':'rejects wrong'} receipt ID`,async()=>{
    const f=fixture();await f.loadDraft(31);f.edit('#123456');const before=content(f);
    await f.page.onSave();await flush();const sheet=f.state.sheets.at(-1);
    assert.deepEqual(clone(sheet.itemList),['覆盖原草稿','另存新草稿']);
    sheet.success({tapIndex:0});if(sheet.complete)sheet.complete();await flush();
    const req=f.pending('/draft/save');assert.equal(req.body.id,'31');assert.equal(req.body.expectedDraftWriteToken,'a'.repeat(64));assert.equal(f.requests('/draft/create-v1').length,0);
    assert.equal(f.requests('/save-protocol-capability').length,0);f.respond(req,{id:ackId,draftWriteToken:'b'.repeat(64)});await flush();
    assert.equal(String(f.page.data.editingDraftId),'31');assert.deepEqual(content(f),before);
    assert.equal(f.page._hasUnsavedChanges,ackId!==31);
  });
}

test('[C03 C07] unsafe numeric BOX handoff cannot grant overwrite authority after display load',async()=>{
  const f=fixture();const cell={id:'A1',name:'A1',hex:'#123456',r:18,g:52,b:86};
  const handoff={gridSize:1,gridData:[[cell]],colorPalette:[cell],brand:'MARD',colorCount:1,editSourceType:'DRAW',boxId:9007199254740992,name:'Unsafe numeric ID',isEditRevision:false,drawingRevision:'2',rawMappedPixelData:JSON.stringify([[cell]])};
  f.storage.setJSON('unsafe_handoff',handoff);f.patternOp.claimHandoff('unsafe_handoff');f.page._loadDrawData('unsafe_handoff');
  assert.ok(!f.page._boxOwnedSaveId);assert.equal(f.page._boxDrawingRevision,null);
  f.edit('#123456');await f.page._saveToBox('Cannot overwrite an imprecise ID');await flush();
  assert.equal(posts(f).length,0);assert.equal(f.requests('/save-protocol-capability').length,0);
});

for(const channel of ['box','draft']) {
  test(`[IDENTITY-13] ${channel} POST, lookup and replay all carry the original pending identity`,async()=>{
    const f=fixture(),x=await unknown(f,channel);
    assert.equal(x.request.header['X-Account-Identity'],IDENTITY_A);
    assert.equal(x.pending.accountIdentity,IDENTITY_A);assert.equal(x.pending.version,2);
    const work=f.page.onRetryProtocolSave();await flush();
    const lookup=f.pending('/save-requests/'+x.pending.operation+'/'+x.pending.requestId);
    assert.equal(lookup.header['X-Account-Identity'],IDENTITY_A);
    f.error(lookup,'NOT_FOUND',404,{errorKey:'NOT_FOUND'},404);await flush();
    const replay=f.pending(x.route);assert.equal(replay.header['X-Account-Identity'],IDENTITY_A);
    assert.deepEqual(replay.body,x.request.body);f.respond(replay,committed(x.pending));await work;
  });

  test(`[IDENTITY-14] ${channel} same user ID recreated with new identity cannot restore or send old pending`,async()=>{
    const first=fixture(),x=await unknown(first,channel),saved=recovery(first);
    const f=fixture({values:first.values,userId:101,accountIdentity:IDENTITY_B,session:'SYNTHETIC_RECREATED_LOGIN'});
    assert.equal(f.page._recoveryStorageKey,OWNER_B);
    const before=content(f);f.page._tryRestoreLocalDraft();await flush();
    assert.equal(f.state.modals.length,0);assert.equal(pending(f,channel),null);
    await f.page.onRetryProtocolSave();await flush();
    assert.equal(f.state.requests.length,0);assert.equal(f.state.randomCalls,0);
    assert.deepEqual(content(f),before);assert.deepEqual(f.values.get(OWNER_A),saved);
    assert.equal(f.values.get(OWNER_A).provenance.protocolPending[channel].requestId,x.pending.requestId);
  });

  test(`[IDENTITY-15] ${channel} refreshed token for the same identity restores and confirms the existing request`,async()=>{
    const first=fixture(),x=await unknown(first,channel);
    const f=fixture({values:first.values,session:'SYNTHETIC_REFRESHED_TOKEN',accountIdentity:IDENTITY_A});
    assert.equal(f.page._recoveryStorageKey,OWNER_A);
    f.page._tryRestoreLocalDraft();f.modal(true);await flush();
    assert.equal(pending(f,channel).bodyText,x.pending.bodyText);
    const work=f.page.onRetryProtocolSave();await flush();
    const req=f.pending('/save-requests/'+x.pending.operation+'/'+x.pending.requestId);
    assert.equal(req.header['X-Account-Identity'],IDENTITY_A);assert.equal(req.header['X-Session-Id'],'SYNTHETIC_REFRESHED_TOKEN');
    f.respond(req,committed(x.pending,{replayed:true}));await work;
    assert.equal(posts(f).length,0);assert.equal(pending(f,channel),null);
  });

  test(`[IDENTITY-16] ${channel} late ACK after same-token identity replacement cannot mark saved`,async()=>{
    const f=fixture(),x=await begin(f,channel),saved=recovery(f),before=content(f);
    f.identity.acceptProfile({id:101,accountIdentity:IDENTITY_B},f.values.get('sessionId'));
    f.respond(x.request,committed(x.pending));await x.work;
    assert.deepEqual(content(f),before);assert.equal(f.page._hasUnsavedChanges,true);
    assert.ok(!f.page._boxOwnedSaveId);assert.ok(!f.page.data.editingDraftId);
    assert.deepEqual(f.values.get(OWNER_A),saved);assert.equal(f.values.has(OWNER_B),false);
    assert.equal(f.state.toasts.some(t=>/^已保存/.test(t.title)),false);
    await f.page.onRetryProtocolSave();await flush();assert.equal(posts(f).length,1);
  });

  for(const accountIdentity of [undefined,IDENTITY_B]) {
    test(`[IDENTITY-17] ${channel} ACK identity ${accountIdentity?'mismatch':'missing'} leaves pending and canvas dirty`,async()=>{
      const f=fixture(),x=await begin(f,channel),before=content(f);
      f.respond(x.request,committed(x.pending,{accountIdentity}));await x.work;
      assert.equal(pending(f,channel).requestId,x.pending.requestId);assert.deepEqual(content(f),before);
      assert.equal(f.page._hasUnsavedChanges,true);assert.ok(!f.page._boxOwnedSaveId);assert.ok(!f.page.data.editingDraftId);
      assert.equal(f.state.toasts.some(t=>/^已保存/.test(t.title)),false);
    });
  }

  for(const missing of ['guest','noIdentity']) {
    test(`[IDENTITY-18] ${channel} ${missing} cannot create a safe save and retains canvas`,async()=>{
      const f=fixture({[missing]:true}),before=content(f);f.page._checkpointDrawRecovery();
      const work=invoke(f,channel);await flush();
      const cap=f.state.requests.find(r=>!r.settled&&r.url.endsWith('/save-protocol-capability'));
      if(cap){f.respond(cap,CAP);await flush();}
      assert.equal(posts(f).length,0);assert.equal(f.state.requests.filter(r=>!r.settled).length,0);
      await work;assert.equal(pending(f,channel),null);assert.deepEqual(content(f),before);
      assert.equal(f.page._hasUnsavedChanges,true);if(missing==='guest')assert.ok(recovery(f));
      assert.equal(f.state.toasts.some(t=>/^已保存/.test(t.title)),false);
    });
  }

  test(`[SOURCE-02] ${channel} ordinary create without a source record preserves URL/pixels/recovery and explains the restriction`,async()=>{
    const f=fixture(),url='https://synthetic.invalid/original.png?synthetic=a%2Bb';
    f.page.data.editingSourceUrl=url;const before=content(f);f.page._checkpointDrawRecovery();
    const work=invoke(f,channel);await flush();
    const cap=f.state.requests.find(r=>!r.settled&&r.url.endsWith('/save-protocol-capability'));
    if(cap){f.respond(cap,CAP);await flush();}
    assert.equal(posts(f).length,0);assert.equal(f.state.requests.filter(r=>!r.settled).length,0);
    await work;assert.deepEqual(content(f),before);assert.equal(f.page.data.editingSourceUrl,url);
    assert.equal(recovery(f).provenance.editingSourceUrl,url);assert.deepEqual(recovery(f).state,before.state);
    assert.equal(pending(f,channel),null);assert.equal(f.page._hasUnsavedChanges,true);
    assert.match(f.page.data.boxSaveMessage,/来源记录/);assert.match(f.page.data.boxSaveMessage,/保留/);
    assert.match(f.page.data.boxSaveMessage,/历史|草稿/);assert.equal(f.page.data.showBoxSaveRecovery,true);
    assert.equal(f.state.toasts.some(t=>/^已保存/.test(t.title)),false);
  });
}

test('[IDENTITY-19] id-only recovery remains in place and is never offered as current identity work',async()=>{
  const first=fixture(),x=await unknown(first),saved=recovery(first),legacyKey='draw_local_recovery_v2_user_101';
  const legacy=clone(saved);legacy.provenance.protocolPending.box.version=1;
  legacy.provenance.protocolPending.box.ownerKey=legacyKey;delete legacy.provenance.protocolPending.box.accountIdentity;
  const values=new Map([[legacyKey,legacy]]),f=fixture({values});
  const work=f.page._loadScopedRecoveryKey();f.respond('/user/profile',{id:101,accountIdentity:IDENTITY_A});await work;
  f.page._tryRestoreLocalDraft();await flush();
  assert.equal(f.page._recoveryStorageKey,OWNER_A);assert.equal(pending(f),null);assert.equal(f.state.modals.length,0);
  assert.deepEqual(f.values.get(legacyKey),legacy);assert.equal(f.values.has(OWNER_A),false);
  assert.match(f.page.data.localRecoveryNotice,/旧|隔离/);assert.equal(posts(f).length,0);
  assert.equal(f.state.writes.some(w=>w.key===legacyKey),false);
  assert.equal(f.values.get(legacyKey).provenance.protocolPending.box.requestId,x.pending.requestId);
});

test('drawing rejects a first malformed command, preserves pixels and can submit a corrected command',async()=>{
  const f=fixture(),x=await begin(f),before=content(f);
  f.error(x.request,'INVALID_REQUEST',400,{errorKey:'INVALID_REQUEST',terminal:false},400);await x.work;
  assert.equal(pending(f),null);assert.deepEqual(content(f),before);assert.ok(recovery(f));
  f.edit('#123456');const y=await begin(f);assert.notEqual(y.pending.requestId,x.pending.requestId);
  f.respond(y.request,committed(y.pending));await y.work;assert.equal(f.page.data.editingBoxId,'7');
});
for(const channel of ['box','draft']) for(const revision of ['2',undefined]) {
  test('a '+channel+' historical ACK with current revision '+revision+' leaves the local drawing intact',async()=>{
    const f=fixture(),x=await unknown(f,channel),before=content(f);
    const work=f.page.onRetryProtocolSave();await flush();
    f.respond('/save-requests/'+x.pending.operation+'/'+x.pending.requestId,committed(x.pending,{
      replayed:true,currentDrawingRevision:revision,currentDraftWriteRevision:revision}));
    await work;assert.equal(pending(f,channel),null);assert.deepEqual(content(f),before);
    assert.equal(f.page._hasUnsavedChanges,true);assert.ok(recovery(f));assert.match(f.page.data.boxSaveMessage,/云端版本/);
    assert.equal(f.state.toasts.some(t=>/^已保存/.test(t.title)),false);
    assert.equal(posts(f).length,1);
    if(channel==='box') assert.equal(f.page._boxDrawingRevision,null);
    else assert.equal(f.page._draftWriteToken,null);
  });
}
test('a changed cloud revision requires explicit save-as, even for unchanged local pixels',async()=>{
  const f=fixture();await savedBox(f);f.state.toasts.length=0;
  const check=f.page.onSaveToBox();await flush();f.respond('/box/detail/7',{id:'7',drawingRevision:'1'});await check;
  assert.equal(f.page.data.canSaveBoxCopy,true);assert.equal(f.state.toasts.length,0);assert.equal(posts(f).length,1);
  f.page.onBoxRecoveryCopy();f.modal(true,'explicit copy');await flush();
  f.respond('/save-protocol-capability',CAP);await flush();
  const req=f.pending(routes.box);assert.equal(req.body.id,undefined);assert.equal(req.body.draftId,null);
  f.respond(req,committed(pending(f),{id:'8'}));await flush();
  assert.equal(f.page.data.editingBoxId,'8');assert.equal(f.requests(routes.update,'POST').length,0);
});

test('opening a linked draft without a drawing receipt offers only explicit copy and never updates its source',async()=>{
  const f=fixture();
  f.page.setData({editingDraftId:'13',editingBoxId:'7',source:'draft'});
  await f.page.onSaveToBox();await flush();
  assert.equal(f.page.data.canSaveBoxCopy,true);
  assert.match(f.page.data.boxSaveMessage,/另存新图纸/);
  assert.equal(posts(f).length,0);
  f.page.onBoxRecoveryCopy();f.modal(true,'separate');await flush();
  f.respond('/save-protocol-capability',CAP);await flush();
  const req=f.pending(routes.box);assert.equal(req.body.id,undefined);assert.equal(req.body.draftId,null);
  f.respond(req,committed(pending(f),{id:'8'}));await flush();
  assert.equal(f.page.data.editingBoxId,'8');assert.equal(f.requests(routes.update,'POST').length,0);
  const protectedDraft=fixture();
  protectedDraft.page.setData({editingDraftId:'13',editingBoxId:'7',editingSourceUrl:'https://source.example.test/reference.png'});
  await protectedDraft.page.onSaveToBox();await flush();
  assert.equal(protectedDraft.page.data.canSaveBoxCopy,false);
  protectedDraft.page.onBoxRecoveryCopy();assert.equal(posts(protectedDraft).length,0);
});
