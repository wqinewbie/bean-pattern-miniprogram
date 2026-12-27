const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const beta = require('../utils/ai-beta');

function fixture() {
  const state = { owner: 'synthetic-owner', calls: [], renders: 0 };
  const grid = [[{ id: 'H2', r: 254, g: 255, b: 255 }]];
  state.task = { resultKind: beta.RESULT_KIND, status: 'SUCCESS', aiImageUrl: '/ai.png',
    sourceImageUrl: '/source.png', patternStatus: beta.PATTERN_READY, patternReady: false,
    experiencePatternReady: true, patternKind: 'EXPERIENCE_PATTERN',
    experiencePattern: { patternKind: 'EXPERIENCE_PATTERN', width: 1, height: 1,
      mappedPixelData: grid, gridSha256: 'grid-before' } };
  const dependencies = {
    '../utils/save-protocol': require('../utils/save-protocol'),
    '../utils/config': { TOOLS_ONLY_RELEASE: true },
    '../utils/storage': { KEYS: { SESSION_ID: 'session' }, get: () => state.owner },
    '../utils/request': { get: async url => {
      state.calls.push(['GET', url]);
      if (state.error) throw state.error;
      return state.task;
    } },
    '../utils/flow-pattern-actions': { panelMethods: () => ({ onOpenSaveImages() { state.exportPanel = true; } }) },
    '../utils/flow-navigation': {}, '../utils/ai-beta': beta,
    '../utils/style-credits': require('../utils/style-credits'),
    '../utils/save-image': { saveImage: async (url, isCurrent, _beforeNative, aiGenerated) => {
      assert.equal(isCurrent(), true); state.savedUrl = url; state.savedGenerated = aiGenerated;
    } }
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../mixins/temp-beta-result'), 'utf8'), {
    module, require: key => { assert.ok(key in dependencies); return dependencies[key]; },
    wx: { getWindowInfo: () => ({}), previewImage: args => { state.gallery = args; }, showToast() {} },
    setTimeout: () => 1, clearTimeout: () => {}
  });
  const page = module.exports({ data: {} }); page.data = { ...page.data };
  page.setData = value => Object.assign(page.data, value);
  page.onLoad({ taskId: 'retained-task' }); page._betaVisible = true;
  Object.assign(page.data, { aiImageUrl: '/ai.png', originalImageUrl: '/source.png',
    resultImageUrl: '/old-effect.png', colorNumberImageUrl: '/old-codes.png',
    experiencePatternReady: true, gridData: [['H2']], mappedPixelData: grid,
    patternKind: 'EXPERIENCE_PATTERN', patternStatus: beta.PATTERN_READY });
  page._betaGridSha256 = 'grid-before'; page._betaRenderedPattern = 'cached';
  page.renderFromMappedData = async (mapped, size, current) => {
    state.renders++; assert.equal(current(), true); assert.equal(mapped, grid);
    if (state.renderFails) return false;
    page.setData({ resultImageUrl: '/new-effect.png', colorNumberImageUrl: '/new-codes.png' });
    return true;
  };
  const event = (kind, src, attempt = page.data.betaImageAttempt) => ({ currentTarget: { dataset: { kind, src, attempt } } });
  return { page, state, event };
}

test('the provider reference stays viewable and album export selects the marked pattern output', async () => {
  const { page, state, event } = fixture();
  const template = fs.readFileSync(require.resolve('../pages/ai-result/temp-beta.wxml'), 'utf8');
  assert.ok(template.includes('data-index="{{3}}" bindtap="onImageTabChange">AI 参考图'));
  assert.match(template, /\(!experiencePatternReady \|\| activeImageTab === 3\) && !betaImageErrors.ai/);
  const tab = index => page.onImageTabChange({currentTarget:{dataset:{index}}});
  tab(3);
  assert.equal(page.data.activeImageTab,3);
  page.onBetaPreview(event('ai','/expired.png')); assert.equal(state.gallery,undefined);
  page.onBetaPreview(event('ai','/ai.png'));
  assert.equal(state.gallery.current,'/ai.png');
  assert.deepEqual(Array.from(state.gallery.urls),['/source.png','/ai.png','/old-effect.png','/old-codes.png']);
  assert.equal(state.gallery.showmenu,false);
  await page.onSaveImage();
  assert.equal(state.exportPanel,true);
  assert.equal(state.savedUrl,undefined);
  for (const [index, expected] of [[1,'/old-effect.png'],[2,'/old-codes.png'],[0,'/source.png']]) {
    tab(index); await page.onSaveImage(); assert.equal(state.savedUrl,expected);
    assert.equal(state.savedGenerated,index > 0);
  }
  assert.equal(state.calls.length,0);
  page.onBetaPreview({currentTarget:{dataset:{}}});
  assert.equal(state.gallery.current,'/ai.png');
  assert.deepEqual(Array.from(state.gallery.urls),['/ai.png']);
  state.owner='another-owner';tab(3);assert.equal(page.data.activeImageTab,0);
});

