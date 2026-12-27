const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
function fixture() {
  let def; const pending = []; const state = {owner:'synthetic-a', posts:0};
  const request = {get:path=>new Promise((resolve,reject)=>pending.push({path,resolve,reject})),post:()=>{state.posts++;return Promise.resolve({});}};
  vm.runInNewContext(fs.readFileSync(process.env.PROFILE_STATUS_SOURCE || require('node:path').join(__dirname,'../pages/profile/profile.js'),'utf8'),{
    Page:d=>def=d, console, Date, wx:{showToast(){}},
    require:n=>n.endsWith('/request')?request:n.endsWith('/storage')?{KEYS:{SESSION_ID:'owner'},get:()=>state.owner}:n.endsWith('/profile-guard')?{requireLogin:()=>true}:n.endsWith('/credit-ui')?{rewardState:d=>d}:{} });
  const page={...def,data:JSON.parse(JSON.stringify(def.data)),_taskRefreshSeq:0,setData(v){Object.assign(this.data,v);}};
  return {page,pending,state};
}
const status={continuousDays:2,totalDays:2,requiredDays:3,canClaim:false,checkedInToday:false,calendar:{}};
test('failed checkin read exposes error and cannot submit checkin or reward',async()=>{
 const f=fixture();const p=f.page.loadCheckinStatus();f.pending[0].reject(Error('500'));await p;await new Promise(r=>setImmediate(r));
 assert.ok(f.page.data.checkinError);assert.equal(f.page.data.checkinLoading,false);
 f.page.onCheckin();f.page.onClaimCheckinReward();assert.equal(f.state.posts,0);
});
test('successful retry clears error and creates real calendar state',async()=>{
 const f=fixture();const a=f.page.loadCheckinStatus();f.pending[0].reject(Error('offline'));await a;
 const b=f.page.loadCheckinStatus();f.pending[1].resolve(status);await b;
 assert.equal(f.page.data.checkinError,'');assert.equal(f.page.data.checkinLoaded,true);assert.equal(f.page.data.checkinStatus.calendarArray.length,7);
});
test('older failed read cannot overwrite a newer successful read',async()=>{
 const f=fixture();const a=f.page.loadCheckinStatus(),b=f.page.loadCheckinStatus();f.pending[1].resolve(status);await b;f.pending[0].reject(Error('old offline'));await a;
 assert.equal(f.page.data.checkinError,'');assert.equal(f.page.data.checkinStatus.continuousDays,2);assert.equal(f.page.data.checkinLoading,false);
});
test('owner change discards in-flight checkin result',async()=>{
 const f=fixture();const a=f.page.loadCheckinStatus();f.state.owner='synthetic-b';f.page.syncProfileOwner();f.pending[0].resolve(status);await a;
 assert.equal(f.page.data.checkinLoaded,false);assert.equal(f.page.data.checkinStatus.continuousDays,0);
});
test('task read failure is visible and stale failure cannot erase a retry',async()=>{
 const f=fixture();const a=f.page.loadTasksFromServer();f.pending[0].reject(Error('offline'));await a;assert.ok(f.page.data.tasksError);
 const b=f.page.loadTasksFromServer(),c=f.page.loadTasksFromServer();f.pending[2].resolve({tasks:[]});await c;f.pending[1].reject(Error('old'));await b;
 assert.equal(f.page.data.tasksError,'');assert.equal(f.page.data.tasksLoading,false);
});
