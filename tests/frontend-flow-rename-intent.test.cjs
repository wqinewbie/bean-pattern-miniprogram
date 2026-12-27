'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,flush,clone}=require('./protocol-harness.cjs');
const route='/box/rename';
function setup(kind='beta') {
  const f=fixture(),p=kind==='beta'?f.tempBetaResult():kind==='result'?f.result():f.preview();
  p.setData({boxId:'7',name:'Synthetic A',patternName:'Synthetic A',gridData:[['A1','A2']]});
  p.onRenameFlowPattern();p.onFlowNameInput({detail:{value:'Rename intended for A'}});
  return {...f,p};
}
async function finishUnexpected(f,work) {
  await flush();const req=f.requests(route,'PUT').find(r=>!r.settled);
  if(req)f.respond(req,null);await work;
}
for(const kind of ['beta','result','preview']) test(`${kind}: open rename intent cannot move from box A to box B`,async()=>{
  const f=setup(kind);f.p.setData({boxId:'8',name:'Synthetic B',patternName:'Synthetic B'});
  const grid=clone(f.p.data.gridData);await finishUnexpected(f,f.p.onConfirmFlowRename());
  assert.equal(f.requests(route,'PUT').length,0,'never submit A modal text for B');
  assert.equal(f.p.data.name,'Synthetic B');assert.deepEqual(clone(f.p.data.gridData),grid);
  assert.equal(f.p.data.showFlowRename,false);assert.ok(f.state.toasts.some(v=>/图纸.*切换|重新.*改名/.test(v.title)));
});

test('rename confirmation retains original owner intent even if page is rebound to another owner',async()=>{
  const f=setup();f.values.set('sessionId','SYNTHETIC_OWNER_B');f.p._betaOwner='SYNTHETIC_OWNER_B';
  f.p.setData({name:'Other owner drawing',patternName:'Other owner drawing'});
  await finishUnexpected(f,f.p.onConfirmFlowRename());
  assert.equal(f.requests(route,'PUT').length,0);assert.equal(f.p.data.name,'Other owner drawing');
});

test('old rename acknowledgement does not close a newly opened dialog for the same box',async()=>{
  const f=setup(),work=f.p.onConfirmFlowRename();await flush();assert.equal(f.requests(route,'PUT').length,1);
  f.p.onCloseFlowRename();f.p.onRenameFlowPattern();f.p.onFlowNameInput({detail:{value:'Second explicit name'}});
  f.respond(route,null);await work;
  assert.equal(f.p.data.name,'Rename intended for A','confirmed rename still belongs to the same box');
  assert.equal(f.p.data.showFlowRename,true);assert.equal(f.p.data.flowNameInput,'Second explicit name');
  const second=f.p.onConfirmFlowRename();await flush();assert.equal(f.requests(route,'PUT').length,2);
  assert.equal(f.pending(route).body.name,'Second explicit name');f.respond(route,null);await second;
  assert.equal(f.p.data.name,'Second explicit name');assert.equal(f.p.data.showFlowRename,false);
});

test('normal rename submits only id/name, locks duplicate confirmation, and leaves canvas unchanged',async()=>{
  const f=setup(),grid=clone(f.p.data.gridData),work=f.p.onConfirmFlowRename();f.p.onConfirmFlowRename();await flush();
  assert.equal(f.requests(route,'PUT').length,1);assert.deepEqual(clone(f.pending(route).body),{id:'7',name:'Rename intended for A'});
  f.respond(route,null);await work;assert.equal(f.p.data.name,'Rename intended for A');assert.equal(f.p.data.patternName,'Rename intended for A');
  assert.equal(f.p.data.showFlowRename,false);assert.deepEqual(clone(f.p.data.gridData),grid);
});

test('failed rename retains dialog text and a later explicit retry can succeed',async()=>{
  const f=setup(),work=f.p.onConfirmFlowRename();await flush();f.reject(route);await work;
  assert.equal(f.p.data.name,'Synthetic A');assert.equal(f.p.data.showFlowRename,true);assert.equal(f.p.data.flowNameInput,'Rename intended for A');
  const retry=f.p.onConfirmFlowRename();await flush();assert.equal(f.requests(route,'PUT').length,2);f.respond(route,null);await retry;
  assert.equal(f.p.data.name,'Rename intended for A');assert.equal(f.p.data.showFlowRename,false);
});
