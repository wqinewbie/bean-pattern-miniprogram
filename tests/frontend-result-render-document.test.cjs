'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {fixture, flush} = require('./protocol-harness.cjs');
const renderer = require('../utils/canvas2d/renderers/resultRenderer');

// Real page, document application, ownership and cell renderer. Only native
// component readiness/geometry and export initiation are controlled here.
function setup() {
  const f = fixture(), ready = [], rects = [], paints = [], exports = [];
  const ctx = {fillStyle: '', clearRect() {}, fillRect() { paints.push(this.fillStyle); }};
  const comp = {resizeSync() {}, getContext: () => ({ctx})};
  Object.assign(f.load('utils/canvas2d/controller.js'), {waitCanvas2dReady: () => new Promise((resolve, reject) => {
    ready.push({resolve: () => resolve({comp, ctx}), reject});
  })});
  Object.assign(f.load('utils/canvas2d/renderers/resultRenderer.js'), renderer);
  Object.assign(f.load('utils/canvas2d/size-strategies.js'), {previewSize: () => 120});
  f.wx.createSelectorQuery = () => {
    const query = {in() { return query; }, select() { return query; },
      boundingClientRect(callback) { rects.push(callback); return query; }, exec() {}};
    return query;
  };
  const p = f.result();
  p._warmOriginalImage = () => {}; // unrelated original-image prefetch
  p.generateResultPreviewImage = () => exports.push(p.data.rgbData[0][0][0]);
  function apply(red) {
    p._applyResultData({core: {gridSize: 2, mappedPixelData: [], gridData: [[0,0]],
      colorPalette: [{id:'SYNTHETIC',r:red,g:20,b:30}], rgbData: [[[red,20,30],[red,20,30]]],
      colorStats: [], totalBeads: 2, colorCount: 1, hasRgbData: true, hasPatternData: true},
      ui: {activeTab:'result'}, render: {autoRender:false}});
  }
  apply(110);
  const lifecycle = f.patternOp.withOwner({});
  const finishRect = i => rects[i]({width:120,height:120});
  const colors = () => paints.filter(color => color.startsWith('rgb('));
  return {...f, p, ready, rects, paints, exports, apply, lifecycle, finishRect, colors};
}

test('replacement document can render while the old component is still pending', async t => {
  const f=setup(); f.p._renderResultCanvas2d(true); f.apply(210); f.p._renderResultCanvas2d(true);
  assert.equal(f.ready.length,2,'old wait must not block the new document');
  f.ready[1].resolve(); await flush(); f.finishRect(0); await flush();
  f.ready[0].resolve(); await flush();
  t.diagnostic(JSON.stringify({paintedCells:f.colors(),exportedDocument:f.exports}));
  assert.deepEqual(f.colors(),['rgb(210,20,30)','rgb(210,20,30)']);
  assert.equal(f.rects.length,1); assert.deepEqual(f.exports,[210]);
});

test('a late old geometry callback cannot overwrite the replacement canvas or claim completion', async t => {
  const f=setup(); f.p._renderResultCanvas2d(true); f.ready[0].resolve(); await flush();
  f.apply(210); f.p._renderResultCanvas2d(true);
  // Always deliver the stale callback, including on the unfixed implementation.
  f.finishRect(0); await flush();
  t.diagnostic(JSON.stringify({paintedByOldCallback:f.colors(),newDocumentMarkedRendered:f.p.data.resultRendered,exportedDocument:f.exports}));
  assert.deepEqual(f.colors(),[]); assert.equal(f.p.data.resultRendered,false); assert.deepEqual(f.exports,[]);
  f.ready[1].resolve(); await flush(); f.finishRect(1); await flush();
  assert.deepEqual(f.colors(),['rgb(210,20,30)','rgb(210,20,30)']); assert.deepEqual(f.exports,[210]);
});

test('old readiness failure cannot release the newer document render lock', async () => {
  const f=setup(); f.p._renderResultCanvas2d(true); f.apply(210); f.p._renderResultCanvas2d(true);
  assert.equal(f.ready.length,2,'new document has its own pending render');
  f.ready[0].reject(new Error('synthetic old component unavailable')); await flush();
  f.p._renderResultCanvas2d(true); assert.equal(f.ready.length,2,'current pending render is reused');
  f.ready[1].resolve(); await flush(); f.finishRect(0); await flush();
  assert.deepEqual(f.colors(),['rgb(210,20,30)','rgb(210,20,30)']);
});

test('hide and return discard the old geometry callback and automatically resume the unfinished preview', async () => {
  const f=setup(); f.p._renderResultCanvas2d(true); f.ready[0].resolve(); await flush();
  f.lifecycle.onHide.call(f.p); f.p.onShow(); f.finishRect(0); await flush();
  assert.deepEqual(f.colors(),[]); assert.equal(f.p.data.resultRendered,false);
  assert.equal(f.state.timers.length,1,'page return schedules its unfinished preview');
  f.state.timers.shift()(); f.ready[1].resolve(); await flush(); f.finishRect(1); await flush();
  assert.deepEqual(f.colors(),['rgb(110,20,30)','rgb(110,20,30)']);
});

for (const boundary of ['identity','unload']) test(`${boundary} invalidation prevents native painting of retained private data`, async () => {
  const f=setup(); f.p._renderResultCanvas2d(true); f.ready[0].resolve(); await flush();
  if (boundary==='identity') f.identity.clear(); else f.lifecycle.onUnload.call(f.p);
  f.finishRect(0); await flush();
  assert.deepEqual(f.colors(),[]); assert.deepEqual(f.exports,[]);
});

test('same-document duplicates coalesce and invalid geometry permits a normal retry', async () => {
  const f=setup(); f.p._renderResultCanvas2d(true); f.p._renderResultCanvas2d(true);
  assert.equal(f.ready.length,1); f.ready[0].resolve(); await flush(); f.rects[0](null); await flush();
  assert.equal(f.p.data.resultRendered,false); assert.deepEqual(f.colors(),[]);
  f.p._renderResultCanvas2d(true); f.ready[1].resolve(); await flush(); f.finishRect(1); await flush();
  assert.equal(f.p.data.resultRendered,true); assert.deepEqual(f.exports,[110]);
  assert.deepEqual(f.colors(),['rgb(110,20,30)','rgb(110,20,30)']);
});
