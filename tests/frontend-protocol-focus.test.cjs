'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,flush,clone}=require('./protocol-harness.cjs');

// Scope: actual focus detail initialization/start/progress methods and real
// request wrapper, with synthetic HTTP responses. Does not prove DB locking.
const grid=[[{id:'A1',hex:'#123456',r:18,g:52,b:86},{isExternal:true}],[{id:'A2',hex:'#ABCDEF',r:171,g:205,b:239},{id:'A1',hex:'#123456',r:18,g:52,b:86}]];
const TOKEN_A='a'.repeat(64),TOKEN_B='b'.repeat(64),TOKEN_C='c'.repeat(64);
function detail(revision='9') {return {id:7,name:'Synthetic focus',brand:'MARD',sourceType:'DRAW',gridSize:2,mappedPixelData:JSON.stringify(grid),focusProgress:'0',drawingRevision:revision,progressWriteToken:TOKEN_A};}
const progressReceipt=(token=TOKEN_B)=>({boxId:'7',progressWriteToken:token});
async function load(f,p,revision='9',startError=false) {
  const work=p._loadFromBoxId(7);f.respond('/box/detail/7',detail(revision));await flush();
  const request=f.pending('/box/focus-start');
  if(startError)f.error(request,'DRAWING_VERSION_CONFLICT',409,{errorKey:'DRAWING_VERSION_CONFLICT'});else f.respond(request,null);
  await work;return request;
}

test('[B06] displayed detail revision travels with focus-start and subsequent progress',async()=>{
  const f=fixture(),p=f.focus();const start=await load(f,p,'9007199254740992');
  assert.equal(start.body.expectedDrawingRevision,'9007199254740992');
  assert.equal(p._displayedDrawingRevision,'9007199254740992');
  assert.equal(p.data.gridData[0][0].id,'A1');assert.equal(p.data.gridData[0][1],null);
  p.data.completedMap={A1:true};const work=p._saveProgress();const req=f.pending('/box/progress');
  assert.equal(req.body.expectedDrawingRevision,'9007199254740992');assert.equal(req.body.focusCompletedCells,2);assert.equal(req.body.focusTotalCells,3);
  assert.equal(req.body.expectedProgressWriteToken,TOKEN_A);
  f.respond(req,progressReceipt());assert.equal(await work,true);assert.equal(p._pendingProgress,null);
});

test('[B06 C04] start conflict preserves displayed grid/revision and retry never fetches a replacement baseline',async()=>{
  const f=fixture(),p=f.focus();await load(f,p,'4',true);
  const before=clone(p.data.gridData);assert.equal(p._focusStartRecorded,false);assert.ok(p.data.focusStartError);
  const work=p.onRetryFocusStart();const req=f.pending('/box/focus-start');
  assert.equal(req.body.expectedDrawingRevision,'4');assert.equal(f.requests('/box/detail/7').length,1);
  f.error(req,'DRAWING_VERSION_CONFLICT',409,{errorKey:'DRAWING_VERSION_CONFLICT'});await work;
  assert.deepEqual(clone(p.data.gridData),before);assert.equal(p._displayedDrawingRevision,'4');assert.ok(p.data.focusStartError);
});

test('[B06 C04] progress version conflict preserves pending marks and does not retokenize them',async()=>{
  const f=fixture(),p=f.focus();await load(f,p,'3');p.data.completedMap={A1:true};
  const acknowledged=p._acknowledgedProgress,work=p._saveProgress(),req=f.pending('/box/progress'),sent=clone(req.body);
  f.error(req,'DRAWING_VERSION_CONFLICT',409,{errorKey:'DRAWING_VERSION_CONFLICT'});assert.equal(await work,false);
  assert.deepEqual(clone(p._dispatchedProgress.body),sent);assert.deepEqual(clone(p.data.completedMap),{A1:true});assert.equal(p._acknowledgedProgress,acknowledged);
  const retry=p.onRetryProgress(),again=f.pending('/box/progress');
  assert.deepEqual(again.body,sent);assert.equal(f.requests('/box/detail/7').length,1);
  f.error(again,'DRAWING_VERSION_CONFLICT',409,{errorKey:'DRAWING_VERSION_CONFLICT'});assert.equal(await retry,false);
  assert.equal(p._displayedDrawingRevision,'3');assert.ok(p.data.focusProgressError);
});

test('[B06 C02] progress A in flight then marks B keeps the displayed version on both snapshots',async()=>{
  const f=fixture(),p=f.focus();await load(f,p,'2');p.data.completedMap={A1:true};
  const first=p._saveProgress(),req=f.pending('/box/progress');
  p.data.completedMap={A1:true,A2:true};const second=p._saveProgress();
  assert.equal(f.requests('/box/progress','POST').length,1);assert.equal(req.body.focusCompletedCells,2);
  f.respond(req,progressReceipt());await flush();const follow=f.pending('/box/progress');
  assert.equal(follow.body.focusCompletedCells,3);assert.equal(follow.body.expectedDrawingRevision,'2');
  assert.equal(follow.body.expectedProgressWriteToken,TOKEN_B);
  f.respond(follow,progressReceipt(TOKEN_C));assert.equal(await first,true);assert.equal(await second,true);assert.equal(p._pendingProgress,null);
});

