'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {fixture,flush}=require('./protocol-harness.cjs');
const renderer=require('../utils/canvas2d/renderers/resultRenderer');

// Actual page/lifecycle/renderer with controlled image-error and export delivery.
// No claim of native image loading, file eviction or button interaction.
function setup(){
  const f=fixture(),ready=[],exports=[],codes=[],paints=[];
  const ctx={fillStyle:'',clearRect(){},fillRect(){if(this.fillStyle.startsWith('rgb('))paints.push(this.fillStyle);}};
  const comp={resizeSync(){},exportTempFilePath:()=>new Promise((resolve,reject)=>exports.push({resolve,reject})),release(){}};
  Object.assign(f.load('utils/canvas2d/controller.js'),{waitCanvas2dReady:()=>new Promise(resolve=>ready.push(()=>resolve({comp,ctx})))});
  Object.assign(f.load('utils/canvas2d/renderers/resultRenderer.js'),renderer);
  Object.assign(f.load('utils/canvas2d/size-strategies.js'),{previewSize:()=>120});
  const p=f.preview();p.selectComponent=()=>comp;
  p.setData({hasPatternData:true,hasResultData:true,resultRendered:true,activeTab:'result',
    renderedResultUrl:'wxfile://missing-result.png',renderedPatternUrl:'wxfile://existing-codes.png',
    gridData:[[0,0]],colorPalette:[{id:'SYNTHETIC',r:31,g:57,b:93}]});
  p.exportFlowImage=kind=>{assert.equal(kind,'codes');return new Promise((resolve,reject)=>codes.push({resolve,reject}));};
  const event=(kind,src,version=0)=>({currentTarget:{dataset:{kind,src,version}},detail:{errMsg:'controlled missing image'}});
  const retry=kind=>p.onRetryPreviewImage({currentTarget:{dataset:{kind}}});
  return {...f,p,ready,exports,codes,paints,event,retry};
}

test('current image bindings expose failure state and an explicit local-preview retry',()=>{
  const text=fs.readFileSync(path.join(__dirname,'../pages/preview/preview.wxml'),'utf8');
  for(const kind of ['result','pattern']){
    assert.match(text,new RegExp('<image[^>]*data-kind="'+kind+'"[^>]*binderror="onPreviewRasterError"'));
    assert.match(text,new RegExp('<button[^>]*data-kind="'+kind+'"[^>]*bindtap="onRetryPreviewImage"'));
  }
});

test('failed result image preserves grid, waits for user, then redraws once without any request',async()=>{
  const f=setup(),grid=f.p.data.gridData,palette=f.p.data.colorPalette;
  const stale=f.event('result',f.p.data.renderedResultUrl);f.p.onPreviewRasterError(stale);
  assert.equal(f.p.data.previewImageErrors.result,true);assert.equal(f.p.data.renderedResultUrl,'');
  assert.equal(f.p.data.renderedPatternUrl,'wxfile://existing-codes.png');assert.equal(f.p.data.resultRendered,false);
  f.p.onShow();await flush();assert.equal(f.ready.length,0,'no automatic image-error retry loop');
  f.retry('result');f.retry('result');assert.equal(f.ready.length,1);
  f.ready[0]();await flush();assert.deepEqual(f.paints,['rgb(31,57,93)','rgb(31,57,93)']);
  f.exports[0].resolve('wxfile://missing-result.png');await flush();
  assert.equal(f.p.data.previewImageErrors.result,false);assert.equal(f.p.data.renderedResultUrl,'wxfile://missing-result.png');
  f.p.onPreviewRasterError(stale);assert.equal(f.p.data.previewImageErrors.result,false,'late prior attempt ignored even if path reused');
  assert.equal(f.p.data.gridData,grid);assert.equal(f.p.data.colorPalette,palette);assert.deepEqual(f.state.requests,[]);
});

test('codes retry rejects empty export, retains an actionable error and can retry again',async()=>{
  const f=setup();f.p.setData({activeTab:'pattern'});
  f.p.onPreviewRasterError(f.event('pattern','wxfile://existing-codes.png'));
  assert.equal(f.p.data.previewImageErrors.pattern,true);assert.equal(f.p.data.renderedPatternUrl,'');
  f.retry('pattern');f.codes[0].resolve('');await flush();
  assert.equal(f.p.data.previewImageErrors.pattern,true);assert.equal(f.p.data.renderedPatternUrl,'');
  f.retry('pattern');assert.equal(f.codes.length,2);f.codes[1].resolve('wxfile://fresh-codes.png');await flush();
  assert.equal(f.p.data.previewImageErrors.pattern,false);assert.equal(f.p.data.renderedPatternUrl,'wxfile://fresh-codes.png');
  assert.equal(f.p.data.renderedResultUrl,'wxfile://missing-result.png');assert.deepEqual(f.state.requests,[]);
});

test('stale URLs, malformed kind/version and hidden or invalid identities cannot clear current previews',()=>{
  for(const boundary of ['old-url','old-version','bad-kind','hidden','identity','unload']){
    const f=setup(),url=f.p.data.renderedResultUrl;
    let event=f.event('result',url);
    if(boundary==='old-url')event=f.event('result','wxfile://older.png');
    if(boundary==='old-version')event=f.event('result',url,-1);
    if(boundary==='bad-kind')event=f.event('original',url);
    if(boundary==='hidden')f.p.onHide();
    if(boundary==='identity')f.identity.clear();
    if(boundary==='unload')f.p.onUnload();
    const snapshot=JSON.stringify(f.p.data);f.p.onPreviewRasterError(event);f.retry('result');
    assert.equal(JSON.stringify(f.p.data),snapshot,boundary);assert.equal(f.ready.length,0);
  }
});

test('result rerender failure shows the same retry state; existing tab can retry it',async()=>{
  const f=setup();f.p.onPreviewRasterError(f.event('result',f.p.data.renderedResultUrl));f.retry('result');
  f.ready[0]();await flush();f.exports[0].reject(new Error('controlled export failure'));await flush();
  assert.equal(f.p.data.previewImageErrors.result,true);assert.equal(f.p.data.resultRendered,false);
  f.p.onTabChange({currentTarget:{dataset:{tab:'result'}}});assert.equal(f.ready.length,2);
  f.ready[1]();await flush();f.exports[1].resolve('wxfile://retry-result.png');await flush();
  assert.equal(f.p.data.previewImageErrors.result,false);assert.equal(f.p.data.renderedResultUrl,'wxfile://retry-result.png');
});

test('canvas startup error unlocks the saved grid and a superseded render cannot replace its retry', async () => {
  const f = setup();
  const p = f.p;
  p.setData({initialLoading:true, renderedResultUrl:'', resultRendered:false});
  const first = p._renderResultCanvas2d();
  const version = p.data.previewImageVersions.result;
  const error = {currentTarget:{id:'resultCanvas2dComp',dataset:{version}}};
  p.onCanvas2dError(error);
  assert.equal(p.data.initialLoading,false);
  assert.equal(p.data.previewImageErrors.result,true);
  f.retry('result');
  assert.equal(f.ready.length,2);
  p.onCanvas2dError(error);
  assert.equal(p.data.previewImageErrors.result,false);
  f.ready[1]();
  await flush();
  f.exports[0].resolve('wxfile://retry-effect.png');
  await flush();
  f.ready[0]();
  await first;
  assert.equal(p.data.renderedResultUrl,'wxfile://retry-effect.png');
  assert.equal(f.exports.length,1);
  assert.deepEqual(f.state.requests,[]);
});
