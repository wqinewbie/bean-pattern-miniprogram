'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,flush,clone,IDENTITY_A,IDENTITY_B,OWNER_A,OWNER_B,IDENTITY_CAP,unboundCapabilities}=require('./protocol-harness.cjs');
// Real shared result-save helper; no result-page UI/native renderer is tested.
// Network callbacks are synthetic; no server or database claim follows.
const CAP={...IDENTITY_CAP,enabled:true,requestHashVersion:1,protocols:['BOX_CREATE_V1']};
const owner=OWNER_A,slot=owner+'_result_save_protocol_v1';
function setup(options={}) {
  const f=fixture(options),helper=f.load('utils/save-protocol-storage.js');
  let current=true;
  return {...f,run:(payload,identity)=>helper.saveResult(f.page._ownedRequest,f.page._recoveryStorageKey,payload || f.page._buildBoxSavePayload('Synthetic result'),f.wx,()=>current && f.patternOp.current(f.page),identity),leave:()=>{current=false;}};
}
function receipt(p,patch={}) {return {accountIdentity:p.accountIdentity,protocol:p.protocol,operation:p.operation,requestId:p.requestId,hashVersion:1,payloadSha256:p.payloadSha256,terminal:true,outcome:'COMMITTED',resourceType:'BOX',id:'7',committedDrawingRevision:'0',committedAt:'2026-10-16T00:00:00Z',currentResourceState:'AVAILABLE',currentDrawingRevision:'0',...patch};}
async function begin(f,identity) {const work=f.run(undefined,identity);await flush();f.respond('/save-protocol-capability',CAP);await flush();return {work,req:f.pending('/box/create-v1'),p:clone(f.values.get(slot))};}

for(const [label,capability] of unboundCapabilities(CAP)) {
  test(`[CAP-03] result helper ${label} never sends a create or claims success`,async()=>{
    const f=setup(),before=clone(f.page._buildBoxSavePayload('Synthetic result'));
    const work=f.run(before);await flush();f.respond('/save-protocol-capability',capability);
    await assert.rejects(work,/安全保存/);
    assert.equal(f.requests('/box/create-v1','POST').length,0);assert.equal(f.values.has(slot),false);assert.equal(f.state.randomCalls,0);
    assert.deepEqual(clone(f.page._buildBoxSavePayload('Synthetic result')),before);assert.equal(f.page._hasUnsavedChanges,true);
  });
}

test('[C01 I01] shared result helper persists before POST and accepts only the same slot receipt',async()=>{
  const f=setup(),x=await begin(f);
  assert.equal(x.p.bodyText,JSON.stringify(x.req.body));assert.equal(x.p.hadUnknown,true);
  const dispatch=f.state.events.findIndex(e=>e.type==='request'&&e.method==='POST');
  assert.ok(f.state.events.slice(0,dispatch).some(e=>e.type==='write'&&e.key===slot));
  f.respond(x.req,receipt(x.p));const result=await x.work;
  assert.equal(result.id,'7');assert.equal(result.protocolSnapshotMatches,true);assert.equal(f.values.has(slot),false);
});

test('[I07 I10 C02] shared result UNKNOWN replays frozen A while new image B is not marked matched',async()=>{
  const f=setup(),x=await begin(f);f.reject(x.req);await assert.rejects(x.work);
  f.edit('#123456');const work=f.run();await flush();
  f.error('/save-requests/'+x.p.operation+'/'+x.p.requestId,'NOT_FOUND',404,{errorKey:'NOT_FOUND'},404);await flush();
  const req=f.pending('/box/create-v1');assert.deepEqual(req.body,x.req.body);
  assert.equal(f.state.randomCalls,1);f.respond(req,receipt(x.p,{replayed:true}));
  const result=await work;assert.equal(result.protocolSnapshotMatches,false);assert.equal(result.id,'7');
});

test('[C04] shared result late ACK after leaving preserves the original pending slot',async()=>{
  const f=setup(),x=await begin(f);f.leave();f.respond(x.req,receipt(x.p));
  await assert.rejects(x.work,/OPERATION_CANCELLED/);assert.equal(f.values.get(slot).requestId,x.p.requestId);
});

