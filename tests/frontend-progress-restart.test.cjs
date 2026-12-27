'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,flush,clone,IDENTITY_A,IDENTITY_B}=require('./protocol-harness.cjs');

// Actual candidate page/request/storage modules in separate VM/module caches.
// Only persisted values cross process boundaries; HTTP and wx are synthetic.
const A='a'.repeat(64),B='b'.repeat(64),C='c'.repeat(64);
const grid=[[{id:'A1',hex:'#123456',r:18,g:52,b:86},{isExternal:true}],
  [{id:'A2',hex:'#ABCDEF',r:171,g:205,b:239},{id:'A1',hex:'#123456',r:18,g:52,b:86}]];
const detail=(revision='4',token=A)=>({id:'7',name:'Synthetic recovery',brand:'MARD',sourceType:'DRAW',
  gridSize:2,mappedPixelData:JSON.stringify(grid),focusProgress:'0',drawingRevision:revision,progressWriteToken:token});
async function load(f,p,revision='4',token=A) {
  const work=p._loadFromBoxId('7');f.respond('/box/detail/7',detail(revision,token));await flush();
  f.respond('/box/focus-start',null);await work;
}
function records(f){return [...f.values].filter(([,v])=>v&&v.schema==='FOCUS_PROGRESS_RECOVERY_V1');}
function persisted(f){const rows=records(f);assert.equal(rows.length,1,'one persistent account/box recovery slot');return rows[0][1];}
function restart(f,opts={}) {return fixture({values:new Map([...f.values].map(([k,v])=>[k,clone(v)])),session:'SYNTHETIC_NEW_PROCESS_TOKEN',...opts});}
function receipt(f,req,token=B){f.respond(req,{boxId:'7',progressWriteToken:token});}

test('[PROGRESS-RESTART-01] exact identity, displayed revision and command are durable before first dispatch',async()=>{
  const f=fixture(),p=f.focus();await load(f,p);p.data.completedMap={A1:true};
  const work=p._saveProgress(),req=f.pending('/box/progress'),saved=persisted(f);
  assert.equal(saved.identity.id,'101');assert.equal(saved.identity.accountIdentity,IDENTITY_A);
  assert.equal(saved.boxId,'7');assert.equal(saved.view.drawingRevision,'4');
  assert.deepEqual(saved.dispatched.body,req.body);assert.equal(saved.dispatched.body.expectedProgressWriteToken,A);
  assert.equal(req.header['X-Account-Identity'],IDENTITY_A);
  const wi=f.state.events.findIndex(e=>e.type==='write'&&e.value&&e.value.schema==='FOCUS_PROGRESS_RECOVERY_V1'&&e.value.dispatched);
  const ri=f.state.events.findIndex(e=>e.type==='request'&&e.url.endsWith('/box/progress'));
  assert.ok(wi>=0&&wi<ri,'verified durable frozen record precedes network mutation');
  receipt(f,req);assert.equal(await work,true);
});

test('[PROGRESS-RESTART-02] unknown ACK survives fresh VM and same identity new token without replacing original version',async()=>{
  const f=fixture(),p=f.focus();await load(f,p);p.data.completedMap={A1:true};
  const work=p._saveProgress(),req=f.pending('/box/progress'),sent=clone(req.body);f.reject(req);assert.equal(await work,false);
  const g=restart(f),q=g.focus();await load(g,q,'9',C);
  assert.deepEqual(clone(q.data.completedMap),{A1:true});assert.equal(q._displayedDrawingRevision,'4');
  const retry=q.onRetryProgress(),again=g.pending('/box/progress');assert.deepEqual(again.body,sent);
  receipt(g,again);assert.equal(await retry,true);assert.equal(g.requests('/box/detail/7').length,1);
});

test('[PROGRESS-RESTART-03] waiting marks are durable and follow the recovered old command only after its matching ACK',async()=>{
  const f=fixture(),p=f.focus();await load(f,p);p.data.completedMap={A1:true};
  p._saveProgress();const req=f.pending('/box/progress'),first=clone(req.body);
  p.data.completedMap={A1:true,A2:true};p._saveProgress();
  const saved=persisted(f);assert.equal(saved.waiting.focusCompletedCells,3);assert.deepEqual(saved.dispatched.body,first);
  const g=restart(f),q=g.focus();await load(g,q);
  assert.deepEqual(clone(q.data.completedMap),{A1:true,A2:true});
  const retry=q.onRetryProgress(),again=g.pending('/box/progress');assert.deepEqual(again.body,first);
  assert.equal(g.requests('/box/progress').length,1);receipt(g,again,B);await flush();
  const next=g.pending('/box/progress');assert.equal(next.body.expectedProgressWriteToken,B);assert.equal(next.body.focusCompletedCells,3);
  receipt(g,next,C);assert.equal(await retry,true);
});

