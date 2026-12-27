'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,flush}=require('./protocol-harness.cjs');
const BIG='9007199254740993';

async function listed(kind,id) {
  const f=fixture(),page=f.standaloneList(kind);
  const work=kind==='draft'?page.loadDrafts(true):page.loadHistory(true);await flush();
  const read=f.state.requests.find(r=>r.method==='GET' && r.url.includes('/'+kind+'/list?'));
  assert.ok(read,'actual list request is sent');
  f.respond(read,{list:[{id,name:'Synthetic list record',sourceType:'DRAW',brand:'MARD'}],total:1,hasMore:false});
  await work;
  assert.equal(page.data.loadError,'');
  return {f,page};
}

async function remove(kind,f,page,id) {
  const event={currentTarget:{dataset:{id:String(id)}}};
  if(kind==='draft')page.onDeleteDraft(event);else page.onDelete(event);
  if(f.state.modals.length)f.modal(true);
  await flush();
  const write=f.state.requests.find(r=>r.method==='DELETE');
  if(write){f.reject(write);await flush();}
  return write;
}

for(const kind of ['draft','history']) {
  test(`[STANDALONE-ID-01] unsafe numeric ${kind} list response cannot authorize delete`,async()=>{
    const {f,page}=await listed(kind,Number(BIG));
    const write=await remove(kind,f,page,Number(BIG));
    assert.equal(write,undefined,'unsafe numeric response must be rejected before the destructive action');
    assert.equal(f.state.modals.length,0);
  });
  for(const id of [BIG,31]) {
    test(`[STANDALONE-ID-02] exact ${kind} identity ${id} keeps its delete target`,async()=>{
      const {f,page}=await listed(kind,id);
      const write=await remove(kind,f,page,id);
      assert.ok(write);assert.ok(write.url.endsWith('/'+kind+'/delete/'+String(id)));
    });
  }
}

test('[STANDALONE-ID-03] unsafe draft list response cannot authorize rename',async()=>{
  const {f,page}=await listed('draft',Number(BIG));
  page.onRename({currentTarget:{dataset:{id:String(Number(BIG))}}});
  if(f.state.modals.length)f.modal(true,'Synthetic new name');await flush();
  const write=f.state.requests.find(r=>r.method==='PUT');if(write){f.reject(write);await flush();}
  assert.equal(write,undefined);assert.equal(f.state.modals.length,0);
});
