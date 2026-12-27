'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, clone, IDENTITY_B } = require('./protocol-harness.cjs');

const quoteId = 'synthetic-accepted-quote';
const taskId = 'beta_' + 'a'.repeat(32);
const route = '/credits/ai-pass/submission?quoteId=' + quoteId;
const saved = f => [...f.values.entries()].find(([key]) => key.startsWith('ai_pass_submission_v1_'));

function page(f) {
  const definition = f.load('mixins/temp-beta-generate.js')({ data: {}, syncTabBar() {} });
  const p = {
    ...definition, data: clone(definition.data),
    setData(patch) { Object.assign(this.data, patch); },
    loadBetaAvailability() {}, loadStyleCatalog() {}, loadBetaHistory() {}, loadCreditWallet() {}
  };
  p._betaOwner = f.values.get('sessionId');
  p._betaAlive = true;
  p.data.toolsOnlyRelease = false;
  p.data.workbenchMode = 'ai';
  return p;
}

function ready(f) {
  const p = page(f);
  const quote = { quoteId, credits: 1, expiresAtMs: Date.now() + 60000, providerRegion: 'CN' };
  Object.assign(p.data, {
    availability: { available: true, billingMode: 'AI_PASS', providerRegion: 'CN', consentVersion: 'synthetic' },
    selectedStyle: { enabled: true, styleKey: 'cartoon' },
    uploadedImage: 'wxfile://synthetic',
    privacyConsent: true,
    quote
  });
  p._betaPending = {
    signature: p.creditSignature(), quote, clientRequestId: 'synthetic_client_request_v1',
    upload: { imageUrl: 'https://synthetic.invalid/private-image', uploadToken: 'synthetic-upload-token' }
  };
  return p;
}

async function interrupted() {
  const f = fixture({ toolsOnlyRelease: false });
  const p = ready(f);
  const result = p.submitCreditGeneration(p._betaOwner);
  const attempt = f.pending('/ai/generate');
  assert.equal(saved(f)?.[1], quoteId);
  const persisted = f.state.events.findIndex(event => event.type === 'write' && event.key.startsWith('ai_pass_submission_v1_'));
  const sent = f.state.events.findIndex(event => event.type === 'request');
  assert.ok(persisted >= 0 && persisted < sent, 'save and read back the opaque quote before sending');
  assert.equal(JSON.stringify(saved(f)).includes('synthetic-upload-token'), false);
  f.reject(attempt);
  await assert.rejects(result);
  return f;
}

test('paid submission survives a lost response, fresh VM and same-account re-login without another POST', async () => {
  const prior = await interrupted();
  const f = fixture({ values: new Map(prior.values), session: 'SYNTHETIC_LOGIN_AGAIN' });
  const p = page(f);
  const lookup = p.restorePaidSubmission();
  assert.equal(p.data.paidSubmissionRecovery, true);
  assert.equal(f.pending(route).method, 'GET');
  f.respond(route, { state: 'ACCEPTED', taskId });
  await lookup;
  assert.equal(p.data.submittedTaskReady, true);
  assert.equal(f.state.requests.filter(r => r.method === 'POST').length, 0);
  assert.equal(saved(f)?.[1], quoteId, 'navigation still needs to complete');
  f.wx.navigateTo = call => { f.state.routes.push(call.url); call.success(); };
  await p.onPrimaryGenerate();
  assert.deepEqual(f.state.routes, ['/pages/generating/generating?taskId=' + taskId]);
  assert.equal(saved(f), undefined);
});

test('a different account cannot use another account’s recovery marker', async () => {
  const prior = await interrupted();
  const f = fixture({ values: new Map(prior.values), session: 'SYNTHETIC_OTHER', accountIdentity: IDENTITY_B });
  await page(f).restorePaidSubmission();
  assert.equal(f.state.requests.length, 0);
  assert.equal(saved(f)?.[1], quoteId);
});

