'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, clone } = require('./protocol-harness.cjs');

function workbench(mode = 'AI_PASS') {
  const f = fixture();
  const definition = f.load('mixins/temp-beta-generate.js')({ data: {}, syncTabBar() {} });
  const page = {
    ...definition,
    data: clone(definition.data),
    setData(patch) { Object.assign(this.data, patch); },
    loadBetaAvailability() {},
    loadStyleCatalog() {},
    loadBetaHistory() {}
  };
  page._betaOwner = f.values.get('sessionId');
  page._betaAlive = true;
  Object.assign(page.data, {
    toolsOnlyRelease: false,
    workbenchMode: 'ai',
    availability: { available: true, billingMode: mode },
    uploadedImage: 'wxfile://synthetic-crop',
    creditWallet: wallet(mode, 0)
  });
  assert.equal(page.checkCreditBalance(1), false);
  assert.match(page.data.creditError, /不足/);
  return { f, page };
}

function wallet(billingMode, availableCredits) {
  return { billingMode, availableCredits, frozenCredits: 0, unitName: billingMode === 'AI_PASS' ? '次' : '积分' };
}

test('returning from the credit center lifts the paid-pass shortage after the balance arrives', async () => {
  const { f, page } = workbench();
  page.onCreditCenter();
  assert.deepEqual(f.state.routes, ['/pages/vip/vip?tab=credits']);
  page.onHide();
  const load = page.loadCreditWallet.bind(page);
  let request;
  page.loadCreditWallet = () => { request = load(); return request; };
  page.onShow();
  f.respond('/credits/wallet', wallet('AI_PASS', 2));
  await request;
  assert.equal(page.data.creditWallet.availableCredits, 2);
  assert.equal(page.data.creditError, '');
  assert.equal(page.data.creditRequiredCredits, null);
  assert.equal(page.checkCreditBalance(1), true);
  assert.equal(page.data.uploadedImage, 'wxfile://synthetic-crop');
  assert.equal(page.data.privacyConsent, false);
  assert.equal(f.state.requests.length, 1, 'returning only reads the wallet');
});

test('manual balance refresh does not treat bonus credits as paid passes', async () => {
  const { f, page } = workbench();
  const refresh = page.onRefreshCredits();
  f.respond('/credits/wallet', wallet('BONUS_CREDITS', 30));
  await refresh;
  assert.match(page.data.creditError, /次数不足/);
  assert.equal(page.data.creditRequiredCredits, 1);
  assert.equal(page.checkCreditBalance(1), false);
  assert.equal(page.data.creditRefreshLoading, false);
  assert.equal(f.state.requests.length, 1);
});

test('an older wallet reply cannot overwrite the refreshed balance or recreate the shortage', async () => {
  const { f, page } = workbench();
  const first = page.loadCreditWallet();
  const oldRequest = f.pending('/credits/wallet');
  const latest = page.loadCreditWallet();
  f.respond(f.requests('/credits/wallet').at(-1), wallet('AI_PASS', 1));
  await latest;
  f.respond(oldRequest, wallet('AI_PASS', 0));
  await first;
  assert.equal(page.data.creditWallet.availableCredits, 1);
  assert.equal(page.data.creditError, '');
});

test('bonus wallet recovery still requires sufficient confirmed credits', async () => {
  const { f, page } = workbench('BONUS_CREDITS');
  let load = page.loadCreditWallet();
  f.respond('/credits/wallet', wallet('BONUS_CREDITS', 0));
  await load;
  assert.match(page.data.creditError, /赠送积分不足/);
  load = page.loadCreditWallet();
  f.respond('/credits/wallet', wallet('BONUS_CREDITS', 1));
  await load;
  assert.equal(page.data.creditError, '');
});