for(const failure of ['diskFull','discardWrites'])test(`[PROGRESS-RESTART-04] ${failure} blocks dispatch while keeping visible marks`,async()=>{
  const f=fixture(),p=f.focus();await load(f,p);f.state[failure]=true;p.data.completedMap={A1:true};
  const work=p._saveProgress();await flush();assert.equal(f.requests('/box/progress').length,0);
  assert.equal(await work,false);assert.deepEqual(clone(p.data.completedMap),{A1:true});assert.ok(p.data.focusProgressError);
});

test('[PROGRESS-RESTART-05] changed account identity cannot adopt or delete another identity recovery record',async()=>{
  const f=fixture(),p=f.focus();await load(f,p);p.data.completedMap={A1:true};
  const work=p._saveProgress(),req=f.pending('/box/progress');f.reject(req);await work;
  const old=records(f);assert.equal(old.length,1);
  const g=restart(f,{accountIdentity:IDENTITY_B}),q=g.focus();await load(g,q);
  assert.deepEqual(clone(q.data.completedMap),{});assert.equal(g.requests('/box/progress').length,0);
  assert.deepEqual(g.values.get(old[0][0]),old[0][1]);
});

test('[PROGRESS-RESTART-06] known conflict survives restart and never substitutes the newly fetched token',async()=>{
  const f=fixture(),p=f.focus();await load(f,p);p.data.completedMap={A1:true};
  const work=p._saveProgress(),req=f.pending('/box/progress'),sent=clone(req.body);
  f.error(req,'PROGRESS_WRITE_CONFLICT',409,{errorKey:'PROGRESS_WRITE_CONFLICT'});assert.equal(await work,false);
  const g=restart(f),q=g.focus();await load(g,q,'4',C);assert.deepEqual(clone(q.data.completedMap),{A1:true});
  const retry=q.onRetryProgress(),again=g.pending('/box/progress');assert.deepEqual(again.body,sent);
  assert.equal(again.body.expectedProgressWriteToken,A);
  g.error(again,'PROGRESS_WRITE_CONFLICT',409,{errorKey:'PROGRESS_WRITE_CONFLICT'});assert.equal(await retry,false);
  assert.equal(g.requests('/box/detail/7').length,1);
});

test('[PROGRESS-RESTART-07] failed durable ACK transition blocks the newer snapshot and preserves original recovery',async()=>{
  const f=fixture(),p=f.focus();await load(f,p);p.data.completedMap={A1:true};
  const work=p._saveProgress(),req=f.pending('/box/progress'),sent=clone(req.body);
  p.data.completedMap={A1:true,A2:true};p._saveProgress();const before=clone(persisted(f));
  f.state.diskFull=true;receipt(f,req,B);await flush();assert.equal(f.requests('/box/progress').length,1);
  assert.equal(await work,false);assert.deepEqual(persisted(f),before);
  const g=restart(f),q=g.focus();await load(g,q,'4',B);
  const retry=q.onRetryProgress(),again=g.pending('/box/progress');assert.deepEqual(again.body,sent);
  receipt(g,again,B);await flush();const next=g.pending('/box/progress');assert.equal(next.body.focusCompletedCells,3);
  receipt(g,next,C);assert.equal(await retry,true);
});

for(const [name,change] of [
  ['unknown schema',r=>({...r,schema:'UNRECOGNIZED_FUTURE_SCHEMA'})],
  ['wrong resource',r=>({...r,boxId:'8'})],
  ['wrong identity',r=>({...r,identity:{id:'101',accountIdentity:IDENTITY_B}})],
  ['malformed frozen command',r=>({...r,dispatched:{...r.dispatched,body:{...r.dispatched.body,focusCompletedCells:999}}})],
  ['mixed baseline',r=>({...r,progressWriteToken:C})],
  ['damaged grid',r=>({...r,view:{...r.view,mappedPixelData:[[]]}})],
])test(`[PROGRESS-RESTART-08] ${name} blocks adoption and writing without replacing the stored evidence`,async()=>{
  const f=fixture(),p=f.focus();await load(f,p);p.data.completedMap={A1:true};
  const work=p._saveProgress(),req=f.pending('/box/progress');f.reject(req);await work;
  const [key,old]=records(f)[0],bad=change(clone(old));f.values.set(key,bad);
  const g=restart(f),q=g.focus();await load(g,q);
  assert.deepEqual(clone(q.data.completedMap),{});assert.match(q.data.focusProgressError,/备份/);
  assert.equal(await q._saveProgress(),false,'unresolved damaged backup cannot be presented as a clean exit');
  q.data.completedMap={A2:true};assert.equal(await q._saveProgress(),false);
  assert.equal(g.requests('/box/progress').length,0);assert.deepEqual(g.values.get(key),bad);
  assert.deepEqual(clone(q.data.completedMap),{A2:true});
});