test('[C05] shared result first 401 clears the new slot but UNKNOWN lookup 401 retains it',async()=>{
  const a=setup(),first=await begin(a);a.respond(first.req,null,401);await assert.rejects(first.work);assert.equal(a.values.has(slot),false);
  const f=setup(),x=await begin(f);f.reject(x.req);await assert.rejects(x.work);
  const work=f.run();await flush();f.respond('/save-requests/'+x.p.operation+'/'+x.p.requestId,null,401);await assert.rejects(work);
  assert.equal(f.values.get(slot).requestId,x.p.requestId);assert.equal(f.requests('/box/create-v1','POST').length,1);
});

test('[C06 C08] shared result corrupted/legacy stored request cannot be replaced with a new key',async()=>{
  const f=setup();f.values.set(slot,{attemptId:'legacy_unknown'});
  await assert.rejects(f.run(),/不会另建请求/);assert.equal(f.state.requests.length,0);assert.equal(f.state.randomCalls,0);
  assert.deepEqual(f.values.get(slot),{attemptId:'legacy_unknown'});
});

test('[I13] shared result historical deletion never recreates or claims current availability',async()=>{
  const f=setup(),x=await begin(f);f.reject(x.req);await assert.rejects(x.work);
  const work=f.run();await flush();f.respond('/save-requests/'+x.p.operation+'/'+x.p.requestId,receipt(x.p,{replayed:true,currentResourceState:'DELETED'}));
  await assert.rejects(work,/不会自动重建/);assert.equal(f.values.has(slot),false);assert.equal(f.requests('/box/create-v1','POST').length,1);
});

test('[C01] shared result silent storage rejection prevents dispatch',async()=>{
  const f=setup();f.state.discardWrites=true;const work=f.run();await flush();f.respond('/save-protocol-capability',CAP);
  await assert.rejects(work,/本机请求备份未成功/);assert.equal(f.requests('/box/create-v1','POST').length,0);
});

test('[I18] unsupported non-empty source URL is refused before ordinary result dispatch',async()=>{
  const f=setup(),payload=f.page._buildBoxSavePayload('Synthetic result');payload.sourceUrl='https://synthetic.invalid/input.png';
  await assert.rejects(f.run(payload),e=>e.code==='SOURCE_URL_NOT_SUPPORTED');
  assert.equal(f.state.requests.length,0);assert.equal(f.values.has(slot),false);
});

for(const identity of ['synthetic-document-A','synthetic-document-B',undefined]) {
  test(`[C04 C02] same-payload result replay binds only the original document identity: ${identity || 'missing'}`,async()=>{
    const f=setup(),x=await begin(f,'synthetic-document-A');f.reject(x.req);await assert.rejects(x.work);
    assert.equal(x.p.context.documentIdentity,'synthetic-document-A');
    const work=f.run(undefined,identity);await flush();
    f.respond('/save-requests/'+x.p.operation+'/'+x.p.requestId,receipt(x.p,{replayed:true}));
    const result=await work;assert.equal(result.protocolSnapshotMatches,identity==='synthetic-document-A');
    assert.equal(result.id,'7');assert.equal(f.requests('/box/create-v1','POST').length,1);assert.equal(f.state.randomCalls,1);
  });
}

test('[IDENTITY-20] result helper freezes account identity for initial POST and lookup',async()=>{
  const f=setup(),x=await begin(f);
  assert.equal(x.req.header['X-Account-Identity'],IDENTITY_A);assert.equal(x.p.accountIdentity,IDENTITY_A);
  f.reject(x.req);await assert.rejects(x.work);
  const work=f.run();await flush();const lookup=f.pending('/save-requests/'+x.p.operation+'/'+x.p.requestId);
  assert.equal(lookup.header['X-Account-Identity'],IDENTITY_A);
  f.respond(lookup,receipt(x.p,{replayed:true}));assert.equal((await work).id,'7');
});

test('[IDENTITY-21] result helper restores original request with refreshed token and same identity',async()=>{
  const a=setup(),x=await begin(a,'same-document');a.reject(x.req);await assert.rejects(x.work);
  const f=setup({values:a.values,session:'SYNTHETIC_REFRESHED_TOKEN'}),work=f.run(undefined,'same-document');
  await flush();const req=f.pending('/save-requests/'+x.p.operation+'/'+x.p.requestId);
  assert.equal(req.header['X-Session-Id'],'SYNTHETIC_REFRESHED_TOKEN');assert.equal(req.header['X-Account-Identity'],IDENTITY_A);
  f.respond(req,receipt(x.p,{replayed:true}));const result=await work;
  assert.equal(result.protocolSnapshotMatches,true);assert.equal(f.requests('/box/create-v1','POST').length,0);assert.equal(f.values.has(slot),false);
});