test('a settled AI reference with no signed URL keeps its task available for a read-only refresh', async () => {
  const { page, state } = fixture();
  delete state.task.aiImageUrl;
  delete state.task.experiencePattern;
  Object.assign(state.task, { experiencePatternReady: false, patternStatus: null, mediaTemporarilyUnavailable: true });
  await page.loadBetaResult();
  assert.equal(page.data.aiPreviewStatus, beta.AI_PREVIEW_READY);
  assert.equal(page.data.isGenerating, false);
  assert.match(page.data.betaError, /图片暂时无法读取/);
  assert.equal(page.data.aiImageUrl, '');

  state.task.aiImageUrl = 'https://synthetic.invalid/recovered.png';
  state.task.mediaTemporarilyUnavailable = false;
  await page.onRefreshBetaPattern();
  assert.equal(page.data.aiImageUrl, state.task.aiImageUrl);
  assert.equal(page.data.betaError, '');
  assert.deepEqual(state.calls, [['GET', '/ai/task/retained-task'], ['GET', '/ai/task/retained-task']]);
});

test('returning from the background refreshes the same reviewed task and opens its late result', async () => {
  const module = { exports: {} };
  const calls = [], routes = [];
  let owner = 'synthetic-owner';
  let task = { taskId: 'reviewed-task', resultKind: beta.RESULT_KIND, status: 'PROCESSING',
    billingMode: 'AI_PASS', creditStatus: 'HELD', paidPassReviewRequired: true, patternStatus: beta.PATTERN_COMPILING };
  const deps = {
    '../utils/request': { get: async url => { calls.push(url); return task; } },
    '../utils/storage': { KEYS: { SESSION_ID: 'session' }, get: () => owner },
    '../utils/ai-beta': beta, '../utils/style-credits': require('../utils/style-credits')
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../mixins/temp-beta-generating'), 'utf8'), {
    module, require: name => deps[name], setTimeout, clearTimeout,
    wx: { redirectTo: ({ url }) => routes.push(url) }
  });
  const page = module.exports({ data: {} });
  page.setData = patch => Object.assign(page.data, patch);
  page.onLoad({ taskId: task.taskId });
  await page.onShow();
  assert.equal(page.data.aiPreviewStatusLabel, '待核对');
  assert.equal(page.data.patternStatusLabel, '');
  assert.equal(page.data.stopped, true);
  assert.deepEqual(calls, ['/ai/task/reviewed-task']);

  page.onHide();
  task = { ...task, status: 'SUCCESS', paidPassReviewRequired: false, creditStatus: 'CAPTURED',
    aiImageUrl: 'https://synthetic.invalid/result.png' };
  await page.onShow();
  assert.deepEqual(calls, ['/ai/task/reviewed-task', '/ai/task/reviewed-task']);
  assert.deepEqual(routes, ['/pages/ai-result/ai-result?taskId=reviewed-task']);

  page.onHide();
  owner = 'other-owner';
  await page.onShow();
  assert.equal(page.data.taskId, '');
  assert.equal(calls.length, 2);
});

test('a delayed picture tap cannot open another tab or offer a failed bitmap', () => {
  const { page, state, event } = fixture();
  const effect = event('effect', '/old-effect.png');
  page.onImageTabChange({ currentTarget: { dataset: { index: 3 } } });
  page.onPreviewImage(effect);
  assert.equal(state.gallery, undefined);
  page.onBetaImageError(event('codes', '/old-codes.png'));
  page.onBetaPreview(event('ai', '/ai.png'));
  assert.deepEqual(Array.from(state.gallery.urls), ['/source.png', '/ai.png', '/old-effect.png']);
});

test('an expired AI reference can refresh independently of the retained finished grid', async () => {
  const {page,state,event}=fixture();
  page.onImageTabChange({currentTarget:{dataset:{index:3}}});
  page.onBetaImageError(event('ai','/ai.png'));assert.equal(page.data.betaImageErrors.ai,true);
  assert.equal(page.data.experiencePatternReady,true);
  state.task.aiImageUrl='/renewed-reference.png';
  await page.onRetryBetaImage(event('ai','/ai.png'));
  assert.equal(page.data.aiImageUrl,'/renewed-reference.png');assert.equal(page.data.activeImageTab,3);
  assert.deepEqual(state.calls,[['GET','/ai/task/retained-task']]);
  page.onBetaImageError(event('ai','/ai.png',0));assert.ok(!page.data.betaImageErrors.ai);
});

