'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {fixture, flush, clone} = require('./protocol-harness.cjs');

const red = {id:'R25', hex:'#C9675E', name:'陶红'};
const material = [[red, null, red], [null, red, red]];

function currentPage() {
  const f = fixture();
  f.load('utils/safe-area.js').getSafeAreaLayout = () => ({navTop:88});
  f.load('utils/config.js').USE_STABLE_PATTERN_V1 = true;
  return {...f, p:f.result()};
}

test('a saved result link with explicit draft source retains only its draft ID', () => {
  const f = currentPage();
  f.p.onLoad({sourceType:'DRAFT', draftId:'9007199254740993', boxId:'7'});
  assert.deepEqual(f.state.routes, ['/pages/preview/preview?sourceType=DRAFT&draftId=9007199254740993']);
  assert.equal(f.state.requests.length, 0);
  assert.equal(f.p.data.boxId, null);
});

test('stored material cells override stale compact, RGB and size projections', async () => {
  const f = currentPage(), p = f.p;
  p.onLoad({sourceType:'HISTORY', boxId:'7', historyId:'21'});
  f.respond('/history/detail/21', {id:'21', sourceType:'DRAW', gridSize:1, colorCount:19,
    mappedPixelData:JSON.stringify(material), gridData:'broken', rgbData:[[[255,255,255]]], colorPalette:[{}]});
  await flush();
  assert.equal(p.data.boxId, null);
  assert.equal(p.data.historyId, '21');
  assert.equal(p.data.gridSize, 3);
  assert.equal(p.data.colorCount, 1);
  assert.equal(p.data.totalBeads, 4);
  assert.deepEqual(clone(p.data.gridData), [[0,-1,0],[-1,0,0]]);
  assert.deepEqual(clone(p.data.rgbData[0][0]), [201,103,94]);
});

test('a late old detail cannot supply content or actions after a new detail fails validation', async () => {
  const f = currentPage(), p = f.p;
  p.onLoad({boxId:'7'});
  const newer = p.loadDataFromServer('8', null, null, {}, '', '', '', '');
  assert.equal(p.data.hasPatternData, false);
  f.respond('/box/detail/8', {id:'7', mappedPixelData:material});
  await newer;
  f.respond('/box/detail/7', {id:'7', mappedPixelData:material});
  await flush();
  assert.match(p.data.stableConversionError, /编号/);
  assert.equal(p.data.isSaved, false);
  assert.deepEqual(clone(p.data.gridData), []);
  assert.equal(p.data.boxId, null);
});

test('a finished record with no usable beads cannot display old artwork or a saved action', async () => {
  for (const rows of [[[{}]], [[null]], [[{isExternal:true}]], [[red],[]]]) {
    const f = currentPage(), p = f.p;
    p.onLoad({boxId:'7'});
    f.respond('/box/detail/7', {id:7, mappedPixelData:rows});
    await flush();
    assert.match(p.data.stableConversionError, /材料/);
    assert.equal(p.data.hasPatternData, false);
    assert.equal(p.data.isSaved, false);
  }
});

test('direct preview binds actions only to the confirmed record and its returned relationships', async () => {
  for (const type of ['BOX','HISTORY']) {
    const f = currentPage(), p = f.preview();
    const id = type === 'BOX' ? '7' : '21';
    const url = '/' + type.toLowerCase() + '/detail/' + id;
    p.onLoad({sourceType:type, boxId:'7', historyId:'21', draftId:'31'});
    f.respond(url, {id, mappedPixelData:material});
    await flush();
    assert.equal(p.data.boxId, type === 'BOX' ? '7' : null);
    assert.equal(p.data.historyId, type === 'HISTORY' ? '21' : null);
    assert.equal(p.data.draftId, null);
    p.loadDetail(type, id);
    assert.equal(p.data.hasPatternData, false);
    f.respond(url, {id:'9', mappedPixelData:material});
    await flush();
    assert.match(p.data.loadError, /编号/);
    assert.equal(p.data.boxId, null);
    assert.equal(p.data.historyId, null);
    assert.equal(p.data.isSaved, false);
    assert.equal(p.data.canEnterFocusMode, false);
  }
});
