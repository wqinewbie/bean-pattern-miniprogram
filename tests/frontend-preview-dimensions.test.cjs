'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const {fixture, flush} = require('./protocol-harness.cjs');

const frontend = process.env.SOURCE_ROOT || path.join(__dirname,'..');
const template = fs.readFileSync(path.join(frontend,'pages/preview/preview.wxml'),'utf8');
const subtitle = template.match(/<page-nav-bar\b[\s\S]*?\bsubtitle="([^"]+)"/)[1];
const summary = template.match(/<text\b([^>]*class="flow-summary"[^>]*)>([\s\S]*?)<\/text>/);
const summaryCondition = summary[1].match(/wx:if="{{(.*?)}}"/);
const cell = {id:'A1',hex:'#123456',r:18,g:52,b:86};

// Evaluate the two real WXML bindings against state produced by the page request handler.
function labels(page) {
  const value = expression => vm.runInNewContext(expression,{...page.data});
  const interpolate = text => text.replace(/{{(.*?)}}/g, (_, expression) => value(expression));
  return {title:interpolate(subtitle), summary:!page.data.loadError && (!summaryCondition || value(summaryCondition[1])) ? interpolate(summary[2]) : ''};
}

function record(id, grid, longAxis=1) {
  return {id,brand:'MARD',sourceType:'DRAW',drawingRevision:'1',gridSize:longAxis,mappedPixelData:JSON.stringify(grid)};
}

async function open(f,p,kind,id,data) {
  p.setData({sourceType:kind,boxId:kind==='BOX' ? id : null});
  p.loadDetail(kind,id);
  f.respond('/'+kind.toLowerCase()+'/detail/'+id,data);
  await flush();
}

test('an empty image-only saved record has no invented dimensions; actual one-cell and rectangular records retain theirs', async () => {
  const f=fixture(),p=f.preview();
  await open(f,p,'BOX','18',{...record('18',[]),sourceUrl:'https://synthetic.invalid/original.png'});
  assert.equal(p.data.loadError,'');
  assert.equal(p.data.currentPreviewUrl,'https://synthetic.invalid/original.png');
  assert.deepEqual(labels(p),{title:'',summary:''});
  const original='https://synthetic.invalid/retained-reference.png';
  await open(f,p,'HISTORY','26',{id:'26',gridSize:1,originalImageUrl:original});
  assert.equal(p.data.activeTab,'original');
  assert.equal(p.data.currentPreviewUrl,original);
  assert.deepEqual(labels(p),{title:'',summary:''});
  for (const [id,grid,dimensions,beads] of [
    ['19',[[cell]],'1×1',1], ['20',[[cell,cell,cell],[cell,cell,cell]],'3×2',6]
  ]) {
    await open(f,p,'BOX',id,record(id,grid));
    assert.equal(labels(p).title,'MARD · '+dimensions);
    assert.match(labels(p).summary.replaceAll(' ',''),new RegExp(dimensions+'格·1色·'+beads+'颗'));
  }
});

test('loading, failed, then retried detail never announces the previous shape', async () => {
  const f=fixture(),p=f.preview();
  await open(f,p,'BOX','21',record('21',[[cell]]));
  p.setData({boxId:'22'});
  p.loadDetail('BOX','22');
  assert.deepEqual(labels(p),{title:'',summary:''});
  assert.equal(p.data.hasPatternData,false);
  f.reject('/box/detail/22');await flush();
  assert.ok(p.data.loadError);
  assert.deepEqual(labels(p),{title:'',summary:''});
  p.onRetryLoad();f.respond('/box/detail/22',record('22',[[cell,cell]]));await flush();
  assert.equal(labels(p).title,'MARD · 2×1');
});