test('[IDENTITY-22] result helper under recreated identity never consumes old identity slot',async()=>{
  const a=setup(),x=await begin(a);a.reject(x.req);await assert.rejects(x.work);const old=clone(a.values.get(slot));
  const f=setup({values:a.values,session:'SYNTHETIC_RECREATED_LOGIN',accountIdentity:IDENTITY_B});
  const work=f.run();await flush();
  assert.equal(f.state.requests.some(r=>r.url.includes('/save-requests/')),false);
  f.respond('/save-protocol-capability',CAP);await flush();
  const req=f.pending('/box/create-v1'),newSlot=OWNER_B+'_result_save_protocol_v1';
  assert.equal(req.header['X-Account-Identity'],IDENTITY_B);assert.equal(f.values.get(newSlot).accountIdentity,IDENTITY_B);
  assert.deepEqual(f.values.get(slot),old);f.reject(req);await assert.rejects(work);
  assert.deepEqual(f.values.get(slot),old);
});

test('[IDENTITY-23] result late ACK after same-token identity replacement cannot clear the old slot',async()=>{
  const f=setup(),x=await begin(f),old=clone(f.values.get(slot));
  f.identity.acceptProfile({id:101,accountIdentity:IDENTITY_B},f.values.get('sessionId'));
  f.respond(x.req,receipt(x.p));await assert.rejects(x.work);
  assert.deepEqual(f.values.get(slot),old);assert.equal(f.values.has(OWNER_B+'_result_save_protocol_v1'),false);
});

for(const accountIdentity of [undefined,IDENTITY_B]) {
  test(`[IDENTITY-24] result receipt with ${accountIdentity?'wrong':'missing'} identity cannot report success`,async()=>{
    const f=setup(),x=await begin(f);f.respond(x.req,receipt(x.p,{accountIdentity}));
    await assert.rejects(x.work,/回执/);assert.equal(f.values.get(slot).requestId,x.p.requestId);
  });
}

for(const source of ['history','draft']) {
  test(`[SOURCE-03] actual result Page retains ${source} dedicated route when source URL is present`,async()=>{
    const f=fixture(),p=f.result(),field=source+'Id';
    Object.assign(p.data,{[field]:'31',sourceUrl:'https://synthetic.invalid/source.png',originalUrl:'https://synthetic.invalid/original.png'});
    p._trustedDraftToken='a'.repeat(64);
    const before=clone(p.data),work=p.onSaveToMyPatterns();await flush();
    f.respond('/user/profile',{id:101,accountIdentity:IDENTITY_A});await flush();
    f.respond('/save-protocol-capability',{...CAP,protocols:['BOX_TRUSTED_CREATE_V1']});await flush();
    const req=f.pending('/box/trusted-create-v1');assert.equal(req.body.source.id,'31');assert.equal(req.body.source.type,source.toUpperCase());
    assert.equal(f.requests('/box/create-v1','POST').length,0);
    f.respond(req,receipt(f.values.get(slot)));await work;
    assert.equal(String(p.data.boxId),'7');assert.equal(p.data.sourceUrl,before.sourceUrl);assert.equal(p.data.originalUrl,before.originalUrl);
    assert.deepEqual(clone(p.data.mappedPixelData),before.mappedPixelData);
    assert.equal(f.state.requests.filter(r=>r.method==='POST').length,1);
  });
}

for(const field of ['sourceUrl','originalUrl']) {
  test(`[SOURCE-04] actual result Page preserves ${field} and drawing on refused ordinary create`,async()=>{
    const f=fixture(),p=f.result(),url='https://synthetic.invalid/original.png?synthetic=a%2Bb';
    p.data[field]=url;const before=clone(p.data),work=p.onSaveToMyPatterns();await flush();
    const profileRequest=f.state.requests.find(r=>!r.settled&&r.url.endsWith('/user/profile'));
    if(profileRequest){f.respond(profileRequest,{id:101,accountIdentity:IDENTITY_A});await flush();}
    assert.equal(f.state.requests.filter(r=>r.method==='POST').length,0);
    assert.equal(f.state.requests.filter(r=>!r.settled).length,0);await work;
    assert.equal(p.data[field],url);assert.deepEqual(clone(p.data.mappedPixelData),before.mappedPixelData);
    assert.deepEqual(clone(p.data.gridData),before.gridData);assert.ok(!p.data.boxId);assert.equal(p.data.isSaved,false);
    assert.match(p.data.flowSaveError,/来源记录/);assert.match(p.data.flowSaveError,/保留/);assert.match(p.data.flowSaveError,/历史|草稿/);
    assert.equal(f.values.has(slot),false);assert.equal(f.state.toasts.some(t=>/^已保存/.test(t.title)),false);
  });
}

