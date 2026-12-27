'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture}=require('./protocol-harness.cjs');

function pickerFixture(ready) {
  const f=fixture(),p=f.page;
  f.wx.vibrateShort=()=>{};
  Object.assign(p.data,{tool:'picker',showMagnifier:false,activeLayer:'canvas',colors:['#123456','#ABCDEF'],
    canvasWidth:30,canvasHeight:20,canvasOffsetX:0,canvasOffsetY:0,canvasScale:1,currentColor:'#ABCDEF'});
  p._canvasAreaRect={left:0,top:0};
  let complete,overlays=0;
  p._createCompositeCanvas=(x,y,callback)=>{complete=callback;if(ready)callback({syntheticNativeCanvas:true});};
  p._showMagnifier=()=>{overlays++;p.setData({showMagnifier:true,magnifierColor:'#123456'});};
  const touches=[{clientX:5,clientY:15}];
  p.handleTouchStart({detail:{touches,timeStamp:100}});
  p.handleTouchEnd({detail:{touches:[],changedTouches:touches,timeStamp:180}});
  return {p,complete:()=>complete({syntheticLateNativeCanvas:true}),overlays:()=>overlays};
}

test('completed eyedropper permits the very first following pen stroke to change real PixelStore',()=>{
  const {p}=pickerFixture(true);
  assert.equal(p.data.currentColor,'#123456');
  assert.equal(p.data.tool,'pen');
  p.data.currentColor='#ABCDEF';
  p._pendingDrawPos={row:1,col:0};
  p._colorUsageMap=p._pixelStore.getColorUsageMap();
  p._nonWhiteCount=6;
  p._beginStrokeUndo=()=>{p._strokeUndoCells=new Map();};
  p._queueRenderChangedPixels=()=>{};
  assert.equal(p._startPendingDrawStroke(),true,'first post-picker stroke must not be silently dropped');
  assert.equal(p._getPixelColor(1,0),'#ABCDEF');
});

test('quick picker release selects stored material and ignores a late native capture',()=>{
  const f=pickerFixture(false);
  assert.equal(f.p.data.currentColor,'#123456');
  assert.equal(f.p.data.tool,'pen');
  assert.equal(f.p._isDrawing,false);
  assert.equal(f.p.data.showMagnifier,false);
  f.complete();
  assert.equal(f.overlays(),0,'late capture must not reopen a finished picker');
  assert.equal(f.p._cachedCompositeCanvas,null);
});

test('direct picker distinguishes an opaque white bead from an erased cell', () => {
  const { page } = fixture();
  Object.assign(page.data, { tool: 'picker', activeLayer: 'canvas', currentColor: '#123456' });
  page._pixelStore.setPixelHex(1, 0, '');
  page._paintPixel(1, 0);
  assert.equal(page.data.tool, 'picker');
  assert.equal(page.data.currentColor, '#123456');

  page._pixelStore.setPixelHex(1, 0, '#FFFFFF');
  page._paintPixel(1, 0);
  assert.equal(page.data.currentColor, '#FFFFFF');
  assert.equal(page.data.currentCode, page._getColorCode('#FFFFFF'));
  assert.equal(page.data.tool, 'pen');
});
