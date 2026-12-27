'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {fixture, flush} = require('./protocol-harness.cjs');
const renderer = require('../utils/canvas2d/renderers/resultRenderer');

const rgb = [[10,20,30],[40,50,60],[70,80,90],[100,110,120],[130,140,150],[160,170,180]];
const palette = rgb.map((v,i) => ({id:'SYNTHETIC_'+i,r:v[0],g:v[1],b:v[2],count:1}));
function context() {
  const cells=[];
  return {cells,fillStyle:'',clearRect(){},fillRect(x,y,w,h){
    if(this.fillStyle.startsWith('rgb('))cells.push({color:this.fillStyle,x,y,w,h});
  }};
}
function expectedColors(indices=[0,1,2,3,4,5]) { return indices.map(i=>'rgb('+rgb[i].join(',')+')'); }

for(const [cols,rows] of [[3,2],[2,3]]) test(`real result-page memory loading preserves flat RGB ${cols}x${rows}`,async t=>{
  const f=fixture(),ctx=context(),comp={resizeSync(){},getContext:()=>({ctx})};
  Object.assign(f.load('utils/canvas2d/controller.js'),{waitCanvas2dReady:async()=>({comp,ctx})});
  Object.assign(f.load('utils/canvas2d/renderers/resultRenderer.js'),renderer);
  Object.assign(f.load('utils/canvas2d/size-strategies.js'),{previewSize:()=>180});
  f.wx.createSelectorQuery=()=>{const q={in(){return q;},select(){return q;},boundingClientRect(cb){q.deliver=cb;return q;},exec(){q.deliver({width:180});}};return q;};
  const p=f.result();p._warmOriginalImage=()=>{};p.generatePatternPreviewImage=()=>{};p.generateResultPreviewImage=()=>{};
  const grid=Array.from({length:rows},(_,y)=>Array.from({length:cols},(_,x)=>y*cols+x));
  p.loadDataFromMemory({gridSize:Math.max(cols,rows),gridData:grid,colorPalette:palette,rgbData:rgb.flat()});
  p._renderResultCanvas2d(true);await flush();
  t.diagnostic(JSON.stringify({layout:p._resultLayout2d&&{rows:p._resultLayout2d.rows,cols:p._resultLayout2d.cols},painted:ctx.cells}));
  assert.equal(p._resultLayout2d.cols,cols);assert.equal(p._resultLayout2d.rows,rows);
  assert.deepEqual(ctx.cells.map(v=>v.color),expectedColors());
  assert.equal(p.data.resultRendered,true);
});

test('flat rectangular RGB respects transparent cells at their original positions',()=>{
  const ctx=context();const layout=renderer.renderResult(ctx,{rgbData:rgb.flat(),gridData:[[0,-1,2],[3,4,5]],colorPalette:palette},{width:180,height:120});
  assert.equal(layout.cols,3);assert.equal(layout.rows,2);
  assert.deepEqual(ctx.cells.map(v=>v.color),expectedColors([0,2,3,4,5]));
  assert.deepEqual(ctx.cells.map(v=>[v.x,v.y,v.w,v.h]),[[0,0,60,60],[120,0,60,60],[0,60,60,60],[60,60,60,60],[120,60,60,60]]);
});

test('explicit RGB dimensions preserve rectangles when there is no palette grid',()=>{
  const ctx=context();const layout=renderer.renderResult(ctx,{rgbData:rgb.flat(),rgbWidth:3,rgbHeight:2},{width:180,height:120});
  assert.equal(layout.cols,3);assert.equal(layout.rows,2);assert.deepEqual(ctx.cells.map(v=>v.color),expectedColors());
});

test('a conflicting flat RGB count falls back to the complete saved palette grid',()=>{
  const ctx=context();const layout=renderer.renderResult(ctx,{rgbData:rgb.slice(0,4).flat(),gridData:[[0,1,2],[3,4,5]],colorPalette:palette},{width:180,height:120});
  assert.equal(layout.debug.branch,'legacy-grid');
  assert.equal(layout.cols,3);assert.equal(layout.rows,2);assert.deepEqual(ctx.cells.map(v=>v.color),expectedColors());
});

test('non-square or partial RGB without dimensions is not silently truncated or padded',()=>{
  for(const values of [rgb.flat(),rgb.flat().slice(0,10)]){
    const ctx=context();const layout=renderer.renderResult(ctx,{rgbData:values},{width:180,height:120});
    assert.equal(layout.empty,true);assert.deepEqual(ctx.cells,[]);
  }
});

test('legacy exact square and genuine one-cell RGB retain compatibility',()=>{
  for(const [values,size] of [[rgb.slice(0,4).flat(),2],[rgb[0],1]]){
    const ctx=context();const layout=renderer.renderResult(ctx,{rgbData:values},{width:120,height:120});
    assert.equal(layout.rows,size);assert.equal(layout.cols,size);assert.equal(ctx.cells.length,size*size);assert.equal(layout.empty,false);
  }
});

test('hex-only materials render in mapped and indexed grids without filling erased cells', () => {
  const first = Object.freeze({id:'P5',hex:'#ee8c3e'});
  const white = Object.freeze({id:'T1',hex:'#FFFFFF'});
  const empty = Object.freeze({isExternal:true});
  const inputs = [{mappedPixelData:[[first,empty,white]]}, {gridData:[[0,-1,1]],colorPalette:[first,white]}];
  for (const input of inputs) {
    const ctx = context();
    renderer.renderResult(ctx,input,{width:30,height:10});
    assert.deepEqual(ctx.cells.map(p=>[p.x,p.color]),[[0,'rgb(238,140,62)'],[20,'rgb(255,255,255)']]);
  }
});