test('ragged row lengths refuse a partial preview and allow retry; an intact legacy compact draft remains readable', async () => {
  const f=fixture(),p=f.preview();
  await open(f,p,'BOX','23',record('23',[[cell],[cell,cell]]));
  assert.match(p.data.loadError,/网格/);
  assert.equal(p.data.hasPatternData,false);
  assert.equal(p._protocolBoxBaseline,null);
  assert.deepEqual(labels(p),{title:'',summary:''});
  p.onRetryLoad();f.respond('/box/detail/23',record('23',[[cell,cell],[cell,cell]]));await flush();
  assert.equal(labels(p).title,'MARD · 2×2');
  await open(f,p,'DRAFT','24',{id:'24',mappedPixelData:'{bad',gridData:'[[0,0],[0,0],[0,0]]',colorPalette:[{...cell,count:6}]});
  assert.equal(p.data.loadError,'');
  assert.equal(labels(p).title,'MARD · 2×3');
  assert.ok(!f.state.requests.some(r=>r.method==='POST'));
});

test('a fresh detail load leaves the old image, materials and late image errors behind, even when a URL is reused', async () => {
  const f=fixture(),p=f.preview();
  await open(f,p,'BOX','25',record('25',[[cell]]));
  const file='wxfile://synthetic-reused-path.png';
  p._setPreviewRaster('result',file);
  const oldVersion=p.data.previewImageVersions.result;
  const oldOriginalVersion=p.data.originalPreviewVersion;
  p.setData({originalUrl:file,currentPreviewUrl:file,mirroredOriginalUrl:file});
  p.loadDetail('BOX','25');
  assert.equal(p.data.renderedResultUrl,'');
  assert.equal(p.data.mirroredOriginalUrl,'');
  assert.equal(p.data.gridData.length,0);
  f.respond('/box/detail/25',{...record('25',[[cell,cell,cell]]),sourceUrl:file});await flush();
  p._setPreviewRaster('result',file);
  p.onPreviewRasterError({currentTarget:{dataset:{kind:'result',src:file,version:oldVersion}}});
  p.onOriginalPreviewError({currentTarget:{dataset:{src:file,version:oldOriginalVersion}}});
  assert.equal(labels(p).title,'MARD · 3×1');
  assert.equal(p.data.renderedResultUrl,file);
  assert.equal(p.data.originalPreviewError,false);
  assert.equal(p.data.currentPreviewUrl,file);
});
test('library labels separate actual grid shape from nominal legacy size and incomplete summaries', () => {
  const f = fixture();
  const normalize = f.load('utils/flow-library.js').normalize;
  const label = (kind, fields) => normalize(kind, {id:'7', name:'SYNTHETIC', ...fields}).dimensions;
  for (const kind of ['BOX','HISTORY','DRAFT']) {
    assert.equal(label(kind, {gridSize:1, mappedPixelData:'[]', originalImageUrl:'https://synthetic.invalid/example'}), '');
    assert.equal(label(kind, {gridWidth:72, gridSize:72}), '');
    assert.equal(label(kind, {gridWidth:2, gridHeight:2, mappedPixelData:'[[{}],[{},{}]]'}), '');
    assert.equal(label(kind, {gridSize:62, gridWidth:62, gridHeight:41}), '62 × 41');
    assert.equal(label(kind, {gridSize:62, mappedPixelData:'[[{"id":"A1"}]]'}), '1 × 1');
  }
  assert.equal(label('DRAFT',{gridSize:1, gridData:'[[0,0,0],[0,0,0]]',colorPalette:'[{"id":"A1"}]'}),'3 × 2');
});

test('adopted drafts and noneditable drawings hand off a copy without overwrite authority',async()=>{
  for(const [fields,editable] of [[{draftId:'31',drawingEditable:false},false],[{draftId:'31'},false],
    [{drawingEditable:false},false],[{drawingEditable:true,draftId:'31'},true],[{},true]]) {
    const f=fixture(),p=f.preview();
    await open(f,p,'BOX','85',{...record('85',[[cell,cell]],2),...fields});
    p.handleToggleEditMode();
    const key=new URL('https://local'+f.state.routes.at(-1)).searchParams.get('storageKey');
    const handoff=JSON.parse(f.values.get(key));
    assert.equal(handoff.isEditRevision,!editable);
    assert.equal(handoff.boxId,editable?'85':null);
    assert.equal(handoff.drawingRevision,editable?'1':undefined);
    assert.equal(handoff.gridData[0].length,2);
  }
});
