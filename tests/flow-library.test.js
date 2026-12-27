const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const lib = require('../utils/flow-library');

test('library retains distinct versions, merges only explicit relations and never loses edited drafts', () => {
  const rows = lib.merge({
    BOX: [{ id: 1, historyId: 9, taskId: 'a', name: 'same' }],
    HISTORY: [{ id: 9, taskId: 'a' }, { id: 10, name: 'same' }, { id: 11, taskId: 'b', resultKind: 'AI_DESIGN_PREVIEW' }],
    TASK: [{ taskId: 'a', status: 'SUCCESS' }, { taskId: 'b', status: 'PROCESSING' }],
    DRAFT: [{ id: 1, boxId: 1, name: 'same' }]
  });
  assert.deepEqual(new Set(rows.map(r => r.key)), new Set(['BOX:1', 'HISTORY:10', 'TASK:b', 'DRAFT:1']));
});
test('focus filter uses started/progress and real material totals, ignores processing status', () => {
  const rows = lib.merge({ BOX: [
    { id: 1, focusStartedAt: 'now', focusTotalCells: 22 },
    { id: 2, focusTotalCells: 22, focusCompletedCells: 22 },
    { id: 3, status: 1, focusTotalCells: 22 },
    { id: 4, focusTotalCells: 22, focusCompletedCells: 1, isFavorite: true }
  ] });
  assert.deepEqual(new Set(lib.filter(rows, 'focus').map(r => r.id)), new Set(['1', '4']));
  assert.deepEqual(lib.filter(rows, 'favorite').map(r => r.id), ['4']);
});
test('persisted sourceTaskId deduplicates a saved Beta even when history is not loaded', () => {
  const rows = lib.merge({ BOX: [{ id: 8, sourceTaskId: 't', resultKind: 'AI_DESIGN_PREVIEW' }], TASK: [{ taskId: 't', status: 'SUCCESS' }] });
  assert.deepEqual(rows.map(r => r.key), ['BOX:8']);
  const reference = lib.normalize('TASK', { taskId: 'x', status: 'SUCCESS', aiImageUrl: 'https://beta.example/ref.png' });
  assert.equal(reference.coverIsReference, true); assert.equal(reference.coverUrl, 'https://beta.example/ref.png');
});
test('rectangular grid dimensions survive and private/local URIs never become public URLs', () => {
  const row = lib.normalize('DRAFT', { id: 2, mappedPixelData: JSON.stringify([[1, 2, 3], [1, 2, 3]]), sourceUrl: 'private://object' }, 'https://beta.example');
  assert.equal(row.dimensions, '3 × 2');
  assert.equal(row.coverUrl, '');
  for (const url of ['wxfile://tmp', 'private://key', 'file://x', '//evil.example', 'javascript:alert(1)']) assert.equal(lib.safeUrl(url, 'https://beta.example'), '');
  assert.equal(lib.safeUrl('/file.png', 'https://beta.example/'), 'https://beta.example/file.png');
  assert.deepEqual(lib.parseGrid('[[1],[1,2]]'), []);
});
function fixture() {
  const state = { owner: 'a', calls: [], routes: [] };
  let definition;
  const storage = { KEYS: { SESSION_ID: 'session' }, get: () => state.owner };
  const request = { forOwner: (owner, current) => ({ get: async (route, params) => {
    state.calls.push({ route, page: params.page });
    if (!current() || state.owner !== owner) throw Error('OPERATION_CANCELLED');
    const result = state.get ? await state.get(route, params) : { list: [], hasMore: false };
    if (!current() || state.owner !== owner) throw Error('OPERATION_CANCELLED');
    return result;
  } }) };
  const deps = { '../../utils/request': request, '../../utils/storage': storage, '../../utils/login-trigger': {},
    '../../utils/flow-navigation': { open: url => state.routes.push(url) }, '../../utils/flow-library': lib,
    '../../utils/config': { API_BASE_URL: 'https://beta.example' }, '../../utils/canvas2d/core': require('../utils/canvas2d/core') };
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/my-patterns/my-patterns'), 'utf8'), {
    Page: value => { definition = value; }, require: name => { assert.ok(name in deps, name); return deps[name]; },
    setTimeout, clearTimeout, wx: { stopPullDownRefresh() {} }
  });
  const page = { ...definition, data: { ...definition.data }, setData(value, next) { Object.assign(this.data, value); if(next) next(); },
    renderThumbnails() {}, scheduleTaskRefresh() {} };
  page.onLoad(); page._visible = true;
  return { page, state };
}
test('independent pagination retries a failed source without advancing it or dropping other records', async () => {
  const { page, state } = fixture();
  let fail = true;
  state.get = async (route, params) => {
    if (route === '/draft/list' && fail) throw Error('timeout');
    return { list: route === '/box/list' ? [{ id: params.page }] : route === '/draft/list' ? [{ id: 7 }] : [],
      hasMore: route === '/box/list' && params.page === 1 };
  };
  await page.loadPatterns(true);
  // A failed first page has an unknown time boundary. Keep other responses in
  // the buffer instead of falsely publishing a globally ordered first page.
  assert.equal(page.data.patterns.length, 0); assert.equal(page._sources.BOX.rows.length, 1); assert.match(page.data.loadError, /部分/);
  fail = false; await page.loadPatterns(false);
  assert.deepEqual(new Set(page.data.patterns.map(r => r.key)), new Set(['BOX:1', 'BOX:2', 'DRAFT:7']));
  assert.deepEqual(state.calls.filter(c => c.route === '/draft/list').map(c => c.page), [1, 1]);
  assert.equal(state.calls.filter(c => c.route === '/history/list').length, 1);
});
test('retrying the box list keeps an already visible history whose saved drawing differs', async () => {
  const { page, state } = fixture();
  const material = { id: 'A6', hex: '#FEAC4C' };
  const history = { id: 21, boxId: 7, name: 'original', mappedPixelData: [[material, material]] };
  const box = { id: 7, historyId: 21, name: 'saved', mappedPixelData: [[material]] };
  let offline = true;
  state.get = async route => {
    if (route === '/box/list' && offline) throw Error('timeout');
    return { list: route === '/history/list' ? [history] : route === '/box/list' ? [box] : [], hasMore: false };
  };
  await page.loadPatterns(true);
  assert.deepEqual(Array.from(page.data.filteredPatterns, row => row.key), ['HISTORY:21']);
  offline = false;
  await page.loadPatterns(false);
  assert.deepEqual(Array.from(page.data.filteredPatterns, row => row.key).sort(), ['BOX:7', 'HISTORY:21']);
  page.onSearchInput({ detail: { value: 'original' } });
  assert.deepEqual(Array.from(page.data.filteredPatterns, row => row.dimensions), ['2 × 1']);
  page.onItemTap({ currentTarget: { dataset: { key: 'HISTORY:21' } } });
  assert.match(state.routes.at(-1), /historyId=21/);
});