test('[C04 I15] account switch prevents old focus pending from writing under the new owner',async()=>{
  const f=fixture(),p=f.focus();await load(f,p,'6');p.data.completedMap={A1:true};
  const work=p._saveProgress(),req=f.pending('/box/progress');f.values.set('sessionId','SYNTHETIC_OWNER_B');
  f.respond(req,progressReceipt());assert.equal(await work,false);assert.ok(p._pendingProgress);
  await p.onRetryProgress();assert.equal(f.requests('/box/progress','POST').length,1);assert.deepEqual(clone(p.data.completedMap),{A1:true});
});

test('[B07 M03] legacy detail without a revision never fabricates one for focus writes',async()=>{
  const f=fixture(),p=f.focus();const start=await load(f,p,null);
  assert.equal(Object.hasOwn(start.body,'expectedDrawingRevision'),false);assert.equal(p._displayedDrawingRevision,null);
  p.data.completedMap={A1:true};assert.equal(await p._saveProgress(),false);
  assert.equal(f.requests('/box/progress','POST').length,0);
  assert.deepEqual(clone(p.data.completedMap),{A1:true});assert.ok(p._pendingProgress);
});

test('[C03 B06] unsafe numeric detail ID never authorizes focus-start or progress',async()=>{
  const f=fixture(),p=f.focus(),unsafe=9007199254740992;
  const work=p._loadFromBoxId(String(unsafe));f.respond('/box/detail/'+unsafe,{...detail('2'),id:unsafe});await work;
  assert.equal(f.requests('/box/focus-start','POST').length,0);assert.ok(p.data.loadError);
  assert.ok(!p._verifiedFocusBoxId);assert.equal(p._displayedDrawingRevision,null);
});

test('[PROGRESS-BASE-01] lost ACK followed by new marks retries the exact frozen command before the newer snapshot',async()=>{
  const f=fixture(),p=f.focus();await load(f,p,'4');p.data.completedMap={A1:true};
  const first=p._saveProgress(),request=f.pending('/box/progress'),original=clone(request.body);
  f.reject(request);assert.equal(await first,false);
  p.data.completedMap={A1:true,A2:true};
  const retry=p.onRetryProgress(),again=f.pending('/box/progress');
  assert.deepEqual(again.body,original,'new local marks cannot replace the unconfirmed command');
  f.respond(again,progressReceipt(TOKEN_B));await flush();
  const next=f.pending('/box/progress');
  assert.equal(next.body.expectedProgressWriteToken,TOKEN_B);
  assert.equal(next.body.focusCompletedCells,3);
  assert.equal(next.body.expectedDrawingRevision,'4');
  f.respond(next,progressReceipt(TOKEN_C));assert.equal(await retry,true);
  assert.equal(p._progressWriteToken,TOKEN_C);assert.equal(p._dispatchedProgress,null);
  assert.equal(f.requests('/box/detail/7').length,1);
});

for(const response of [null,{boxId:'8',progressWriteToken:TOKEN_B},{boxId:'7'},{boxId:'7',progressWriteToken:'A'.repeat(64)}]) {
  test(`[PROGRESS-BASE-02] incomplete or wrong-resource progress ACK ${JSON.stringify(response)} retains the old command`,async()=>{
    const f=fixture(),p=f.focus();await load(f,p);p.data.completedMap={A1:true};
    const acknowledged=p._acknowledgedProgress,work=p._saveProgress(),request=f.pending('/box/progress'),body=clone(request.body);
    f.respond(request,response);assert.equal(await work,false);
    assert.equal(p._progressWriteToken,TOKEN_A);assert.equal(p._acknowledgedProgress,acknowledged);
    assert.deepEqual(clone(p._dispatchedProgress.body),body);assert.deepEqual(clone(p.data.completedMap),{A1:true});
    assert.ok(p.data.focusProgressError);
  });
}

test('[PROGRESS-BASE-03] missing progress baseline permits unchanged exit but blocks edited progress',async()=>{
  const f=fixture(),p=f.focus();
  const work=p._loadFromBoxId(7);f.respond('/box/detail/7',{...detail(),progressWriteToken:undefined});await flush();
  f.respond('/box/focus-start',null);await work;
  assert.equal(await p._saveProgress(),true);assert.equal(f.requests('/box/progress').length,0);
  p.data.completedMap={A1:true};assert.equal(await p._saveProgress(),false);
  assert.equal(f.requests('/box/progress').length,0);assert.deepEqual(clone(p.data.completedMap),{A1:true});
  assert.match(p.data.focusProgressError,/保存基线/);
});

test('[PROGRESS-BASE-04] explicit reset uses the displayed progress baseline and never auto-merges marks back',async()=>{
  const f=fixture(),p=f.focus();
  const loadWork=p._loadFromBoxId(7);
  f.respond('/box/detail/7',{...detail(),focusProgress:JSON.stringify({completedMap:{A1:true}})});await flush();
  f.respond('/box/focus-start',null);await loadWork;
  p.data.completedMap={};const work=p._saveProgress(),request=f.pending('/box/progress');
  assert.equal(request.body.expectedProgressWriteToken,TOKEN_A);
  assert.deepEqual(JSON.parse(request.body.focusProgress),{completedMap:{}});
  f.error(request,'PROGRESS_WRITE_CONFLICT',409,{errorKey:'PROGRESS_WRITE_CONFLICT'});
  assert.equal(await work,false);assert.deepEqual(clone(p.data.completedMap),{});
  assert.equal(p._progressWriteToken,TOKEN_A);assert.equal(f.requests('/box/detail/7').length,1);
});
