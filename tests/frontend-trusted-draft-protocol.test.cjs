'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {fixture,flush,clone,OWNER_A,IDENTITY_CAP}=require('./protocol-harness.cjs');
const OP='DRAFT_TRUSTED_CREATE_V1', KEY='Synthetic_Trusted_Draft_0001';
const input=()=>({name:'合成可信草稿',sourceType:'EDIT',sourceBoxId:'7',brand:'MARD',colorCount:1,gridSize:1,
  mappedPixelData:'[[{"id":"A1","name":"A1","hex":"#FAF4C8","r":250,"g":244,"b":200,"isExternal":false,"materialMatched":true}]]'});
const CAP={...IDENTITY_CAP,enabled:true,requestHashVersion:1,protocols:[OP]};
test('trusted draft independent hash binds immutable source, association and exact grid bytes',()=>{
  const h=fixture().load('utils/save-protocol.js'),b=h.command(OP,KEY,input());
  const fields=[OP,OP,b.name,'EDIT','MARD',1,1,b.drawing.mappedPixelData,'7',null,'DEFAULT_30_DAYS_V1'];
  const frame=v=>v===null?'n;':(typeof v==='number'?'i':'s')+Buffer.byteLength(String(v),'utf8')+':'+v;
  const expected=crypto.createHash('sha256').update('BEAN_SAVE_HASH_V1\n'+fields.map(frame).join('')).digest('hex');
  assert.equal(h.payloadHash(OP,b),expected);
  for(const patch of [{sourceBoxId:'8'},{boxId:'9'}]) assert.notEqual(h.payloadHash(OP,h.command(OP,KEY,{...input(),...patch})),expected);
  const p=h.makePending(OP,b,OWNER_A,{});assert.ok(h.restorePending(clone(p),OWNER_A));
  assert.equal(h.supports(CAP,OP),true);assert.equal(h.supports({...CAP,protocols:['DRAFT_CREATE_V1']},OP),false);
});
test('trusted draft refuses caller-supplied lineage, URLs, absent IDs and ordinary downgrade',()=>{
  const h=fixture().load('utils/save-protocol.js');
  for(const patch of [{sourceBoxId:null},{sourceType:'DRAW'},{snapshotMeta:'{}'},{taskId:'fake'},{sourceUrl:'https://fixtures.invalid/a'}])
    assert.throws(()=>h.command(OP,KEY,{...input(),...patch}));
  assert.throws(()=>h.command('DRAFT_CREATE_V1',KEY,input()));
});
for(const sourceRecordType of ['AI','EDIT']) test('real draw '+sourceRecordType+' handoff freezes trusted draft and resolves unknown response by original ledger',async()=>{
  const f=fixture();Object.assign(f.page.data,{sourceRecordType,editingSourceBoxId:'7',editingSourceUrl:'https://fixtures.invalid/source'});
  const work=f.page._saveDraft('SYNTHETIC trusted draft','new');await flush();f.respond('/save-protocol-capability',CAP);await flush();
  const p=clone(f.page._protocolPendingFor('draft'));assert.ok(p);assert.equal(p.operation,OP);assert.equal(p.body.sourceBoxId,'7');
  assert.equal(p.body.sourceType,'EDIT');assert.equal(p.body.sourceUrl,undefined);
  const req=f.pending('/draft/trusted-create-v1');assert.equal(req.header['X-Account-Identity'],p.accountIdentity);
  f.reject(req);await work;assert.equal(f.page._hasUnsavedChanges,true);assert.ok(f.page._protocolPendingFor('draft'));
  const retry=f.page._runProtocolSave('draft');await flush();
  const lookup=f.state.requests.find(r=>!r.settled&&r.method==='GET'&&r.url.includes('/save-requests/'));
  assert.ok(lookup,'unknown receipt lookup uses frozen original request');
  f.respond(lookup,{accountIdentity:p.accountIdentity,protocol:OP,operation:OP,requestId:p.requestId,hashVersion:1,payloadSha256:p.payloadSha256,
    terminal:true,outcome:'COMMITTED',resourceType:'DRAFT',id:'31',committedAt:'2026-10-19T00:00:00',currentResourceState:'AVAILABLE',currentDraftWriteRevision:'0',replayed:true});
  await retry;assert.equal(f.state.requests.filter(r=>r.method==='POST').length,1);
  assert.equal(f.page._protocolPendingFor('draft'),null);assert.equal(f.page._draftWriteToken,null);
});

for (const scenario of ['saved','newer edit','hidden']) test('revision box action opens only its confirmed draft: '+scenario,async()=>{
  const f=fixture();
  Object.assign(f.page.data,{sourceRecordType:'AI',editingSourceBoxId:'7'});
  await f.page.onSaveToBox();
  assert.equal(f.state.modals.at(-1).title,'另存修订草稿并预览');
  f.modal(true,'Synthetic edited drawing');await flush();
  f.respond('/save-protocol-capability',CAP);await flush();
  const pending=f.page._protocolPendingFor('draft');
  assert.equal(pending.operation,OP);
  if(scenario==='newer edit')f.edit();
  if(scenario==='hidden')f.page._patternVisible=false;
  const draftWriteToken='a'.repeat(64);
  f.respond('/draft/trusted-create-v1',{accountIdentity:pending.accountIdentity,protocol:OP,operation:OP,
    requestId:pending.requestId,hashVersion:1,payloadSha256:pending.payloadSha256,terminal:true,outcome:'COMMITTED',
    resourceType:'DRAFT',id:'31',committedAt:'2026-11-05T00:00:00',currentResourceState:'AVAILABLE',replayed:false,
    draftWriteToken});
  await flush();
  assert.equal(f.state.requests.filter(r=>r.method==='POST').length,1);
  assert.equal(Boolean(f.page._boxOwnedSaveId),false);
  if(scenario!=='saved'){
    assert.equal(f.state.routes.length,0);
    if(scenario==='newer edit')assert.equal(f.page._hasUnsavedChanges,true);
    return;
  }
  assert.equal(f.state.routes.at(-1),'/pages/preview/preview?sourceType=DRAFT&draftId=31');
  f.state.routeFail=true;
  await f.page.onSaveToBox();
  assert.equal(f.state.requests.filter(r=>r.method==='POST').length,1);
  assert.match(f.page.data.boxSaveMessage,/修订草稿已保存，预览未打开/);
});
