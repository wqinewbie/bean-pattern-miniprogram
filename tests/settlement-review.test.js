const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const beta = require('../utils/ai-beta');
const credits = require('../utils/style-credits');
const library = require('../utils/flow-library');

// Offline source-level UI contracts only: no native platform, server, ledger,
// provider, payment or real account-deletion execution is involved.
const modes = [
  { billingMode: 'BONUS_CREDITS', unit: '积分', amount: 12 },
  { billingMode: 'AI_PASS', unit: '次数', amount: 1 }
];
function reviewed(mode, extra = {}) {
  return { taskId: 'same-original-task', resultKind: beta.RESULT_KIND,
    status: 'PROCESSING', billingMode: mode.billingMode, creditStatus: 'HELD',
    quotedCredits: mode.amount, chargedCredits: 0, settlementReviewRequired: true,
    settlementReviewReason: 'PROVIDER_TIMEOUT', patternStatus: beta.PATTERN_COMPILING,
    ...extra };
}
function pageFixture(kind, task) {
  const state = { task, calls: [], routes: [], timers: [], cleared: [], owner: 'synthetic-owner' };
  const deps = {
    '../utils/request': {
      get: async url => { state.calls.push(['GET', url]); return state.task; },
      post: async (url, body) => { state.calls.push(['POST', url, body]); }
    },
    '../utils/storage': { KEYS: { SESSION_ID: 'session' }, get: () => state.owner },
    '../utils/ai-beta': beta, '../utils/style-credits': credits,
    '../utils/config': { TOOLS_ONLY_RELEASE: false },
    '../utils/flow-pattern-actions': { panelMethods: () => ({}) },
    '../utils/flow-navigation': { open: url => state.routes.push(url) },
    '../utils/save-protocol': require('../utils/save-protocol')
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../mixins/temp-beta-' + kind), 'utf8'), {
    module,
    require: key => { assert.ok(key in deps, 'unexpected dependency: ' + key); return deps[key]; },
    wx: { getWindowInfo: () => ({}), redirectTo: ({ url }) => state.routes.push(url) },
    getApp: () => { state.appReads = (state.appReads || 0) + 1; return { globalData: {} }; },
    setTimeout: (callback, delay) => { state.timers.push({ callback, delay }); return state.timers.length; },
    clearTimeout: id => state.cleared.push(id)
  });
  const page = module.exports({ data: {} });
  page.setData = patch => Object.assign(page.data, patch);
  page.onLoad({ taskId: task.taskId });
  if (kind === 'result') page._betaVisible = true;
  return { page, state };
}

