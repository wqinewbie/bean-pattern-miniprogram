'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,flush}=require('./protocol-harness.cjs');
const BIG='9007199254740993';

function actionRow(f,kind,id,extra={}) {
  const row=f.load('utils/flow-library.js').normalize(kind,{id,name:'Synthetic library item',...extra},'https://synthetic.invalid');
  const page=f.libraryPage();
  if(row) page._rows[row.key]=row;
  return {row,page};
}

for(const kind of ['BOX','DRAFT','HISTORY']) {
  test(`[LIBRARY-ID-01] unsafe numeric ${kind} cannot become an actionable delete target`,async()=>{
    const f=fixture(),{row,page}=actionRow(f,kind,Number(BIG));
    if(row) {
      page.remove(row,page._owner,page._epoch);f.modal(true);await flush();
      // Resolve the synthetic write so the failing assertion does not leave work pending.
      const sent=f.state.requests.find(r=>r.method==='DELETE');if(sent){f.reject(sent);await flush();}
    }
    assert.equal(f.state.requests.filter(r=>r.method==='DELETE').length,0,'an imprecise library id must never authorize a delete');
    assert.equal(row,null,'unsafe id is excluded from actionable rows');
  });
}

for(const id of [BIG,31]) {
  test(`[LIBRARY-ID-02] exact BOX identity ${id} reaches rename without numeric conversion`,async()=>{
    const f=fixture(),{row,page}=actionRow(f,'BOX',id);
    assert.ok(row);assert.equal(row.id,String(id));
    page.rename(row,page._owner,page._epoch);f.modal(true,'Synthetic new name');await flush();
    const request=f.pending('/box/rename');assert.equal(request.body.id,String(id));
    f.reject(request);await flush();
  });
}

test('[LIBRARY-ID-03] an unsafe numeric linked BOX does not become a preview or write authority',()=>{
  const f=fixture(),{row,page}=actionRow(f,'HISTORY','31',{boxId:Number(BIG)});
  if(row)page.onItemTap({currentTarget:{dataset:{key:row.key}}});
  assert.equal(f.state.routes.length,0);
  assert.equal(row,null);
});