test('late account A rows cannot overwrite account B; logout clears all displayed records', async () => {
  const { page, state } = fixture();
  let resolve;
  state.get = route => route === '/box/list' ? new Promise(r => { resolve = r; }) : Promise.resolve({ list: [], hasMore: false });
  const pending = page.loadPatterns(true);
  state.owner = 'b';
  state.get = async route => ({ list: route === '/box/list' ? [{ id: 2 }] : [], hasMore: false });
  await page.loadPatterns(true);
  resolve({ list: [{ id: 1 }], hasMore: false }); await pending;
  assert.deepEqual(Array.from(page.data.patterns, r => r.key), ['BOX:2']);
  state.owner = ''; await page.loadPatterns(true);
  assert.equal(page.data.patterns.length, 0);
});
test('after a fresh library load a paid review task stays findable as the same task', async () => {
  const { page, state } = fixture();
  const task = { taskId: 'original-paid-task', status: 'PENDING', billingMode: 'AI_PASS',
    creditStatus: 'HELD', paidPassReviewRequired: true, mediaTemporarilyUnavailable: true };
  state.get = async route => ({ list: route === '/ai/temp-beta/history' ? [task] : [], hasMore: false });
  await page.loadPatterns(true);
  const [row] = page.data.filteredPatterns;
  assert.equal(row.status, '结果待核对');
  assert.match(row.creditLabel, /仍在预占/);
  page.onItemTap({ currentTarget: { dataset: { key: row.key } } });
  assert.deepEqual(state.routes, ['/pages/generating/generating?taskId=original-paid-task']);

  Object.assign(task, { status: 'SUCCESS', creditStatus: 'CAPTURED', chargedCredits: 1,
    quotedCredits: 1, paidPassReviewRequired: false });
  await page.loadPatterns(true);
  const [resolved] = page.data.filteredPatterns;
  assert.equal(resolved.key, row.key);
  assert.equal(resolved.status, 'AI 参考图');
  assert.match(resolved.creditLabel, /实际消耗 1 次/);
  page.onItemTap({ currentTarget: { dataset: { key: resolved.key } } });
  assert.equal(state.routes.at(-1), '/pages/ai-result/ai-result?taskId=original-paid-task');
});

test('draft opens the real board; saved entry opens its snapshot and focus filter resumes progress', async () => {
  const { page, state } = fixture();
  state.get = async route => ({ list: route === '/box/list' ? [{ id: 5 }] : route === '/draft/list' ? [{ id: 8 }] : [], hasMore: false });
  await page.loadPatterns(true);
  page.onItemTap({ currentTarget: { dataset: { key: 'DRAFT:8' } } });
  page.onItemTap({ currentTarget: { dataset: { key: 'BOX:5' } } });
  page.data.filter = 'focus'; page.onItemTap({ currentTarget: { dataset: { key: 'BOX:5' } } });
  assert.deepEqual(state.routes, ['/pages/draw/draw?draftId=8', '/pages/preview/preview?boxId=5', '/pages/focus-mode/focus-mode?boxId=5']);
});

test('an AI revision remains a separate drawing and never inherits or hides the original charge', () => {
  const task = { taskId: 'rc-task', status: 'SUCCESS', billingMode: 'AI_PASS',
    creditStatus: 'CAPTURED', chargedCredits: 1, quotedCredits: 1 };
  const original = { id: 9, historyId: 6, sourceTaskId: task.taskId,
    resultKind: 'AI_DESIGN_PREVIEW', experiencePatternReady: true };
  const history = { id: 6, taskId: task.taskId, resultKind: 'AI_DESIGN_PREVIEW' };
  for (const fields of [{ manualRevision: true }, { draftId: 14 }]) {
    const edit = { ...original, historyId: undefined, id: 11, ...fields };
    for (const boxes of [[original, edit], [edit, original], [edit]]) {
      const rows = lib.merge({ TASK: [task], BOX: boxes, HISTORY: [history] });
      assert.equal(rows.length, 2);
      const saved = rows.find(r => r.key === 'BOX:11');
      assert.deepEqual(saved.aliases, ['BOX:11']);
      assert.equal(saved.status, '手工修订');
      assert.equal(saved.taskId, task.taskId);
      assert.equal(saved.creditLabel, '修订未额外扣次');
      const source = rows.find(r => r !== saved);
      assert.equal(source.key, boxes.length === 1 ? 'TASK:rc-task' : 'BOX:9');
      assert.ok(source.aliases.includes('TASK:rc-task'));
      assert.match(source.creditLabel, /实际消耗 1 次/);
    }
  }
});