test('[SOURCE-05] actual result-to-draw handoff preserves source URL and mapped pixels',()=>{
  const f=fixture(),p=f.result(),url='https://synthetic.invalid/original.png?synthetic=a%2Bb';
  p.data.originalUrl=url;p.handleToggleEditMode();
  const route=f.state.routes.at(-1);assert.match(route,/source=result&storageKey=/);
  const key=route.split('storageKey=')[1],handoff=f.storage.getJSON(key,null);
  assert.equal(handoff.sourceUrl,url);assert.deepEqual(clone(handoff.gridData),clone(p.data.gridData));
  f.page._loadDrawData(key);assert.equal(f.page.data.editingSourceUrl,url);
  assert.equal(f.page._pixelStore.getPixelHex(0,0),'#123456');
  assert.equal(f.page._checkpointDrawRecovery(),true);
  assert.equal(f.storage.get(f.page._recoveryStorageKey,null).provenance.editingSourceUrl,url);
});

// Labels describe synthetic unverified local metadata. There is deliberately
// no server response attesting that these IDs exist, belong to this account or
// remain available: generic handoff must not promote any of them to authority.
for(const field of ['historyId','boxId','taskId']) {
  for(const [status,id] of [['stale','31'],['deleted','32'],['forged','999999']]) {
    test(`[SOURCE-06] unverified ${status} ${field} cannot strip URL through result edit and ordinary save`,async()=>{
      const f=fixture(),p=f.result(),url='https://synthetic.invalid/source.png?synthetic=a%2Bb';
      Object.assign(p.data,{[field]:id,sourceUrl:url,originalUrl:'https://synthetic.invalid/other-original.png',currentPreviewUrl:'https://synthetic.invalid/other-preview.png'});
      const before=clone(p.data);p.handleToggleEditMode();
      const route=f.state.routes.at(-1);assert.match(route,/source=result&storageKey=/);
      const key=route.split('storageKey=')[1],handoff=f.storage.getJSON(key,null);
      assert.equal(handoff.sourceUrl,url,'a local record ID is not source verification');
      assert.deepEqual(clone(handoff.gridData),before.gridData);
      assert.deepEqual(clone(handoff.colorPalette),before.colorPalette);
      assert.equal(f.state.requests.length,0,'edit handoff is not a server verification operation');
      f.page._loadDrawData(key);assert.equal(f.page.data.editingSourceUrl,url);
      assert.ok(!f.page._boxOwnedSaveId);assert.equal(f.page._boxDrawingRevision,null);
      // Imported pixels establish a local baseline, not a cloud-save receipt.
      // Verify refusal in that unedited state before producing a real stroke.
      assert.equal(f.page._hasUnsavedChanges,false);
      const loadedPixels=JSON.stringify(f.page._buildBoxSavePayload('Synthetic unverified source').mappedPixelData);
      for(const channel of ['box','draft']) {
        const work=channel==='box'?f.page._saveToBox('Synthetic loaded source'):f.page._saveDraft('Synthetic loaded source','new');
        await flush();
        const capability=f.state.requests.find(r=>!r.settled&&r.url.endsWith('/save-protocol-capability'));
        if(capability){f.respond(capability,{...CAP,protocols:['BOX_CREATE_V1','DRAFT_CREATE_V1','DRAWING_UPDATE_V2']});await flush();}
        assert.equal(f.state.requests.filter(r=>r.method==='POST').length,0);
        assert.equal(f.state.requests.filter(r=>!r.settled).length,0);await work;
        assert.equal(f.page._protocolPendingFor(channel),null);assert.equal(f.page._hasUnsavedChanges,false,'refusal preserves the unedited baseline state');
        assert.ok(!f.page._boxOwnedSaveId);assert.ok(!f.page._protocolBoxReceipt);assert.ok(!f.page.data.editingDraftId);
        assert.equal(f.page.data.editingSourceUrl,url);assert.equal(JSON.stringify(f.page._buildBoxSavePayload('Synthetic unverified source').mappedPixelData),loadedPixels);
        assert.match(f.page.data.boxSaveMessage,/来源记录/);assert.equal(f.state.toasts.some(t=>/^已保存/.test(t.title)),false);
        assert.equal(f.storage.get(f.page._recoveryStorageKey,null).provenance.editingSourceUrl,url);
      }
      // Actual Page painting and HistoryManager set the dirty flag. The test
      // must not manufacture dirty=true independently of an edited pixel.
      assert.equal(f.page._pixelStore.getPixelHex(0,1),'','PixelStore represents an empty pixel as an empty string');
      Object.assign(f.page.data,{tool:'pen',activeLayer:'pattern',currentColor:'#123456',brushSize:1,symmetry:false});
      f.page._beginStrokeUndo();
      f.page._paintPixel(0,1,{skipRender:true,skipStats:true});
      f.page._endStrokeUndo();
      assert.equal(f.page._pixelStore.getPixelHex(0,1),'#123456');
      assert.equal(f.page._hasUnsavedChanges,true,'a real stroke creates unsaved edits before either save');
      const pixels=JSON.stringify(f.page._buildBoxSavePayload('Synthetic unverified source').mappedPixelData);
      assert.notEqual(pixels,loadedPixels,'the saved subject is now the edited grid');
      for(const channel of ['box','draft']) {
        const work=channel==='box'?f.page._saveToBox('Synthetic source retained'):f.page._saveDraft('Synthetic source retained','new');
        await flush();
        const capability=f.state.requests.find(r=>!r.settled&&r.url.endsWith('/save-protocol-capability'));
        if(capability){f.respond(capability,{...CAP,protocols:['BOX_CREATE_V1','DRAFT_CREATE_V1','DRAWING_UPDATE_V2']});await flush();}
        assert.equal(f.state.requests.filter(r=>r.method==='POST').length,0);
        assert.equal(f.state.requests.filter(r=>!r.settled).length,0);await work;
        assert.equal(f.page._protocolPendingFor(channel),null);assert.equal(f.page._hasUnsavedChanges,true);
        assert.equal(f.page.data.editingSourceUrl,url);assert.equal(JSON.stringify(f.page._buildBoxSavePayload('Synthetic unverified source').mappedPixelData),pixels);
        assert.match(f.page.data.boxSaveMessage,/来源记录/);assert.match(f.page.data.boxSaveMessage,/保留/);
      }
      const stored=f.storage.get(f.page._recoveryStorageKey,null);
      assert.equal(stored.provenance.editingSourceUrl,url);assert.ok(stored.state);
      assert.equal(f.state.toasts.some(t=>/^已保存/.test(t.title)),false);
      assert.equal(p.data.sourceUrl,before.sourceUrl);assert.deepEqual(clone(p.data.mappedPixelData),before.mappedPixelData);
    });
  }
}

