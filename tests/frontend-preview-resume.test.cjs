'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,flush}=require('./protocol-harness.cjs');
const renderer=require('../utils/canvas2d/renderers/resultRenderer');

// Real preview page, ownership/lifecycle and cell renderer; controlled native
// readiness/export delivery. These assertions are not native PNG/phone evidence.
function setup() {
  const f=fixture(),ready=[],exports=[],paints=[],codes=[];
  const ctx={fillStyle:'',clearRect(){},fillRect(){if(this.fillStyle.startsWith('rgb('))paints.push(this.fillStyle);}};
  const comp={resizeSync(){},exportTempFilePath:()=>new Promise((resolve,reject)=>exports.push({resolve,reject})),release(){}};
  Object.assign(f.load('utils/canvas2d/controller.js'),{waitCanvas2dReady:()=>new Promise((resolve,reject)=>ready.push({resolve:()=>resolve({comp,ctx}),reject}))});
  Object.assign(f.load('utils/canvas2d/renderers/resultRenderer.js'),renderer);
  Object.assign(f.load('utils/canvas2d/size-strategies.js'),{previewSize:()=>120});
  const p=f.preview();p.selectComponent=()=>comp;
  p.setData({hasPatternData:true,hasResultData:true,initialLoading:true,activeTab:'result',
    renderedPatternUrl:'wxfile://existing-codes.png',gridData:[[0,0]],colorPalette:[{id:'SYNTHETIC',r:31,g:57,b:93}]});
  p.exportFlowImage=kind=>{assert.equal(kind,'codes');return new Promise((resolve,reject)=>codes.push({resolve,reject}));};
  return {...f,p,ready,exports,paints,codes,comp};
}

test('a saved drawing paints its cached effect at the final PNG pixel size', async () => {
  const f = setup();
  const sizes = [];
  f.comp.resizeWithDpr = (...size) => sizes.push(size);
  const render = f.p._renderResultCanvas2d();
  f.ready[0].resolve();
  await flush();
  assert.deepEqual(sizes, [[120, 120, 1]]);
  f.exports[0].resolve('wxfile://cached-effect.png');
  await render;
  assert.equal(f.p.data.renderedResultUrl, 'wxfile://cached-effect.png');
});

test('My Patterns preview resumes drawing after hide before native readiness',async t=>{
  const f=setup();f.p._renderResultCanvas2d();f.p.onHide();f.ready[0].resolve();await flush();
  assert.deepEqual(f.paints,[]);f.p.onShow();await flush();
  t.diagnostic(JSON.stringify({readinessCallsAfterReturn:f.ready.length,resultRendered:f.p.data.resultRendered}));
  assert.equal(f.ready.length,2,'return starts the interrupted visible preview');
  f.ready[1].resolve();await flush();assert.deepEqual(f.paints,['rgb(31,57,93)','rgb(31,57,93)']);
  f.exports[0].resolve('wxfile://resumed.png');await flush();
  assert.equal(f.p.data.renderedResultUrl,'wxfile://resumed.png');assert.equal(f.p.data.initialLoading,false);
});

test('return during export starts one current render and ignores the old completion',async()=>{
  const f=setup();f.p._renderResultCanvas2d();f.ready[0].resolve();await flush();
  assert.equal(f.exports.length,1);f.p.onHide();f.p.onShow();f.p.onShow();await flush();
  assert.equal(f.ready.length,2,'same visible document coalesces repeated resume/ready events');
  f.ready[1].resolve();await flush();assert.equal(f.exports.length,2);
  f.exports[1].resolve('wxfile://current.png');await flush();
  f.exports[0].resolve('wxfile://stale.png');await flush();
  assert.equal(f.p.data.renderedResultUrl,'wxfile://current.png');
});

test('interrupted code preview does not block return or release a newer pending job',async()=>{
  const f=setup();f.p.setData({activeTab:'pattern',renderedPatternUrl:''});
  f.p._generatePatternPreview2d();assert.equal(f.codes.length,1);
  f.p.onHide();f.p.onShow();await flush();
  assert.equal(f.codes.length,2,'the old lifecycle boolean must not block the current request');
  f.codes[0].resolve('wxfile://stale-codes.png');await flush();
  assert.equal(f.p.data.renderedPatternUrl,'');f.p._generatePatternPreview2d();
  assert.equal(f.codes.length,2,'old finalizer cannot unlock the current pending request');
  f.codes[1].resolve('wxfile://current-codes.png');await flush();
  assert.equal(f.p.data.renderedPatternUrl,'wxfile://current-codes.png');
});

test('failed visible export remains retryable through the real tab control',async()=>{
  const f=setup();f.p._renderResultCanvas2d();f.ready[0].resolve();await flush();
  f.exports[0].reject(new Error('synthetic export failure'));await flush();
  assert.equal(f.p.data.renderedResultUrl,'');
  f.p.onTabChange({currentTarget:{dataset:{tab:'result'}}});await flush();
  assert.equal(f.ready.length,2,'a failed export must not leave the tab permanently marked complete');
  f.ready[1].resolve();await flush();f.exports[1].resolve('wxfile://retry.png');await flush();
  assert.equal(f.p.data.renderedResultUrl,'wxfile://retry.png');
});

test('completed previews are reused and failed detail load does not start rendering',async()=>{
  const f=setup();f.p.setData({renderedResultUrl:'wxfile://complete.png'});f.p.onShow();await flush();
  assert.equal(f.ready.length,0);assert.equal(f.codes.length,0);
  f.p.setData({renderedResultUrl:'',renderedPatternUrl:'',loadError:'Synthetic detail unavailable'});f.p.onShow();await flush();
  assert.equal(f.ready.length,0);assert.equal(f.codes.length,0);
});

for(const boundary of ['identity','unload'])test(`${boundary} blocks stale painting and automatic resume`,async()=>{
  const f=setup();f.p._renderResultCanvas2d();
  if(boundary==='identity')f.identity.clear();else f.p.onUnload();
  f.ready[0].resolve();await flush();f.p.onShow();await flush();
  assert.deepEqual(f.paints,[]);assert.equal(f.ready.length,1);assert.equal(f.exports.length,0);assert.equal(f.codes.length,0);
});