test('[PROGRESS-RESTART-09] another page changing the slot blocks an old ACK from clearing or advancing that newer record',async()=>{
  const f=fixture(),p=f.focus();await load(f,p);p.data.completedMap={A1:true};
  const first=p._saveProgress(),req=f.pending('/box/progress');
  const [key,old]=records(f)[0],newer={...old,revision:old.revision+1};f.values.set(key,newer);
  receipt(f,req,B);assert.equal(await first,false);assert.deepEqual(f.values.get(key),newer);
  p.data.completedMap={A1:true,A2:true};assert.equal(await p._saveProgress(),false);
  assert.equal(f.requests('/box/progress').length,1);assert.deepEqual(f.values.get(key),newer);
});

test('[PROGRESS-RESTART-10] clean acknowledged record does not replace a later server grid or progress on reopening',async()=>{
  const f=fixture(),p=f.focus();await load(f,p);p.data.completedMap={A1:true};
  const work=p._saveProgress();receipt(f,f.pending('/box/progress'),B);assert.equal(await work,true);
  const g=restart(f),q=g.focus();await load(g,q,'9',C);
  assert.deepEqual(clone(q.data.completedMap),{});assert.equal(q._displayedDrawingRevision,'9');assert.equal(q._progressWriteToken,C);
  assert.equal(await q._saveProgress(),true);assert.equal(g.requests('/box/progress').length,0);
});

test('[PROGRESS-RESTART-11] cancelling a waiting-only snapshot to the acknowledged marks is durable before reporting a clean exit',async()=>{
  const f=fixture(),p=f.focus();await load(f,p);p.data.completedMap={A1:true};
  p._saveProgress();const req=f.pending('/box/progress');p.data.completedMap={A1:true,A2:true};p._saveProgress();
  receipt(f,req,B);await flush();
  // Kill boundary immediately after the durable ACK transition, before the next dispatch.
  const checkpoint=f.state.events.find(e=>e.type==='write'&&e.value&&e.value.schema==='FOCUS_PROGRESS_RECOVERY_V1'
    &&e.value.progressWriteToken===B&&e.value.dispatched===null&&e.value.waiting);
  assert.ok(checkpoint);const g=restart(f);g.values.set(checkpoint.key,clone(checkpoint.value));
  const q=g.focus();await load(g,q,'4',B);assert.deepEqual(clone(q.data.completedMap),{A1:true,A2:true});
  q.data.completedMap={A1:true};assert.equal(await q._saveProgress(),true);
  assert.equal(g.requests('/box/progress').length,0);assert.equal(persisted(g).waiting,null);
  assert.equal(persisted(g).dispatched,null);
});

for(const raw of [false,0,null,''])test(`[PROGRESS-RESTART-12] existing falsy slot ${JSON.stringify(raw)} is damage, not permission to overwrite`,async()=>{
  const f=fixture(),p=f.focus();await load(f,p);p.data.completedMap={A1:true};
  const work=p._saveProgress(),req=f.pending('/box/progress');f.reject(req);await work;
  const [key]=records(f)[0];f.values.set(key,raw);
  const g=restart(f),q=g.focus();await load(g,q);q.data.completedMap={A2:true};
  const save=q._saveProgress();await flush();assert.equal(g.requests('/box/progress').length,0);
  assert.equal(await save,false);assert.equal(g.values.get(key),raw);assert.ok(g.values.has(key));
  assert.match(q.data.focusProgressError,/备份/);assert.deepEqual(clone(q.data.completedMap),{A2:true});
});

for(const mode of ['throws','malformed'])test(`[PROGRESS-RESTART-13] storage metadata ${mode} blocks an unverified slot without writes`,async()=>{
  const f=fixture(),p=f.focus();f.wx.getStorageInfoSync=()=>{if(mode==='throws')throw Error('synthetic unavailable metadata');return {keys:null};};
  await load(f,p);p.data.completedMap={A1:true};const before=clone([...f.values]);
  const save=p._saveProgress();await flush();assert.equal(f.requests('/box/progress').length,0);
  assert.equal(await save,false);assert.deepEqual(clone([...f.values]),before);assert.match(p.data.focusProgressError,/备份/);
});