for(const field of ['draftId','sourceBoxId']) {
  test(`[SOURCE-07] generic handoff does not treat unverified ${field} as permission to remove URL`,()=>{
    const f=fixture(),guard=f.load('utils/pattern-edit-guard.js'),cell={id:'A1',hex:'#123456',r:18,g:52,b:86};
    const input={gridData:[[cell,-1]],colorPalette:[cell],brand:'MARD',colorCount:1,[field]:'999999',sourceUrl:'https://synthetic.invalid/source.png?synthetic=a%2Bb'};
    const before=clone(input),handoff=guard.revisionHandoff(input);
    assert.equal(handoff.sourceUrl,before.sourceUrl);assert.deepEqual(clone(handoff.gridData),before.gridData);
    assert.deepEqual(clone(handoff.colorPalette),before.colorPalette);assert.deepEqual(clone(input),before);
    assert.equal(f.state.requests.length,0);
  });
}

for(const [label,urls,expected] of [
  ['sourceUrl first',{sourceUrl:'https://synthetic.invalid/source.png',originalUrl:'https://synthetic.invalid/original.png',currentPreviewUrl:'https://synthetic.invalid/preview.png'},'https://synthetic.invalid/source.png'],
  ['original fallback',{sourceUrl:'',originalUrl:'https://synthetic.invalid/original.png',currentPreviewUrl:'https://synthetic.invalid/preview.png'},'https://synthetic.invalid/original.png'],
  ['preview fallback',{sourceUrl:'',originalUrl:'',currentPreviewUrl:'https://synthetic.invalid/preview.png'},'https://synthetic.invalid/preview.png']
]) {
  test(`[SOURCE-08] result edit chooses ${label} and keeps it in recovery`,()=>{
    const f=fixture(),p=f.result();Object.assign(p.data,urls);p.handleToggleEditMode();
    const key=f.state.routes.at(-1).split('storageKey=')[1],handoff=f.storage.getJSON(key,null);
    assert.equal(handoff.sourceUrl,expected);f.page._loadDrawData(key);
    assert.equal(f.page.data.editingSourceUrl,expected);assert.equal(f.page._checkpointDrawRecovery(),true);
    assert.equal(f.storage.get(f.page._recoveryStorageKey,null).provenance.editingSourceUrl,expected);
  });
}

