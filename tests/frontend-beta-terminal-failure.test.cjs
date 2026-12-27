'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, flush } = require('./protocol-harness.cjs');

// Same terminal fields returned by the isolated Java/MySQL callback acceptance.
const failure = {
  status:'FAILED', aiPreviewStatus:'AI_PREVIEW_FAILED', patternStatus:'PATTERN_FAILED',
  experiencePatternReady:false, creditStatus:'RELEASED', chargedCredits:0,
  errorMessage:'AI生成失败或超时，积分已返还，请稍后重试', historyId:null
};

for (const cached of [false, true]) {
  test(`terminal failure is final, shows refund and disables stale result actions (cached=${cached})`, async () => {
    const f = fixture(), p = f.tempBetaResult();
    p.clearBetaImages();
    if (cached) {
      Object.assign(p.data, {aiImageUrl:'wxfile://stale-ai', resultImageUrl:'wxfile://stale-grid',
        colorNumberImageUrl:'wxfile://stale-codes', boxId:'7', patternStatus:'PATTERN_READY',
        experiencePatternReady:true, patternKind:'EXPERIENCE_PATTERN'});
      p._betaGridSha256='a'.repeat(64);
    }
    const work=p.loadBetaResult();await flush();
    f.respond('/ai/task/Synthetic_Existing_Task',failure);await work;
    assert.equal(p.data.aiPreviewStatus,'AI_PREVIEW_FAILED');
    assert.equal(p.data.patternStatus,'PATTERN_FAILED');
    assert.equal(p.data.betaError,failure.errorMessage);
    assert.equal(p.data.creditStatus,'RELEASED');
    assert.equal(p.data.isGenerating,false);
    assert.equal(p.data.aiImageUrl,'');assert.equal(p.data.resultImageUrl,'');
    assert.equal(p.data.colorNumberImageUrl,'');assert.equal(p._betaGridSha256,'');
    assert.equal(p.data.boxId,null);assert.equal(p.data.experiencePatternReady,false);
    assert.equal(p._patternPollTimer,undefined);assert.equal(p.betaFlowReady(),false);
    await p.onSaveToBox();await p.onEnterEditMode();
    assert.equal(f.state.requests.filter(r=>r.method==='POST').length,0);
    assert.equal(f.state.routes.length,0);
  });
}

test('failure without server explanation does not claim unverified refund', async () => {
  const f=fixture(),p=f.tempBetaResult();p.clearBetaImages();
  const work=p.loadBetaResult();await flush();
  f.respond('/ai/task/Synthetic_Existing_Task',{...failure,errorMessage:'',creditStatus:'',chargedCredits:null});
  await work;
  assert.match(p.data.betaError,/生成未完成/);
  assert.doesNotMatch(p.data.betaError,/已返还/);
  assert.equal(p._patternPollTimer,undefined);
});

test('stale terminal response cannot clear a newer page load', async () => {
  const f=fixture(),p=f.tempBetaResult();
  const work=p.loadBetaResult();await flush();
  p._resultEpoch++;
  p.setData({betaError:'newer-document',resultImageUrl:'wxfile://newer'});
  f.respond('/ai/task/Synthetic_Existing_Task',failure);await work;
  assert.equal(p.data.betaError,'newer-document');assert.equal(p.data.resultImageUrl,'wxfile://newer');
});

test('terminal diagnostics cannot expose provider internals or claim a refund while held', async () => {
  const f=fixture(),p=f.tempBetaResult();p.clearBetaImages();
  const work=p.loadBetaResult();await flush();
  f.respond('/ai/task/Synthetic_Existing_Task',{...failure,creditStatus:'HELD',chargedCredits:0,
    errorMessage:'secret=synthetic-provider-key https://synthetic.invalid/trace'});
  await work;
  assert.doesNotMatch(p.data.betaError,/secret|https:|synthetic-provider|已返还/);
  assert.match(p.data.betaError,/生成未完成/);
});

test('purchased pass remains held during review and then shows released usage without promising spendable balance', async () => {
  const f=fixture(), taskId='Synthetic_Existing_Task', route='/ai/task/'+taskId;
  const definition=f.load('mixins/temp-beta-generating.js')({data:{}});
  const p={...definition,data:{...definition.data},setData(patch){Object.assign(this.data,patch);}};
  p.onLoad({taskId});p.onShow();await flush();
  f.respond(route,{taskId,status:'PROCESSING',aiPreviewStatus:'AI_PREVIEW_GENERATING',
    billingMode:'AI_PASS',quotedCredits:1,chargedCredits:0,creditStatus:'HELD',paidPassReviewRequired:true});
  await flush();
  assert.equal(p.data.stopped,true);
  assert.equal(p.data.aiPreviewStatusLabel,'待核对');
  assert.match(p.data.creditLabel,/预占/);
  assert.doesNotMatch(p.data.creditLabel,/返还/);
  p.onHide();const refreshed=p.onShow();await flush();
  // Returning to a review starts one refresh. Another tap must not duplicate it.
  p.onRefreshBetaTask();await flush();
  assert.equal(f.state.requests.filter(r=>r.url.includes(route)).length,2);
  f.respond(route,{...failure,taskId,billingMode:'AI_PASS',quotedCredits:1,errorMessage:'AI 生成失败，已退回本次预占次数。'});
  await refreshed;
  assert.equal(p.data.creditLabel,'本次消耗 0 次，已解除预占');
  assert.match(p.data.betaError,/次数与订单/);
  assert.doesNotMatch(p.data.statusText+p.data.betaError,/返还|退回/);
  assert.equal(f.state.requests.filter(r=>r.method==='POST').length,0);
  p.onUnload();
});

test('a released task after a cash refund shows zero usage and sends users to the current wallet', async () => {
  const f=fixture(),p=f.tempBetaResult();p.clearBetaImages();
  const work=p.loadBetaResult();await flush();
  f.respond('/ai/task/Synthetic_Existing_Task',{...failure,billingMode:'AI_PASS',quotedCredits:1,
    errorMessage:'AI 生成失败，已退回本次预占次数。'});
  await work;
  assert.equal(p.data.creditLabel,'本次消耗 0 次，已解除预占');
  assert.match(p.data.betaError,/本次消耗 0 次。可用次数请在“次数与订单”查看/);
  assert.doesNotMatch(p.data.betaError,/返还|退回/);
  assert.equal(f.state.requests.filter(r=>r.method==='POST').length,0);
  const {taskCreditSummary}=require('../utils/style-credits');
  assert.equal(taskCreditSummary({...failure,billingMode:'BONUS_CREDITS',quotedCredits:1}).creditLabel,
    '已返还 1 积分，本次消耗 0');
});

test('a promotional quote cannot be accepted as a purchased-pass quote', () => {
  const {normalizeQuote}=require('../utils/style-credits');
  const base={quoteId:'synthetic-quote',styleKey:'cartoon',credits:1,providerRegion:'CN',
    expiresAt:new Date(Date.now()+60_000).toISOString()};
  assert.throws(()=>normalizeQuote({...base,billingMode:'BONUS_CREDITS'},'cartoon','AI_PASS'),/不符/);
  assert.throws(()=>normalizeQuote({...base,billingMode:'AI_PASS'},'cartoon'),/不符/);
  assert.equal(normalizeQuote({...base,billingMode:'AI_PASS'},'cartoon','AI_PASS').unitName,'次');
  assert.equal(normalizeQuote({...base,billingMode:'BONUS_CREDITS'},'cartoon').unitName,'积分');
});