for (const mode of modes) {
  test(mode.billingMode + ': generic review has coherent units for all uncertainty reasons', () => {
    for (const reason of ['TASK_TIMEOUT', 'PROVIDER_TIMEOUT', 'PROVIDER_SUBMIT_UNCERTAIN', 'TASK_EXPIRED']) {
      const task = reviewed(mode, { settlementReviewReason: reason });
      assert.equal(credits.isSettlementReviewRequired(task), true);
      const summary = credits.taskCreditSummary(task);
      assert.equal(summary.creditLabel, '生成结算待核对，' + mode.unit + '仍在预占');
      assert.match(credits.settlementReviewMessage(task), /结果待核对.*预占.*刷新原任务.*不要重复生成/);
      assert.ok(credits.settlementReviewMessage(task).includes(mode.unit));
      assert.doesNotMatch(summary.creditLabel, /已返还|实际消耗|退款|支付/);
      const row = library.normalize('TASK', task);
      assert.equal(row.status, '结果待核对');
      assert.equal(row.creditLabel, summary.creditLabel);
      assert.equal(row.reviewRequired, true);
      assert.equal(row.running, true); // Opening the card still reads the original generating task.
      assert.equal(row.taskId, task.taskId);
      assert.equal(row.needsRefresh, false); // No misleading background poll while held for review.
      if (mode.billingMode === 'BONUS_CREDITS') {
        assert.doesNotMatch(summary.creditLabel + credits.settlementReviewMessage(task), /次数|付费|支付/);
      }
    }
  });

  test(mode.billingMode + ': generating stops polling without retry and can refresh the late original result', async () => {
    const task = reviewed(mode);
    const { page, state } = pageFixture('generating', task);
    await page.onShow();
    assert.equal(page.data.stopped, true);
    assert.equal(page.data.aiPreviewStatusLabel, '待核对');
    assert.equal(page.data.patternStatusLabel, '');
    assert.equal(page.data.statusText, credits.settlementReviewMessage(task));
    assert.equal(state.timers.length, 0);
    assert.deepEqual(state.calls, [['GET', '/ai/task/same-original-task']]);
    await page.pollBetaTask(page._betaEpoch);
    assert.equal(state.calls.length, 1);
    await page.onRefreshBetaTask();
    assert.equal(state.calls.length, 2);
    assert.equal(state.timers.length, 0);
    state.task = { ...task, status: 'SUCCESS', settlementReviewRequired: false,
      paidPassReviewRequired: false, creditStatus: 'CAPTURED', chargedCredits: mode.amount,
      aiImageUrl: '/confirmed-reference.png', patternStatus: '' };
    await page.onRefreshBetaTask();
    assert.equal(page._betaReviewRequired, false);
    assert.deepEqual(state.routes, ['/pages/ai-result/ai-result?taskId=same-original-task']);
    assert.equal(state.calls.length, 3);
    assert.ok(state.calls.every(call => call[0] === 'GET' && call[1] === '/ai/task/same-original-task'));
    page.onUnload();
  });

  test(mode.billingMode + ': result stops polls and conversion/regeneration but allows confirmed read-only refresh', async () => {
    const task = reviewed(mode, { patternRetryAllowed: true, patternInitialCompileAllowed: true,
      patternAdaptiveRetryAllowed: true, patternTargetSizingMode: 'AUTO_DETAIL_V1' });
    const { page, state } = pageFixture('result', task);
    // Simulate stale view/actions from a prior read; review must retire them.
    Object.assign(page.data, { aiImageUrl: '/old.png', patternRetryAllowed: true,
      patternInitialCompileAllowed: true, patternAdaptiveRetryAllowed: true });
    page._patternPollTimer = 87;
    await page.loadBetaResult();
    const row = library.normalize('TASK', task);
    assert.equal(page.data.settlementReviewRequired, true);
    assert.equal(page.data.patternStatusLabel, row.status);
    assert.equal(page.data.creditLabel, row.creditLabel);
    assert.equal(page.data.betaError, credits.settlementReviewMessage(task));
    assert.equal(page.data.isGenerating, false);
    assert.equal(page.data.aiImageUrl, '');
    assert.equal(page.data.patternRetryAllowed, false);
    assert.equal(page.data.patternInitialCompileAllowed, false);
    assert.equal(page.data.patternAdaptiveRetryAllowed, false);
    assert.equal(page._patternPollTimer, undefined);
    assert.ok(state.cleared.includes(87));
    assert.equal(state.timers.length, 0);
    // Handler guards remain safe even if stale UI events arrive with old flags.
    Object.assign(page.data, { patternRetryAllowed: true, patternInitialCompileAllowed: true,
      patternAdaptiveRetryAllowed: true, patternTargetSizingMode: 'AUTO_DETAIL_V1', aiImageUrl: '/old.png' });
    await page.onRetryBetaPattern();
    await page.onAdaptiveBetaPattern();
    page.onBetaAgain();
    page.schedulePatternPolling({}, page._resultEpoch);
    assert.equal(state.calls.length, 1);
    assert.equal(state.appReads, undefined);
    assert.equal(state.routes.length, 0);
    assert.equal(state.timers.length, 0);
    await page.onRefreshBetaPattern();
    assert.equal(state.calls.length, 2);
    assert.equal(state.timers.length, 0);
    state.task = { ...task, status: 'SUCCESS', settlementReviewRequired: false,
      paidPassReviewRequired: false, creditStatus: 'CAPTURED', chargedCredits: mode.amount,
      aiImageUrl: '/confirmed-reference.png', patternStatus: '', patternCompilationDeferred: true };
    await page.onRefreshBetaPattern();
    assert.equal(page.data.settlementReviewRequired, false);
    assert.equal(page.data.aiImageUrl, '/confirmed-reference.png');
    assert.equal(page.data.betaError, '');
    assert.equal(page.data.creditLabel, credits.taskCreditSummary(state.task).creditLabel);
    assert.equal(page.data.patternInitialCompileAllowed, true);
    assert.ok(state.calls.every(call => call[0] === 'GET' && call[1] === '/ai/task/same-original-task'));
    assert.equal(state.timers.length, 0);
    page.onUnload();
  });

  test(mode.billingMode + ': terminal generation overrides stale explicit pending/generating in all views', async () => {
    for (const status of ['FAILED', 'SUCCESS']) {
      for (const aiPreviewStatus of [beta.AI_PREVIEW_PENDING, beta.AI_PREVIEW_GENERATING]) {
        for (const flag of [true, 'false', 'true']) {
          const task = reviewed(mode, { status, aiPreviewStatus,
            settlementReviewRequired: flag, paidPassReviewRequired: flag,
            creditStatus: status === 'SUCCESS' ? 'CAPTURED' : 'RELEASED',
            chargedCredits: status === 'SUCCESS' ? mode.amount : 0,
            patternStatus: '', patternCompilationDeferred: true,
            ...(status === 'SUCCESS' ? { aiImageUrl: '/confirmed-final.png' } : {}) });
          const expected = status === 'SUCCESS' ? beta.AI_PREVIEW_READY : beta.AI_PREVIEW_FAILED;
          assert.equal(beta.aiPreviewStatusOf(task), expected);
          assert.equal(credits.isSettlementReviewRequired(task), false);
          const row = library.normalize('TASK', task);
          assert.equal(row.running, false);
          assert.equal(row.reviewRequired, false);
          assert.equal(row.needsRefresh, false);
          assert.equal(row.status, status === 'SUCCESS' ? 'AI 参考图' : '生成未完成');
          for (const kind of ['generating', 'result']) {
            const { page, state } = pageFixture(kind, task);
            if (kind === 'generating') {
              await page.onShow();
              assert.equal(page.data.stopped, true);
              assert.equal(page._betaReviewRequired, false);
              assert.equal(state.routes.length, status === 'SUCCESS' ? 1 : 0);
              assert.doesNotMatch(page.data.statusText, /待核对|仍保留在预占/);
            } else {
              await page.loadBetaResult();
              assert.equal(page.data.settlementReviewRequired, false);
              assert.equal(page.data.isGenerating, false);
              assert.doesNotMatch(page.data.betaError, /待核对|仍保留在预占/);
              assert.equal(page.data.aiImageUrl, status === 'SUCCESS' ? '/confirmed-final.png' : '');
            }
            assert.equal(page.data.aiPreviewStatus, expected);
            assert.equal(page.data.creditLabel, row.creditLabel);
            assert.doesNotMatch(page.data.creditLabel, /待核对|仍在预占/);
            if (mode.billingMode === 'BONUS_CREDITS') assert.doesNotMatch(page.data.creditLabel, /次数| 次/);
            else assert.doesNotMatch(page.data.creditLabel, /积分/);
            assert.equal(state.timers.length, 0);
            assert.deepEqual(state.calls, [['GET', '/ai/task/same-original-task']]);
            page.onUnload();
          }
        }
      }
    }
  });

  test(mode.billingMode + ': explicit ready reference survives an overall pattern-only failure', async () => {
    const task = reviewed(mode, { status: 'FAILED', aiPreviewStatus: beta.AI_PREVIEW_READY,
      creditStatus: 'CAPTURED', chargedCredits: mode.amount, aiImageUrl: '/retained-reference.png',
      patternStatus: beta.PATTERN_FAILED, patternRetryAllowed: true, patternCompilationDeferred: false });
    assert.equal(beta.aiPreviewStatusOf(task), beta.AI_PREVIEW_READY);
    assert.equal(beta.aiPreviewReady(task), true);
    const row = library.normalize('TASK', task);
    assert.equal(row.running, false);
    assert.equal(row.failed, false);
    assert.equal(row.reviewRequired, false);
    assert.equal(row.needsRefresh, false);
    for (const kind of ['generating', 'result']) {
      const { page, state } = pageFixture(kind, task);
      if (kind === 'generating') {
        await page.onShow();
        assert.deepEqual(state.routes, ['/pages/ai-result/ai-result?taskId=same-original-task']);
      } else {
        await page.loadBetaResult();
        assert.equal(page.data.aiImageUrl, '/retained-reference.png');
        assert.equal(page.data.patternRetryAllowed, true);
        assert.equal(page.data.betaError, '');
      }
      assert.equal(page.data.aiPreviewStatus, beta.AI_PREVIEW_READY);
      assert.equal(page.data.creditLabel, row.creditLabel);
      assert.equal(state.timers.length, 0);
      page.onUnload();
    }
  });

  test(mode.billingMode + ': final cleanup and stale terminal flags do not keep history/result in review', async () => {
    for (const status of ['SUCCESS', 'FAILED']) {
      for (const flags of [
        { settlementReviewRequired: false, paidPassReviewRequired: false },
        { settlementReviewRequired: undefined, paidPassReviewRequired: undefined },
        { settlementReviewRequired: true, paidPassReviewRequired: true }
      ]) {
        const task = reviewed(mode, { ...flags, status,
          creditStatus: status === 'SUCCESS' ? 'CAPTURED' : 'RELEASED',
          chargedCredits: status === 'SUCCESS' ? mode.amount : 0,
          patternStatus: '', patternCompilationDeferred: true,
          ...(status === 'SUCCESS' ? { aiImageUrl: '/final.png' } : {}) });
        assert.equal(credits.isSettlementReviewRequired(task), false);
        assert.equal(credits.settlementReviewMessage(task), '');
        assert.doesNotMatch(credits.taskCreditSummary(task).creditLabel, /待核对|仍在预占/);
        assert.equal(library.normalize('TASK', task).reviewRequired, false);
        const { page } = pageFixture('result', task);
        await page.loadBetaResult();
        assert.equal(page.data.settlementReviewRequired, false);
        assert.doesNotMatch(page.data.betaError, /待核对|仍保留在预占/);
        assert.equal(page.data.creditLabel, credits.taskCreditSummary(task).creditLabel);
        page.onUnload();
      }
    }
  });
}