for(const source of ['history','draft']) {
  test(`[SOURCE-09] rejected ${source} dedicated save never falls back to URL-free ordinary create`,async()=>{
    const f=fixture(),p=f.result(),field=source+'Id';
    Object.assign(p.data,{[field]:'999999',sourceUrl:'https://synthetic.invalid/source.png',originalUrl:'https://synthetic.invalid/original.png'});
    p._trustedDraftToken='b'.repeat(64);
    const before=clone(p.data),work=p.onSaveToMyPatterns();await flush();
    f.respond('/user/profile',{id:101,accountIdentity:IDENTITY_A});await flush();
    f.respond('/save-protocol-capability',{...CAP,protocols:['BOX_TRUSTED_CREATE_V1']});await flush();
    const req=f.pending('/box/trusted-create-v1');assert.equal(req.body.source.id,'999999');
    const terminal=receipt(f.values.get(slot),{outcome:'REJECTED',errorKey:'SOURCE_NOT_SUPPORTED',recordedAt:'2026-10-22T00:00:00Z'});
    f.error(req,'SOURCE_NOT_SUPPORTED',409,terminal,409);await work;
    assert.equal(f.state.requests.filter(r=>r.method==='POST').length,1);
    assert.equal(f.requests('/box/create-v1','POST').length,0);assert.equal(f.requests('/save-protocol-capability').length,1);
    assert.equal(p.data.sourceUrl,before.sourceUrl);assert.equal(p.data.originalUrl,before.originalUrl);
    assert.deepEqual(clone(p.data.mappedPixelData),before.mappedPixelData);assert.ok(!p.data.boxId);
    assert.equal(p.data.isSaved,false);assert.ok(p.data.flowSaveError);assert.equal(f.values.has(slot),false);
    assert.equal(f.state.toasts.some(t=>/^已保存/.test(t.title)),false);
  });
}

for(const [label,urls,expected] of [
  ['sourceUrl first',{sourceUrl:'https://synthetic.invalid/source.png',originalUrl:'https://synthetic.invalid/original.png',currentPreviewUrl:'https://synthetic.invalid/preview.png'},'https://synthetic.invalid/source.png'],
  ['original fallback',{sourceUrl:'',originalUrl:'https://synthetic.invalid/original.png',currentPreviewUrl:'https://synthetic.invalid/preview.png'},'https://synthetic.invalid/original.png'],
  ['preview fallback',{sourceUrl:'',originalUrl:'',currentPreviewUrl:'https://synthetic.invalid/preview.png'},'https://synthetic.invalid/preview.png']
]) {
  test(`[SOURCE-10] actual preview Page edit preserves ${label} despite a local BOX id`,()=>{
    const f=fixture(),p=f.preview();Object.assign(p.data,{boxId:'999999',...urls});
    const before=clone(p.data);p.handleToggleEditMode();
    const route=f.state.routes.at(-1);assert.match(route,/source=preview&storageKey=/);
    const key=route.split('storageKey=')[1],handoff=f.storage.getJSON(key,null);
    assert.equal(handoff.sourceUrl,expected);assert.deepEqual(clone(handoff.gridData),before.gridData);
    f.page._loadDrawData(key);assert.equal(f.page.data.editingSourceUrl,expected);assert.ok(!f.page._boxOwnedSaveId);
    assert.equal(f.page._pixelStore.getPixelHex(0,0),'#123456');assert.equal(f.page._checkpointDrawRecovery(),true);
    assert.equal(f.storage.get(f.page._recoveryStorageKey,null).provenance.editingSourceUrl,expected);
    assert.equal(f.state.requests.length,0);
  });
}

