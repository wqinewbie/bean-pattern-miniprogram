'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {fixture,flush,clone,IDENTITY_A,OWNER_A,IDENTITY_CAP}=require('./protocol-harness.cjs');
const OP='BOX_TRUSTED_CREATE_V1',route='/box/trusted-create-v1',slot=OWNER_A+'_result_save_protocol_v1';
const cap={...IDENTITY_CAP,enabled:true,requestHashVersion:1,protocols:[OP,'BOX_CREATE_V1']};
const payload={name:'合成图纸 🐱',source:{type:'TASK',id:'beta_synthetic_task',version:'a'.repeat(64)}};
function receipt(p,patch={}){return {accountIdentity:p.accountIdentity,protocol:p.protocol,operation:p.operation,requestId:p.requestId,hashVersion:1,payloadSha256:p.payloadSha256,terminal:true,outcome:'COMMITTED',resourceType:'BOX',id:'7',committedDrawingRevision:'0',committedAt:'2026-10-22T00:00:00Z',currentResourceState:'AVAILABLE',currentDrawingRevision:'0',...patch};}
function setup(options={}){const f=fixture(options),h=f.load('utils/save-protocol-storage.js');return {...f,run:(p=payload,op=OP)=>h.saveResult(f.page._ownedRequest,OWNER_A,p,f.wx,()=>f.patternOp.current(f.page),'source-document',op)};}

async function withdrawGrid(f,page) {
  const refreshing=page.loadBetaResult();await flush();
  f.respond('/ai/task/Synthetic_Existing_Task',{status:'SUCCESS',resultKind:'AI_DESIGN_PREVIEW',
    aiPreviewStatus:'AI_PREVIEW_READY',aiImageUrl:'https://synthetic.invalid/retained.png',
    patternStatus:'PATTERN_FAILED',experiencePatternReady:false,patternRetryAllowed:false});
  await refreshing;
  assert.ok(page.data.aiImageUrl);assert.equal(page.data.experiencePatternReady,false);
}

test('withdrawn grid cannot navigate on a late cached-box response',async()=>{
  const f=fixture(),page=f.tempBetaResult();
  const action=page.onPrimaryPatternAction();await flush();
  await withdrawGrid(f,page);f.respond('/box/detail/7',{id:'7'});await action;
  assert.equal(page.data.boxId,null);assert.equal(page.data.isSaved,false);assert.equal(page._betaGridSha256,'');
  assert.deepEqual(f.state.routes,[]);assert.equal(f.state.toasts.some(t=>t.icon==='success'),false);
});

test('withdrawal during save preflight cancels before opening an outbox or posting',async()=>{
  const f=fixture(),page=f.tempBetaResult();page.setData({boxId:null});
  const action=page.onSaveToBox();await flush();
  f.respond('/user/profile',{id:101,accountIdentity:IDENTITY_A});await flush();
  await withdrawGrid(f,page);f.respond('/save-protocol-capability',cap);await action;
  assert.equal(f.state.requests.some(r=>r.method==='POST'),false);assert.equal(f.values.has(slot),false);
  assert.equal(page.data.boxId,null);assert.equal(page.data.savingToBox,false);
});

test('a submitted save keeps its durable request for reconciliation after the grid is withdrawn',async()=>{
  const f=fixture(),page=f.tempBetaResult();page.setData({boxId:null});
  const action=page.onEnterImmersive();await flush();
  f.respond('/user/profile',{id:101,accountIdentity:IDENTITY_A});await flush();
  f.respond('/save-protocol-capability',cap);await flush();
  const post=f.pending(route),pending=clone(f.values.get(slot));
  await withdrawGrid(f,page);f.respond(post,receipt(pending));await action;
  assert.equal(f.values.get(slot).requestId,pending.requestId);assert.equal(f.values.get(slot).hadUnknown,true);
  assert.equal(page.data.isSaved,false);assert.equal(page.data.boxId,null);assert.deepEqual(f.state.routes,[]);
  assert.equal(f.state.toasts.some(t=>t.icon==='success'),false);
});
async function begin(f,p=payload){const work=f.run(p);await flush();f.respond('/save-protocol-capability',cap);await flush();return {work,req:f.pending(route),pending:clone(f.values.get(slot))};}

test('a reloaded versioned source recovers its submitted automatic name without adopting another drawing or explicit name', async () => {
  const draft = {type:'DRAFT', id:'31', version:'c'.repeat(64)};
  const history = {type:'HISTORY', id:'7', version:null};
  const cases = [
    [payload.source, payload.source, true, true], [draft, draft, true, true],
    [payload.source, payload.source, false, false],
    [payload.source, {...payload.source, version:'b'.repeat(64)}, true, false],
    [draft, {...draft, id:'32'}, true, false], [history, history, true, false]
  ];
  for (const [submitted, displayed, automaticName, matches] of cases) {
    const f = setup(), first = await begin(f, {name:'上次提交的名称', source:submitted});
    f.reject(first.req); await assert.rejects(first.work);
    const g = setup({values:f.values});
    const save = g.load('utils/save-protocol-storage.js').saveResult(g.page._ownedRequest, OWNER_A,
      {name:'重开时的名称', source:displayed}, g.wx, () => true, 'source-document', OP, automaticName);
    await flush();
    g.respond('/save-requests/'+OP+'/'+first.pending.requestId, receipt(first.pending));
    const result = await save;
    assert.equal(result.protocolSnapshotMatches, matches);
    assert.equal(result.name, '上次提交的名称');
    assert.equal(g.requests(route,'POST').length, 0);
  }
});

