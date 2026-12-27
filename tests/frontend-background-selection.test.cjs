'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture}=require('./protocol-harness.cjs');
const HistoryManager=require('../utils/canvas2d/HistoryManager.js');
function backgroundFixture() {
  const f=fixture(),p=f.page,choices=[],metadata=[],commits=[];
  Object.assign(p.data,{backgroundImage:'synthetic-original',backgroundImageWidth:80,backgroundImageHeight:40,
    showBackground:true,backgroundMirror:false});
  f.wx.chooseImage=o=>choices.push(o);
  f.wx.getImageInfo=o=>metadata.push(o);
  let snapshots=0;
  p._saveState=()=>{snapshots++;};
  p._commitState=()=>commits.push({image:p.data.backgroundImage,width:p.data.backgroundImageWidth,height:p.data.backgroundImageHeight});
  return {...f,choices,metadata,commits,snapshots:()=>snapshots};
}
test('decode failure and native cancellation preserve original background, dimensions and pixels without success',()=>{
  const f=backgroundFixture(),before=JSON.stringify(f.page._pixelStore.toGridData());
  f.page.onChooseBackground();f.choices[0].success({tempFilePaths:['synthetic-broken.png']});
  assert.equal(f.page.data.backgroundImage,'synthetic-original','selection must be staged until decoding');
  f.metadata[0].fail({errMsg:'getImageInfo:fail invalid image'});
  assert.equal(f.page.data.backgroundImage,'synthetic-original');
  assert.equal(f.page.data.backgroundImageWidth,80);assert.equal(f.page.data.backgroundImageHeight,40);
  assert.equal(f.snapshots(),0);assert.equal(f.commits.length,0);
  assert.equal(JSON.stringify(f.page._pixelStore.toGridData()),before);
  assert.equal(f.state.toasts.some(t=>t.icon==='success'),false);
  assert.match(f.state.toasts[0].title,/保留/);
  f.state.toasts.length=0;f.page.onChooseBackground();f.choices[1].fail({errMsg:'chooseImage:fail cancel'});
  assert.equal(f.state.toasts.length,0);assert.equal(f.page.data.backgroundImage,'synthetic-original');
});
test('only latest decoded selection commits image and dimensions together; old metadata cannot erase them',()=>{
  const f=backgroundFixture();
  f.page.onChooseBackground();f.choices[0].success({tempFilePaths:['synthetic-A']});
  f.page.onChooseBackground();f.choices[1].success({tempFilePaths:['synthetic-B']});
  f.metadata[1].success({width:64,height:32});
  assert.deepEqual(f.commits,[{image:'synthetic-B',width:64,height:32}]);
  f.metadata[0].success({width:120,height:90});
  assert.equal(f.page.data.backgroundImage,'synthetic-B');assert.equal(f.snapshots(),1);assert.equal(f.commits.length,1);
  f.page._updateBackgroundImageInfo('synthetic-obsolete');f.metadata[2].fail({errMsg:'old read failed'});
  assert.equal(f.page.data.backgroundImageWidth,64);assert.equal(f.page.data.backgroundImageHeight,32);
});
test('clearing current background invalidates an in-flight selection and prevents late resurrection',()=>{
  const f=backgroundFixture();
  f.page.onChooseBackground();f.choices[0].success({tempFilePaths:['synthetic-pending']});
  f.page.onClearBackground();assert.equal(f.page.data.backgroundImage,'');
  f.metadata[0].success({width:64,height:64});
  assert.equal(f.page.data.backgroundImage,'');assert.equal(f.page.data.backgroundImageWidth,0);
  assert.equal(f.commits.length,1,'only explicit clear committed');assert.equal(f.state.toasts.length,1,'no late success notice');
});

test('real history clear undo and redo restore image dimensions together without altering PixelStore',()=>{
  const f=fixture(),p=f.page;p._history=new HistoryManager();
  Object.assign(p.data,{backgroundImage:'synthetic-valid',backgroundImageWidth:80,backgroundImageHeight:40,
    showBackground:true,backgroundMirror:false,activeLayer:'canvas'});
  const pixels=JSON.stringify(p._pixelStore.toGridData());
  p.onClearBackground();assert.equal(p.data.backgroundImage,'');assert.equal(p.data.backgroundImageWidth,0);
  p.onUndo();assert.equal(p.data.backgroundImage,'synthetic-valid');
  assert.equal(p.data.backgroundImageWidth,80);assert.equal(p.data.backgroundImageHeight,40);
  assert.equal(JSON.stringify(p._pixelStore.toGridData()),pixels);
  p.onRedo();assert.equal(p.data.backgroundImage,'');assert.equal(p.data.backgroundImageWidth,0);assert.equal(p.data.backgroundImageHeight,0);
  assert.equal(JSON.stringify(p._pixelStore.toGridData()),pixels);
});

test('local recovery restores background dimensions for both resized and same-size canvases',()=>{
  for (const resize of [false,true]) {
    const f=fixture(),p=f.page;
    Object.assign(p.data,{backgroundImage:'synthetic-local',backgroundImageWidth:80,backgroundImageHeight:40,showBackground:true});
    const snapshot=p._createRecoveryStateObject(),pixels=JSON.stringify(p._pixelStore.toGridData());
    Object.assign(p.data,{backgroundImage:'',backgroundImageWidth:0,backgroundImageHeight:0});
    if(resize)Object.assign(p.data,{gridSize:4,gridRows:4});
    p._restoreState(snapshot);
    assert.equal(p.data.backgroundImage,'synthetic-local');assert.equal(p.data.backgroundImageWidth,80);assert.equal(p.data.backgroundImageHeight,40);
    assert.equal(JSON.stringify(p._pixelStore.toGridData()),pixels);
  }
});

test('older local background recovery reads missing dimensions without replacing preserved image or pixels',()=>{
  const f=fixture(),p=f.page;let pending;
  Object.assign(p.data,{backgroundImage:'synthetic-legacy',backgroundImageWidth:80,backgroundImageHeight:40,showBackground:true});
  const snapshot=p._createRecoveryStateObject(),pixels=JSON.stringify(p._pixelStore.toGridData());
  delete snapshot.backgroundImageWidth;delete snapshot.backgroundImageHeight;
  Object.assign(p.data,{backgroundImage:'',backgroundImageWidth:0,backgroundImageHeight:0});
  f.wx.getImageInfo=o=>{pending=o;};
  p._restoreState(snapshot);
  assert.ok(pending,'legacy background needs actual native metadata retrieval');assert.equal(pending.src,'synthetic-legacy');
  pending.success({width:80,height:40});
  assert.equal(p.data.backgroundImage,'synthetic-legacy');assert.equal(p.data.backgroundImageWidth,80);assert.equal(p.data.backgroundImageHeight,40);
  assert.equal(JSON.stringify(p._pixelStore.toGridData()),pixels);
});