for(const [label,urls,expected] of [
  ['sourceUrl first',{sourceUrl:'https://synthetic.invalid/source.png',originalImageUrl:'https://synthetic.invalid/original.png',inputImageUrl:'https://synthetic.invalid/input.png'},'https://synthetic.invalid/source.png'],
  ['original-image fallback',{sourceUrl:'',originalImageUrl:'https://synthetic.invalid/original.png',inputImageUrl:'https://synthetic.invalid/input.png'},'https://synthetic.invalid/original.png'],
  ['input-image fallback',{sourceUrl:'',originalImageUrl:'',inputImageUrl:'https://synthetic.invalid/input.png'},'https://synthetic.invalid/input.png']
]) {
  test(`[SOURCE-11] actual temp-beta saved-edit caller preserves ${label} from synthetic detail`,async()=>{
    const f=fixture(),p=f.tempBetaResult(),cell={id:'A1',name:'A1',hex:'#123456',r:18,g:52,b:86};
    const work=p.openSavedFlowEdit('7',f.page._ownedRequest);
    const detail={id:'7',resultKind:'AI_DESIGN_PREVIEW',patternKind:'EXPERIENCE_PATTERN',experiencePatternReady:true,
      brand:'MARD',name:'Synthetic existing snapshot',mappedPixelData:JSON.stringify([[cell,{isExternal:true}]]),...urls};
    f.respond('/box/detail/7',detail);await work;
    const route=f.state.routes.at(-1);assert.match(route,/source=ai-result&storageKey=/);
    const key=route.split('storageKey=')[1],handoff=f.storage.getJSON(key,null);
    assert.equal(handoff.sourceUrl,expected);assert.equal(handoff.sourceBoxId,'7');assert.equal(handoff.editSourceType,'AI');
    assert.deepEqual(clone(handoff.gridData),[['A1',-1]]);assert.equal(handoff.colorPalette[0].hex,'#123456');
    f.page._loadDrawData(key);assert.equal(f.page.data.editingSourceUrl,expected);
    assert.equal(f.page._pixelStore.getPixelHex(0,0),'#123456');assert.equal(f.page._checkpointDrawRecovery(),true);
    assert.equal(f.storage.get(f.page._recoveryStorageKey,null).provenance.editingSourceUrl,expected);
    assert.equal(f.state.requests.length,1);assert.equal(f.state.requests[0].method,'GET');
    assert.equal(f.state.requests.filter(r=>r.method==='POST').length,0,'no AI generation or save invoked');
  });
}

test('an initial structured 400 releases only its own command; an unknown earlier dispatch remains frozen',async()=>{
  const f=setup(),x=await begin(f,'first');
  const invalid={terminal:false,errorKey:'INVALID_REQUEST'};
  f.error(x.req,'INVALID_REQUEST',400,invalid,400);await assert.rejects(x.work);
  assert.equal(f.values.has(slot),false);
  f.edit('#123456');const y=await begin(f,'second');assert.notEqual(y.p.requestId,x.p.requestId);
  f.reject(y.req);await assert.rejects(y.work);
  const work=f.run();await flush();
  f.error('/save-requests/'+y.p.operation+'/'+y.p.requestId,'NOT_FOUND',404,{errorKey:'NOT_FOUND'},404);
  await flush();f.error('/box/create-v1','INVALID_REQUEST',400,invalid,400);await assert.rejects(work);
  assert.equal(f.values.get(slot).requestId,y.p.requestId);
  const final=f.run();await flush();
  f.error('/save-requests/'+y.p.operation+'/'+y.p.requestId,'PALETTE_MISMATCH',409,
    receipt(y.p,{outcome:'REJECTED',recordedAt:'2026-12-27',errorKey:'PALETTE_MISMATCH'}));
  await assert.rejects(final,/色板/);assert.equal(f.values.has(slot),false);
});
test('result does not label a superseded historical receipt as current',async()=>{
  const f=setup(),x=await begin(f,'old');f.reject(x.req);await assert.rejects(x.work);
  const work=f.run(undefined,'old');await flush();
  f.respond('/save-requests/'+x.p.operation+'/'+x.p.requestId,receipt(x.p,{replayed:true,currentDrawingRevision:'2'}));
  await assert.rejects(work,/版本/);assert.equal(f.values.has(slot),false);
  assert.equal(f.requests('/box/create-v1','POST').length,1);
});
