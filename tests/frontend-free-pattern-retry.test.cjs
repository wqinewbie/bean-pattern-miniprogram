'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,flush}=require('./protocol-harness.cjs');
const route='/ai/task/Synthetic_Existing_Task';
const failed={status:'SUCCESS',aiPreviewStatus:'AI_PREVIEW_READY',aiImageUrl:'https://synthetic.invalid/preview',
  resultKind:'AI_DESIGN_PREVIEW',patternStatus:'PATTERN_FAILED',patternExperienceStatus:'UNAVAILABLE',patternKind:'EXPERIENCE_PATTERN'};

async function refresh(f,page,fields) {
  const load=page.loadBetaResult();await flush();
  f.respond(route,{...failed,...fields});await load;
}

test('only an explicit capability enables an ordinary retry, including after it is exhausted',async()=>{
  const f=fixture(),page=f.tempBetaResult();
  for(const value of [true,false,undefined,'true']){
    await refresh(f,page,{patternRetryAllowed:value});
    assert.equal(page.data.patternRetryAllowed,value===true);
    if(value!==true) await page.onRetryBetaPattern();
  }
  assert.equal(f.state.requests.filter(v=>v.method==='POST').length,0);
  assert.equal(page.data.aiImageUrl,failed.aiImageUrl);
});

test('first-time deferred conversion still works, and an ineligible task cannot repeat the ordinary retry',async()=>{
  const f=fixture(),page=f.tempBetaResult();
  await refresh(f,page,{patternCompilationDeferred:true,patternRetryAllowed:false});
  const first=page.onRetryBetaPattern();await flush();await page.onRetryBetaPattern();
  assert.equal(f.state.requests.filter(v=>v.method==='POST').length,1);
  f.respond(route+'/pattern/retry',{});await flush();
  f.respond(route,{...failed,patternRetryAllowed:false});
  await first;
  assert.equal(page.data.patternRetrying,false);
  assert.equal(page.data.patternCompilationDeferred,false);
  await page.onRetryBetaPattern();
  assert.equal(f.state.requests.filter(v=>v.method==='POST').length,1);
  page.clearBetaImages();assert.equal(page.data.patternRetryAllowed,false);assert.equal(page.data.patternCompilationDeferred,false);
});

test('a deferred reference remains viewable when the server forbids initial conversion',async()=>{
  const f=fixture(),page=f.tempBetaResult();
  await refresh(f,page,{patternCompilationDeferred:true,patternInitialCompileAllowed:false});
  assert.equal(page.data.patternCompilationDeferred,true);
  assert.equal(page.data.patternInitialCompileAllowed,false);
  assert.equal(page.data.aiImageUrl,failed.aiImageUrl);
  await page.onRetryBetaPattern();
  assert.equal(f.state.requests.filter(v=>v.method==='POST').length,0);
});

test('a lost conversion response reads the latest capability without a second POST',async()=>{
  const f=fixture(),page=f.tempBetaResult();
  await refresh(f,page,{patternRetryAllowed:true});
  const pending=page.onRetryBetaPattern();await flush();f.reject(route+'/pattern/retry');await flush();
  f.respond(route,{...failed,patternRetryAllowed:false});await pending;
  assert.equal(page.data.betaError,'');assert.equal(page.data.patternRetryAllowed,false);
  assert.equal(page.data.aiImageUrl,failed.aiImageUrl);
  assert.equal(f.state.requests.filter(v=>v.method==='POST').length,1);
});

test('session expiry during retry clears the former account result without another read',async()=>{
  const f=fixture(),page=f.tempBetaResult();
  await refresh(f,page,{patternRetryAllowed:true});
  const pending=page.onRetryBetaPattern();await flush();
  f.respond(route+'/pattern/retry',null,401);await pending;
  assert.equal(page.data.aiImageUrl,'');assert.equal(page.data.patternRetryAllowed,false);
  assert.match(page.data.betaError,/登录状态已变化/);
  assert.equal(f.state.requests.length,2);
});
