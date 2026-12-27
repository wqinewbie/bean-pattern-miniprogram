'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,flush,clone,IDENTITY_A,OWNER_A,IDENTITY_CAP}=require('./protocol-harness.cjs');
// Actual page, ownership, request and save-protocol modules. Synthetic callbacks;
// this is not native UI or database acceptance.
const detail='/box/detail/7',route='/box/trusted-create-v1';
function setup(kind) {
  const f=fixture(),p=kind==='result'?f.result():f.preview();
  p.setData({boxId:'7',isSaved:true,name:'Synthetic current'});
  return {...f,p};
}
function replaceDocument(f,kind) {
  if(kind==='result') f.p._invalidateResultExports();
  else f.p._detailEpoch=(f.p._detailEpoch||0)+1;
  f.p.setData({gridData:[[1,0]],name:'Synthetic replacement'});
}
function noClaim(f) {
  assert.equal(f.state.toasts.some(t=>t.icon==='success'||/^已保存/.test(t.title)),false);
  assert.equal(f.state.routes.length,0);
  assert.equal(f.p.data.savingToBox,false);
}
for(const kind of ['result','preview']) {
  test(`${kind}: late confirmed cached box cannot act on a replacement document`,async()=>{
    const f=setup(kind),work=f.p.onEnterFocusMode();await flush();assert.equal(f.requests(detail).length,1);
    replaceDocument(f,kind);const grid=clone(f.p.data.gridData);
    f.respond(detail,{id:'7'});await work;noClaim(f);
    assert.deepEqual(clone(f.p.data.gridData),grid);assert.equal(f.p.data.name,'Synthetic replacement');
  });
  test(`${kind}: late deleted response cannot unlink a replacement document`,async()=>{
    const f=setup(kind),work=f.p.onSaveToMyPatterns();await flush();replaceDocument(f,kind);
    f.error(detail,'图纸不存在',200,null,1);await work;noClaim(f);
    assert.equal(f.p.data.boxId,'7');assert.equal(f.p.data.isSaved,true);assert.equal(f.p.data.flowSaveError,'');
  });
  test(`${kind}: hide and return while confirmation waits needs a new explicit action`,async()=>{
    const f=setup(kind),work=f.p.onEnterFocusMode();await flush();
    const lifecycle=f.patternOp.withOwner({});lifecycle.onHide.call(f.p);lifecycle.onShow.call(f.p);
    f.respond(detail,{id:'7'});await work;noClaim(f);
    const retry=f.p.onEnterFocusMode();await flush();f.respond(detail,{id:'7'});await retry;
    assert.deepEqual(f.state.routes,['/pages/focus-mode/focus-mode?boxId=7']);assert.equal(f.requests(detail).length,2);
  });
  test(`${kind}: committed old history snapshot never binds to a replacement canvas`,async()=>{
    const f=setup(kind);f.p.setData({boxId:null,isSaved:false,historyId:'31',sourceType:'HISTORY'});
    const work=f.p.onSaveToMyPatterns();await flush();f.respond('/user/profile',{id:101,accountIdentity:IDENTITY_A});await flush();
    f.respond('/save-protocol-capability',{...IDENTITY_CAP,enabled:true,requestHashVersion:1,protocols:['BOX_TRUSTED_CREATE_V1']});await flush();
    const req=f.pending(route),saved=clone(f.values.get(OWNER_A+'_result_save_protocol_v1'));assert.equal(req.body.source.id,'31');
    replaceDocument(f,kind);f.p.setData({historyId:'32'});
    f.respond(req,{accountIdentity:saved.accountIdentity,protocol:saved.protocol,operation:saved.operation,requestId:saved.requestId,
      hashVersion:1,payloadSha256:saved.payloadSha256,terminal:true,outcome:'COMMITTED',resourceType:'BOX',id:'7',
      committedDrawingRevision:'0',committedAt:'2026-11-05T00:00:00Z',currentResourceState:'AVAILABLE'});
    await work;noClaim(f);assert.equal(f.p.data.boxId,null);assert.equal(f.p.data.isSaved,false);
    assert.equal(f.p.data.historyId,'32');assert.equal(f.p.data.name,'Synthetic replacement');
    assert.equal(f.requests(route,'POST').length,1);
  });
}

function pendingConversion() {
  const f=fixture(),p=f.result();
  p._stableSaveId='synthetic-retry-20261227';p._stableBrand='MARD';
  p._stableSourceRef='01234567-1234-1234-1234-012345678901';
  p._stableDocument={width:2,height:1,colorCount:1,mappedPixelData:p.data.mappedPixelData};
  p.setData({historyId:null,boxId:null,name:'Synthetic history',stableSavePending:false,stableSaveError:'合成首次历史保存失败'});
  return {...f,p};
}
test('ordinary conversion recovers history and finishes the same save gesture exactly once',async()=>{
  const f=pendingConversion(),work=f.p.onSaveToMyPatterns();await flush();await f.p.onSaveToMyPatterns();
  f.respond('/history/save',{id:'41',clientRequestId:f.p._stableSaveId,sourceUrl:'https://synthetic.invalid/ref',privateOriginal:true});await flush();
  f.respond('/user/profile',{id:101,accountIdentity:IDENTITY_A});await flush();
  f.respond('/save-protocol-capability',{...IDENTITY_CAP,enabled:true,requestHashVersion:1,protocols:['BOX_TRUSTED_CREATE_V1']});await flush();
  const req=f.pending(route),saved=clone(f.values.get(OWNER_A+'_result_save_protocol_v1'));
  assert.equal(req.body.source.id,'41');
  f.respond(req,{accountIdentity:saved.accountIdentity,protocol:saved.protocol,operation:saved.operation,requestId:saved.requestId,
    hashVersion:1,payloadSha256:saved.payloadSha256,terminal:true,outcome:'COMMITTED',resourceType:'BOX',id:'7',
    committedDrawingRevision:'0',committedAt:'2026-12-27',currentResourceState:'AVAILABLE'});
  await work;assert.equal(f.p.data.boxId,'7');assert.equal(f.p.data.isSaved,true);
  assert.equal(f.requests('/history/save','POST').length,1);assert.equal(f.requests(route,'POST').length,1);
  assert.equal(f.state.toasts.filter(t=>t.icon==='success').length,1);
});
for(const fault of ['failed','hidden','replaced']) test('history recovery '+fault+' cannot bind another document',async()=>{
  const f=pendingConversion(),work=f.p.onSaveToMyPatterns();await flush();
  if(fault==='hidden')f.patternOp.withOwner({}).onHide.call(f.p);
  if(fault==='replaced')replaceDocument(f,'result');
  if(fault==='failed') f.reject('/history/save');
  else f.respond('/history/save',{id:'41',sourceUrl:'https://synthetic.invalid/ref'});
  await work;noClaim(f);assert.equal(f.requests(route,'POST').length,0);assert.equal(f.p.data.historyId,null);
  if(fault==='failed')assert.match(f.p.data.flowSaveError,/尚未保存/);
});