test('missing temporary image keeps the drawing and invalidates only its export cache', () => {
  const { page, state, event } = fixture();
  const grid = page.data.gridData;
  page.onBetaImageError(event('effect', '/old-effect.png'));
  assert.equal(page.data.betaImageErrors.effect, true);
  assert.equal(page._betaRenderedPattern, '');
  assert.equal(page.data.gridData, grid);
  assert.equal(page._betaGridSha256, 'grid-before');
  assert.equal(page.data.experiencePatternReady, true);
  assert.equal(state.calls.length, 0);
});

test('old URL, old retry, hidden page and different account image events cannot change current state', () => {
  const { page, state, event } = fixture();
  page.onBetaImageError(event('effect', '/obsolete.png'));
  page.onBetaImageError(event('effect', '/old-effect.png', -1));
  page._betaVisible = false; page.onBetaImageError(event('effect', '/old-effect.png'));
  page._betaVisible = true; state.owner = 'another-owner'; page.onBetaImageError(event('effect', '/old-effect.png'));
  assert.equal(Object.keys(page.data.betaImageErrors).length, 0);
  assert.equal(page._betaRenderedPattern, 'cached');
});

test('retry re-authorizes the same task and renders its same grid with no generation or mutation request', async () => {
  const { page, state, event } = fixture();
  const stale = event('effect', '/old-effect.png');
  page.onBetaImageError(stale);
  await page.onRetryBetaImage(event('effect', '/old-effect.png'));
  assert.deepEqual(state.calls, [['GET', '/ai/task/retained-task']]);
  assert.equal(state.renders, 1);
  assert.equal(page.data.resultImageUrl, '/new-effect.png');
  assert.equal(page.data.betaImageErrors.effect, false);
  page.onBetaImageError(stale);
  assert.equal(page.data.betaImageErrors.effect, false);
  assert.equal(page._betaGridSha256, 'grid-before');
});

test('network failure during display retry preserves the drawing and reports an error', async () => {
  const { page, state, event } = fixture();
  const grid = page.data.gridData; state.error = Error('network unavailable');
  page.onBetaImageError(event('effect', '/old-effect.png'));
  await page.onRetryBetaImage(event('effect', '/old-effect.png'));
  assert.equal(page.data.gridData, grid);
  assert.match(page.data.betaError, /网络/);
  assert.equal(page.data.isGenerating, false);
  assert.equal(state.renders, 0);
});

test('a re-export failure remains actionable and does not discard the last drawing', async () => {
  const { page, state, event } = fixture();
  const grid = page.data.gridData; state.renderFails = true;
  page.onBetaImageError(event('codes', '/old-codes.png'));
  await page.onRetryBetaImage(event('codes', '/old-codes.png'));
  assert.equal(page.data.gridData, grid);
  assert.match(page.data.betaError, /渲染失败/);
  assert.equal(page._betaRenderedPattern, '');
  assert.equal(page.data.isGenerating, false);
});

test('retrying the original keeps an unchanged failed reference out of the gallery', async () => {
  const { page, state, event } = fixture();
  page.onBetaImageError(event('ai', '/ai.png'));
  page.onBetaImageError(event('original', '/source.png'));
  state.task.sourceImageUrl = '/renewed-source.png';
  await page.onRetryBetaImage(event('original', '/source.png'));
  assert.equal(page.data.betaImageErrors.original, false);
  assert.equal(page.data.betaImageErrors.ai, true);
  page.onImageTabChange({ currentTarget: { dataset: { index: 0 } } });
  page.onPreviewImage(event('original', '/renewed-source.png'));
  assert.ok(!state.gallery.urls.includes('/ai.png'));
});

test('a remote image error does not invalidate a valid local export and session clearing removes errors', () => {
  const { page, state, event } = fixture();
  page.onBetaImageError(event('original', '/source.png'));
  assert.equal(page.data.betaImageErrors.original, true);
  assert.equal(page._betaRenderedPattern, 'cached');
  state.owner = '';
  page.onRetryBetaImage(event('original', '/source.png'));
  assert.equal(state.calls.length, 0);
  page.clearBetaImages();
  assert.equal(Object.keys(page.data.betaImageErrors).length, 0);
  assert.equal(page.data.resultImageUrl, '');
});