test('trusted hash frames source identity/version and name with independent UTF-8 SHA256',()=>{
 const f=fixture(),h=f.load('utils/save-protocol.js'),body=h.command(OP,'synthetic_request_hash',payload);
 const fields=[OP,OP,payload.name,payload.source.type,payload.source.id,payload.source.version];
 const bytes='BEAN_SAVE_HASH_V1\n'+fields.map(v=>v===null?'n;':'s'+Buffer.byteLength(v)+':'+v).join('');
 assert.equal(h.payloadHash(OP,body),crypto.createHash('sha256').update(bytes).digest('hex'));
 for(const changed of [{...payload,source:{...payload.source,version:'b'.repeat(64)}},{...payload,name:'其他名称'}])assert.notEqual(h.payloadHash(OP,h.command(OP,body.requestId,changed)),h.payloadHash(OP,body));
 assert.throws(()=>h.command(OP,body.requestId,{...payload,drawing:{}}),/未支持/);
 assert.throws(()=>h.command(OP,body.requestId,{name:'草稿',source:{type:'DRAFT',id:'3'}}),/版本/);
});
test('trusted unknown POST then process restart resolves original deleted receipt without recreation',async()=>{
 const f=setup(),x=await begin(f);assert.equal(x.pending.bodyText,JSON.stringify(x.req.body));f.reject(x.req);await assert.rejects(x.work);
 const g=setup({values:f.values,session:'SYNTHETIC_REFRESHED'}),work=g.run();await flush();
 g.respond('/save-requests/'+OP+'/'+x.pending.requestId,receipt(x.pending,{replayed:true,currentResourceState:'DELETED_OR_MISSING'}));
 await assert.rejects(work,/不会自动重建/);assert.equal(g.requests(route,'POST').length,0);assert.equal(g.values.has(slot),false);assert.equal(g.state.toasts.some(t=>t.icon==='success'),false);
 // The harness uses a counter instead of native entropy; do not reset its byte sequence at restart.
 g.state.randomCalls=f.state.randomCalls;
 const next=await begin(g);assert.notEqual(next.pending.requestId,x.pending.requestId);g.respond(next.req,receipt(next.pending,{id:'8'}));assert.equal((await next.work).id,'8');
});
test('404 retry resends original trusted operation even when current page requests ordinary save',async()=>{
 const f=setup(),x=await begin(f);f.reject(x.req);await assert.rejects(x.work);
 const work=f.run(f.page._buildBoxSavePayload('ordinary'),'BOX_CREATE_V1');await flush();
 f.error('/save-requests/'+OP+'/'+x.pending.requestId,'NOT_FOUND',404,{errorKey:'NOT_FOUND',terminal:false},404);await flush();
 const resend=f.pending(route);assert.deepEqual(resend.body,x.req.body);assert.equal(f.requests('/box/create-v1','POST').length,0);
 f.respond(resend,receipt(x.pending));assert.equal((await work).protocolSnapshotMatches,false);
});
test('trusted retry with a changed displayed source resolves old snapshot without binding it',async()=>{
 const f=setup(),x=await begin(f);f.reject(x.req);await assert.rejects(x.work);
 const work=f.run({...payload,source:{...payload.source,version:'b'.repeat(64)}});await flush();
 f.respond('/save-requests/'+OP+'/'+x.pending.requestId,receipt(x.pending,{replayed:true}));
 assert.equal((await work).protocolSnapshotMatches,false);assert.equal(f.requests(route,'POST').length,1);
});
test('trusted slot is retained on uncorrelated or wrong-account receipts',async()=>{
 const f=setup(),x=await begin(f);f.respond(x.req,receipt(x.pending,{accountIdentity:'22222222-2222-4222-8222-222222222222'}));
 await assert.rejects(x.work,/回执/);assert.equal(f.values.get(slot).requestId,x.pending.requestId);
});
test('capacity rejection releases resolved intent and gives a management hint',async()=>{
 const f=setup(),x=await begin(f);f.error(x.req,'CAPACITY_FULL',409,receipt(x.pending,{outcome:'REJECTED',errorKey:'CAPACITY_FULL',recordedAt:'2026-10-22'}),409);
 await assert.rejects(x.work,/容量已满.*管理/);assert.equal(f.values.has(slot),false);
});
test('trusted source is frozen before profile lookup and no save-time draft baseline is borrowed',async()=>{
 const f=fixture(),helper=f.load('utils/trusted-box-save.js'),source={type:'DRAFT',id:'31',version:'c'.repeat(64)};
 const work=helper.save(f.page._ownedRequest,f.values.get('sessionId'),source,'SYNTHETIC',f.wx,()=>true);source.version='d'.repeat(64);
 await flush();f.respond('/user/profile',{id:101,accountIdentity:IDENTITY_A});await flush();f.respond('/save-protocol-capability',cap);await flush();
 const req=f.pending(route);assert.equal(req.body.source.version,'c'.repeat(64));assert.equal(f.state.requests.some(r=>r.url.includes('/draft/detail/')),false);
 f.respond(req,receipt(f.values.get(slot)));assert.equal((await work).id,'7');
});