test('strict booleans, credited modes and legacy AI_PASS compatibility share one helper', async () => {
  assert.equal(credits.isSettlementReviewRequired(null), false);
  for (const mode of modes) {
    for (const value of ['false', 'true', 0, 1, null, undefined, false]) {
      assert.equal(credits.isSettlementReviewRequired(reviewed(mode, {
        settlementReviewRequired: value, paidPassReviewRequired: value
      })), false);
    }
    for (const aiPreviewStatus of [beta.AI_PREVIEW_READY, beta.AI_PREVIEW_FAILED]) {
      assert.equal(credits.isSettlementReviewRequired(reviewed(mode, { aiPreviewStatus })), false);
    }
  }
  for (const billingMode of ['FREE_QUOTA', 'UNKNOWN', undefined]) {
    assert.equal(credits.isSettlementReviewRequired({ billingMode, settlementReviewRequired: true,
      paidPassReviewRequired: true }), false);
  }
  assert.equal(credits.isSettlementReviewRequired(reviewed(modes[0], {
    settlementReviewRequired: false, paidPassReviewRequired: true
  })), false); // BONUS must never inherit a paid-only legacy flag.
  const legacy = reviewed(modes[1], { settlementReviewRequired: undefined, paidPassReviewRequired: true });
  assert.equal(credits.isSettlementReviewRequired(legacy), true);
  assert.equal(library.normalize('TASK', legacy).status, '结果待核对');
  for (const kind of ['generating', 'result']) {
    const { page, state } = pageFixture(kind, legacy);
    if (kind === 'generating') await page.onShow(); else await page.loadBetaResult();
    assert.match(page.data.creditLabel, /次数仍在预占/);
    assert.equal(state.timers.length, 0);
    page.onUnload();
  }
});

test('string flags do not stop normal generating/result progress', async () => {
  for (const value of ['false', 'true']) {
    const task = reviewed(modes[0], { settlementReviewRequired: value, paidPassReviewRequired: value });
    for (const kind of ['generating', 'result']) {
      const { page, state } = pageFixture(kind, task);
      if (kind === 'generating') {
        await page.onShow();
        assert.equal(page.data.stopped, false);
      } else {
        await page.loadBetaResult();
        assert.equal(page.data.settlementReviewRequired, false);
      }
      assert.equal(state.timers.length, 1);
      assert.doesNotMatch(page.data.creditLabel, /待核对/);
      page.onUnload();
    }
  }
});

test('account-delete error has defensive points-held copy, not a payment/refund claim', () => {
  // This scoped frontend has no account-delete entry. Only the shared error
  // mapper is covered; this is not end-to-end account deletion UX validation.
  for (const error of [{ code: 'AI_CREDIT_UNSETTLED_TASKS' }, new Error('AI_CREDIT_UNSETTLED_TASKS')]) {
    const message = beta.friendlyError(error);
    assert.match(message, /积分任务待结算.*预占积分仍保留.*原任务.*注销/);
    assert.doesNotMatch(message, /次数|支付|退款|已返还/);
  }
});