test('pending and network failure retain the original marker until a definite expiry is confirmed', async () => {
  const prior = await interrupted();
  const f = fixture({ values: new Map(prior.values) });
  const p = page(f);
  let lookup = p.restorePaidSubmission();
  f.respond(route, { state: 'PENDING' });
  await lookup;
  assert.equal(p.data.paidSubmissionRecovery, true);
  lookup = p.onPrimaryGenerate();
  f.reject(route);
  await lookup;
  assert.equal(saved(f)?.[1], quoteId);
  lookup = p.restorePaidSubmission();
  f.respond(route, { state: 'NOT_ACCEPTED' });
  await lookup;
  assert.equal(p.data.paidSubmissionRecovery, false);
  assert.match(p.data.betaError, /未预占次数/);
  assert.equal(saved(f), undefined);
  assert.equal(f.state.requests.filter(r => r.method === 'POST').length, 0);
});

test('storage readback is required before sending a paid generation', async () => {
  const f = fixture();
  const p = ready(f);
  f.state.discardWrites = true;
  await assert.rejects(p.submitCreditGeneration(p._betaOwner), /此次未提交/);
  assert.equal(f.state.requests.length, 0);
});

test('review cap blocks fresh paid submissions but keeps a lost submit recoverable by original quote',async()=>{
  const f=fixture({toolsOnlyRelease:false}),p=ready(f);
  const beta=f.load('utils/ai-beta.js');
  p.data.availability=beta.normalizeAvailability({...p.data.availability,settlementLimitReached:true,pendingSettlementCount:2});
  assert.equal(p.data.availability.available,true);
  assert.equal(p.data.availability.pendingSettlementCount,2);
  await assert.rejects(p.submitCreditGeneration(p._betaOwner),/核对/);
  assert.equal(f.requests('/ai/generate','POST').length,0);
  assert.equal(saved(f),undefined);
  const prior=await interrupted();
  const relogin=fixture({values:new Map(prior.values),session:'SYNTHETIC_REVIEW_REOPEN'});
  const after=page(relogin);
  after.data.availability=p.data.availability;
  const check=after.restorePaidSubmission();
  relogin.respond(route,{state:'ACCEPTED',taskId});
  await check;
  assert.equal(after.data.submittedTaskReady,true);
  assert.equal(relogin.requests('/ai/generate','POST').length,0);
});

test('retrying a quote cannot spend a pass until the user explicitly requests generation again', async () => {
  for (const retry of ['onRetryQuote', 'onPrimaryGenerate']) {
    const f = fixture(), p = ready(f);
    p._betaPending = null;
    Object.assign(p.data, {
      styleCatalog: { enabled: true }, catalogLoaded: true, quote: null, quoteError: 'synthetic connection loss',
      creditWallet: { billingMode: 'AI_PASS', availableCredits: 2 }
    });
    Object.assign(p.data.selectedStyle, { credits: 1, providerRegion: 'CN', unitName: '次' });
    let submits = 0;
    p.onGenerate = () => { submits++; };
    p.maybePrepareCreditQuote = () => p.setData({ quote: { credits: 1, unitName: '次', quoteId } });
    const retrying = p[retry]();
    f.respond('/privilege/check/pattern-box', { current: 0, limit: 10, canAdd: true });
    await retrying;
    assert.match(p.data.quoteNotice, /尚未提交/);
    assert.equal(submits, 0);
    await p.onRetryQuote();
    assert.equal(submits, 0);
    const next = p.onPrimaryGenerate();
    f.respond('/privilege/check/pattern-box', { current: 0, limit: 10, canAdd: true });
    await next;
    assert.equal(submits, 1);
  }
});

test('rechecking space after a full box or a failed read never authorizes an upload or a charge', async () => {
  for (const capacityFull of [false, true]) {
    const f = fixture(), p = ready(f);
    p._betaPending = null;
    Object.assign(p.data, {
      capacityError: 'retry', capacityFull, privacyConsent: false, quote: null,
      styleCatalog: { enabled: true }, catalogLoaded: true,
      creditWallet: { billingMode: 'AI_PASS', availableCredits: 2 }
    });
    Object.assign(p.data.selectedStyle, { credits: 1, unitName: '次' });
    p.maybePrepareCreditQuote = () => assert.fail('the user asked for space only');
    p.onGenerate = () => assert.fail('unapproved order');
    const checking = p.onPrimaryGenerate();
    f.respond('/privilege/check/pattern-box', { current: 9, limit: 10, canAdd: true });
    await checking;
    assert.match(p.data.quoteNotice, /空间可用.*尚未提交/);
    assert.equal(p.data.capacityError, '');
    assert.equal(p.data.privacyConsent, false);
    assert.equal(f.state.requests.length, 1);
  }
});