for(const kind of ['beta','preview-history','preview-draft','draft-list']) {
 test(`actual ${kind} handler uses durable trusted route and deleted receipt never shows saved`,async()=>{
  const f=fixture();let p,work;
  if(kind==='beta'){p=f.tempBetaResult();p.data.boxId=null;work=p.onSaveToBox();}
  else if(kind.startsWith('preview')){p=f.preview();p.data.boxId=null;
    if(kind==='preview-draft'){p.data.sourceType='DRAFT';p.data.draftId='31';p._trustedDraftToken='e'.repeat(64);}
    else {p.data.sourceType='HISTORY';p.data.historyId='31';}
    work=p.onSaveToMyPatterns();
  }else {p=f.standaloneList('draft');p.data.patternName='SYNTHETIC DRAFT';p.data.selectedDraft={id:'31',name:'SYNTHETIC DRAFT',draftWriteToken:'e'.repeat(64)};work=p.onConfirmSaveToBox();}
  await flush();f.respond('/user/profile',{id:101,accountIdentity:IDENTITY_A});await flush();f.respond('/save-protocol-capability',cap);await flush();
  const req=f.pending(route),pending=f.values.get(slot);assert.ok(pending);assert.equal(req.body.source.type,kind==='beta'?'TASK':kind==='preview-history'?'HISTORY':'DRAFT');
  assert.equal(f.requests('/box/save','POST').length+f.requests('/history/to-box','POST').length+f.requests('/draft/to-box','POST').length,0);
  f.respond(req,receipt(pending,{replayed:true,currentResourceState:'DELETED_OR_MISSING'}));await work;
  assert.equal(f.state.toasts.some(t=>t.icon==='success'||/^已保存/.test(t.title)),false);assert.ok(!p.data.boxId);
 });
}

test('a history save receipt binds only the returned box whose materials match the displayed history', async () => {
  const red = { id:'R25', hex:'#C9675E' };
  for (const same of [true, false]) {
    const f = fixture(), p = f.preview();
    p.setData({sourceType:'HISTORY'});
    p.loadDetail('HISTORY','31');
    f.respond('/history/detail/31', {id:'31', mappedPixelData:[[red,red]]});
    await flush();
    const work = p.onPrimaryPatternAction();
    await flush();
    f.respond('/user/profile',{id:101,accountIdentity:IDENTITY_A});
    await flush();
    f.respond('/save-protocol-capability',cap);
    await flush();
    const pending = f.values.get(slot);
    f.respond(route,receipt(pending));
    await flush();
    assert.equal(p.data.isSaved,false);
    f.respond('/box/detail/7',{id:'7', drawingRevision:'1', mappedPixelData:same?[[red,red]]:[[red]]});
    await work;
    assert.equal(p.data.isSaved,same);
    assert.equal(p.data.boxId,same?'7':null);
    assert.equal(p.data.totalBeads,2);
    assert.equal(f.state.toasts.some(t=>t.icon==='success'),same);
    if (!same) {
      p.onPrimaryPatternAction();
      assert.match(f.state.routes.at(-1),/preview.*boxId=7/);
      assert.equal(f.requests(route,'POST').length,1);
    }
  }
});

test('a changed saved drawing has to be re-opened before focus can start', async () => {
  const f=fixture(), p=f.preview();
  const red={id:'R25',hex:'#C9675E'};
  p.setData({sourceType:'BOX'});
  p.loadDetail('BOX','7');
  f.respond('/box/detail/7',{id:'7',mappedPixelData:[[red,red]]});
  await flush();
  assert.equal(p._savedBoxMatchesPreview({mappedPixelData:[[{r:201,g:103,b:94,id:'R25'},{id:'R25',r:201,b:94,g:103}]]}),true);
  const opening=p.onPrimaryPatternAction();
  f.respond('/box/detail/7',{id:'7',drawingRevision:'1',mappedPixelData:[[red]]});
  await opening;
  assert.equal(p.data.boxId,null);
  assert.equal(p.data.totalBeads,2);
  assert.match(p.data.flowSaveError,/重新加载/);
  assert.equal(f.state.routes.length,0);
  p.onPrimaryPatternAction();
  f.respond('/box/detail/7',{id:'7',drawingRevision:'1',mappedPixelData:[[red]]});
  await flush();
  assert.equal(p.data.boxId,'7');
  assert.equal(p.data.totalBeads,1);
});
