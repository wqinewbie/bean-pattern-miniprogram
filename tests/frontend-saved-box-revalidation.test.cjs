'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture,flush,clone}=require('./protocol-harness.cjs');
const detail='/box/detail/7';
function setup(kind='beta') {
  const f=fixture(),p=kind==='beta'?f.tempBetaResult():kind==='result'?f.result():f.preview();
  Object.assign(p.data,{boxId:'7',isSaved:true,canEnterFocusMode:true,name:'Retained synthetic',resultImageUrl:'wxfile://retained-effect',colorNumberImageUrl:'wxfile://retained-codes'});
  p.data.gridData=[['A1','A2']];
  const save=()=>kind==='beta'?p.onSaveToBox():p.onSaveToMyPatterns();
  return {...f,p,save};
}
function noSuccess(f){assert.equal(f.state.toasts.some(t=>t.icon==='success'||/^已保存/.test(t.title)),false);assert.equal(f.state.routes.length,0);assert.equal(f.state.requests.some(r=>r.method!=='GET'),false);}

test('a truncated saved AI grid cannot confirm a cached save or replace the current drawing', async () => {
  for (const kind of ['beta', 'preview', 'result']) {
    const f = setup(kind);
    const before = clone(f.p.data.gridData);
    const saving = f.save();
    await flush();
    f.respond(detail, {id:'7', resultKind:'AI_DESIGN_PREVIEW', gridWidth:2, gridHeight:1,
      mappedPixelData:JSON.stringify([[{id:'A1',hex:'#123456'}]])});
    await saving;
    noSuccess(f);
    assert.deepEqual(clone(f.p.data.gridData), before);
    assert.equal(f.p.data.boxId, '7');
    assert.match(f.p.data.flowSaveError, /尺寸与网格不一致/);
  }
});

for(const kind of ['beta','result','preview']) test(`${kind}: previously saved then deleted box cannot report success or recreate`,async()=>{
  const f=setup(kind),before=clone(f.p.data),work=f.save();await flush();
  assert.equal(f.requests(detail,'GET').length,1,'cached saved id must be revalidated');
  f.error(detail,'图纸不存在',200,null,1);await work;
  noSuccess(f);assert.equal(f.p.data.boxId,null);assert.equal(f.p.data.isSaved,false);assert.equal(f.p.data.canEnterFocusMode,false);
  assert.deepEqual(clone(f.p.data.gridData),before.gridData);assert.equal(f.p.data.resultImageUrl,before.resultImageUrl);assert.equal(f.p.data.colorNumberImageUrl,before.colorNumberImageUrl);
  assert.match(f.p.data.flowSaveError,/删除|不可访问/);assert.equal(f.p.data.savingToBox,false);
});

test('lost detail response retains cached linkage and canvas, retry checks once and does not create',async()=>{
  const f=setup(),work=f.save();await flush();assert.equal(f.requests(detail).length,1);
  f.reject(detail);await work;noSuccess(f);assert.equal(f.p.data.boxId,'7');assert.equal(f.p.data.isSaved,true);assert.ok(f.p.data.flowSaveError);
  const retry=f.save();await flush();f.respond(detail,{id:'7',name:'Retained synthetic'});await retry;
  assert.equal(f.requests(detail).length,2);assert.equal(f.state.toasts.filter(t=>t.icon==='success').length,1);assert.equal(f.state.requests.some(r=>r.method!=='GET'),false);
});

test('duplicate focus click waits for one owner-verified detail read before navigating',async()=>{
  const f=setup(),work=f.p.onEnterImmersive();f.p.onEnterImmersive();await flush();
  assert.equal(f.requests(detail).length,1);assert.equal(f.state.routes.length,0);
  f.respond(detail,{id:'7'});await work;assert.deepEqual(f.state.routes,['/pages/focus-mode/focus-mode?boxId=7']);
});

test('denied existing box is unlinked without writes; mismatched detail never reports success',async()=>{
  const f=setup(),work=f.save();await flush();assert.equal(f.requests(detail).length,1);f.error(detail,'无权访问',200,null,1);await work;
  noSuccess(f);assert.equal(f.p.data.boxId,null);
  const g=setup(),other=g.save();await flush();assert.equal(g.requests(detail).length,1);g.respond(detail,{id:'8'});await other;
  noSuccess(g);assert.equal(g.p.data.boxId,'7');assert.ok(g.p.data.flowSaveError);
});

test('late deleted response cannot unlink a replacement saved box',async()=>{
  const f=setup(),work=f.save();await flush();assert.equal(f.requests(detail).length,1);
  f.p.setData({boxId:'8',name:'Replacement',isSaved:true});f.error(detail,'图纸不存在',200,null,1);await work;
  noSuccess(f);assert.equal(f.p.data.boxId,'8');assert.equal(f.p.data.name,'Replacement');assert.equal(f.p.data.isSaved,true);assert.equal(f.p.data.flowSaveError,'');
});

test('late success for previous AI grid cannot navigate after displayed version changes',async()=>{
  const f=setup(),work=f.p.onEnterImmersive();await flush();assert.equal(f.requests(detail).length,1);
  f.p._betaGridSha256='b'.repeat(64);f.respond(detail,{id:'7'});await work;noSuccess(f);
});

test('late deleted response from a previous account cannot mutate replacement page state',async()=>{
  const f=setup(),work=f.save();await flush();assert.equal(f.requests(detail).length,1);
  f.values.set('sessionId','SYNTHETIC_OWNER_B');f.p.setData({boxId:'8',isSaved:true});f.error(detail,'图纸不存在',200,null,1);await work;
  noSuccess(f);assert.equal(f.p.data.boxId,'8');assert.equal(f.p.data.isSaved,true);
});
