const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const lib = require('../utils/flow-library');

// Synthetic records and in-memory endpoint responses only. No server or user data.
function fixture(data = {}) {
  const state = { owner: 'library-owner', data, calls: [], puts: [], timers: [] };
  let definition;
  const routes = Object.fromEntries(Object.entries(lib.SOURCES).map(([kind, route]) => [route, kind]));
  const dependencies = {
    '../../utils/canvas2d/core': require('../utils/canvas2d/core'),
    '../../utils/flow-library': lib,
    '../../utils/storage': { KEYS: { SESSION_ID: 'owner' }, get: () => state.owner },
    '../../utils/config': { API_BASE_URL: 'https://fixture.invalid' },
    '../../utils/login-trigger': {}, '../../utils/flow-navigation': { open() {} },
    '../../utils/request': { forOwner: (owner, current) => ({
      async get(route, params) {
        const taskId = route.startsWith('/ai/task/') ? decodeURIComponent(route.slice('/ai/task/'.length)) : '';
        state.calls.push({ kind: taskId ? 'TASK_DETAIL' : routes[route], taskId, ...params });
        if (state.beforeGet) await state.beforeGet(route, params);
        if (owner !== state.owner || !current()) throw Error('OPERATION_CANCELLED');
        if (taskId) {
          const task = (state.data.TASK || []).find(row => row.taskId === taskId);
          if (!task) throw Error('TASK_NOT_FOUND');
          return { ...task };
        }
        const rows = state.data[routes[route]] || [];
        const offset = (params.page - 1) * params.pageSize;
        return { list: rows.slice(offset, offset + params.pageSize), hasMore: offset + params.pageSize < rows.length };
      },
      async put(route, body) { state.puts.push({ route, body }); return {}; }
    }) }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/my-patterns/my-patterns'), 'utf8'), {
    Page: value => { definition = value; }, require: name => dependencies[name],
    setTimeout: (callback, ms) => {
      const timer = { ms, callback: () => { timer.cancelled = true; return callback(); } };
      state.timers.push(timer); return timer;
    },
    clearTimeout: timer => { if (timer) timer.cancelled = true; }, wx: { showToast() {}, stopPullDownRefresh() {} }
  });
  const page = { ...definition, data: { ...definition.data },
    setData(values, callback) { Object.assign(this.data, values); if (callback) callback(); }, renderThumbnails() {} };
  page.onLoad(); page._visible = true;
  return { page, state };
}
const keys = page => Array.from(page.data.patterns, row => row.key);
const records = (kind, count, day) => Array.from({ length: count }, (_, i) => {
  const time = '2026-09-' + String(day).padStart(2, '0') + 'T12:' + String(59 - i).padStart(2, '0') + ':00';
  return { id: i + 1, taskId: kind === 'TASK' ? 'task-' + i : undefined, createdAt: time, updatedAt: time, status: 'SUCCESS' };
});

test('mixed date formats use the same Shanghai instant, including explicit offsets and fractions', () => {
  const expected = Date.parse('2026-09-08T09:00:00+08:00');
  for (const value of ['2026-09-08 09:00:00', '2026-09-08T09:00:00', '2026-09-08T01:00:00Z', '2026-09-08T09:00:00+0800'])
    assert.equal(lib.timestamp(value), expected);
  assert.equal(lib.timestamp('2026-09-08T09:00:00.123456'), expected + 123);
  assert.equal(lib.timestamp('not-a-date'), 0);
  const rows = lib.merge({ BOX: [{ id: 1, createdAt: '2026-09-08T09:00:00' }], TASK: [{ taskId: 'later', createdAt: '2026-09-08 18:00:00' }] });
  assert.equal(rows[0].key, 'TASK:later');
});

test('favorite, focus and completion timestamps do not reorder created patterns; drafts match updated pagination', () => {
  const newer = { id: 2, createdAt: '2026-09-08T10:00:00' };
  const older = { id: 1, createdAt: '2026-09-08T09:00:00', updatedAt: '2026-09-08T11:00:00', isFavorite: true, focusStartedAt: '2026-09-08T11:00:00' };
  assert.deepEqual(lib.merge({ BOX: [older, newer] }).map(row => row.key), ['BOX:2', 'BOX:1']);
  const mixed = lib.merge({ BOX: [newer], TASK: [{ taskId: 'old', createdAt: older.createdAt, completedAt: older.updatedAt }], DRAFT: [older] });
  assert.deepEqual(mixed.map(row => row.key), ['DRAFT:1', 'BOX:2', 'TASK:old']);
});

test('four-source buffering produces the exact global prefix and load more only appends', async () => {
  const data = { BOX: records('BOX', 40, 8), HISTORY: records('HISTORY', 40, 7), DRAFT: records('DRAFT', 40, 6), TASK: records('TASK', 40, 5) };
  const expected = lib.merge(data).map(row => row.key);
  const { page, state } = fixture(data);
  await page.loadPatterns(true);
  assert.deepEqual(keys(page), expected.slice(0, 20));
  assert.ok(state.calls.length <= 5, 'initial load reads only enough pages to prove the first 20');
  assert.ok(Object.values(page._sources).reduce((n, source) => n + source.rows.length, 0) < expected.length);
  let rounds = 0;
  while (page.data.hasMore) {
    const previous = keys(page);
    await page.loadPatterns(false);
    assert.deepEqual(keys(page).slice(0, previous.length), previous);
    assert.deepEqual(keys(page), expected.slice(0, keys(page).length));
    assert.ok(++rounds < 12);
  }
  assert.deepEqual(keys(page), expected);
  assert.equal(new Set(keys(page)).size, expected.length);
});

test('returning to a populated library shows loading until refreshed records arrive', async () => {
  const { page, state } = fixture({ DRAFT: records('DRAFT', 3, 8) });
  await page.loadPatterns(true);
  page.onFilter({ currentTarget: { dataset: { filter: 'draft' } } });
  const before = keys(page);
  let release;
  const response = new Promise(resolve => { release = resolve; });
  state.beforeGet = () => response;
  const pending = page.loadPatterns(true);
  try {
    assert.equal(page.data.loading, true, 'pending refresh must not render the empty-library action');
    assert.equal(page.data.loadingMore, false);
  } finally {
    release();
    await pending;
  }
  assert.equal(page.data.loading, false);
  assert.equal(page.data.filter, 'draft');
  assert.deepEqual(keys(page), before);
  assert.deepEqual(Array.from(page.data.filteredPatterns, row => row.key), before);
});

test('equal timestamp groups stay buffered until all possible ties are known', async () => {
  const data = { BOX: records('BOX', 30, 8).map(row => ({ ...row, createdAt: '2026-09-08T12:00:00' })), HISTORY: records('HISTORY', 25, 7) };
  const { page } = fixture(data), expected = lib.merge(data).map(row => row.key);
  await page.loadPatterns(true);
  assert.equal(page._sources.BOX.page, 3);
  assert.deepEqual(keys(page), expected.slice(0, 20));
  while (page.data.hasMore) { const previous = keys(page); await page.loadPatterns(false); assert.deepEqual(keys(page).slice(0, previous.length), previous); }
  assert.deepEqual(keys(page), expected);
});

test('work per click stays bounded even when a timestamp group spans many pages', async () => {
  const data = { BOX: Array.from({ length: 400 }, (_, i) => ({ id: i + 1, createdAt: '2026-09-08T12:00:00' })) };
  const { page, state } = fixture(data);
  await page.loadPatterns(true);
  assert.equal(state.calls.length, 8);
  assert.equal(page.data.hasMore, true);
  assert.ok(page._sources.BOX.rows.length < 400);
  assert.equal(keys(page).length, 0, 'do not pretend tied pages already form a complete prefix');
});

test('favorite updates in place without resetting loaded pages or the current filter', async () => {
  const { page, state } = fixture({ BOX: records('BOX', 40, 8) });
  await page.loadPatterns(true); await page.loadPatterns(false);
  const before = keys(page), callCount = state.calls.length, row = page._rows[before[35]];
  await page.favorite(row, state.owner, page._epoch);
  assert.deepEqual(keys(page), before);
  assert.equal(state.calls.length, callCount);
  assert.equal(page._rows[row.key].favorite, true);
  page.onFilter({ currentTarget: { dataset: { filter: 'favorite' } } });
  assert.deepEqual(Array.from(page.data.filteredPatterns, item => item.key), [row.key]);
  await page.favorite(page._rows[row.key], state.owner, page._epoch);
  assert.equal(page.data.filter, 'favorite'); assert.equal(page.data.filteredPatterns.length, 0);
  assert.deepEqual(keys(page), before);
});

test('explicit reverse history links collapse, while unrelated drafts remain independent', () => {
  const rows = lib.merge({ BOX: [{ id: 1 }], HISTORY: [{ id: 9, boxId: 1 }], DRAFT: [{ id: 2, boxId: 1 }] });
  assert.deepEqual(rows.map(row => row.key), ['BOX:1', 'DRAFT:2']);
  assert.deepEqual(rows[0].aliases, ['BOX:1', 'HISTORY:9']);
});

test('late canonical snapshots replace the displayed reference in place', async () => {
  const { page } = fixture({ HISTORY: [{ id: 9, boxId: 1, createdAt: '2026-09-08T12:00:00' }, { id: 10, createdAt: '2026-09-08T11:00:00' }] });
  await page.loadPatterns(true);
  page._sources.BOX.rows.push({ id: 1, createdAt: '2026-09-08T10:00:00' });
  page.publishRows();
  assert.deepEqual(keys(page), ['BOX:1', 'HISTORY:10']);
});

test('status polling updates known tasks without inserting a newly created head', async () => {
  const old = { taskId: 'old', status: 'PROCESSING', createdAt: '2026-09-08 09:00:00' };
  const { page, state } = fixture({ TASK: [old] });
  await page.loadPatterns(true);
  const timer = state.timers.find(item => item.ms === 5000 && !item.cancelled);
  state.data.TASK = [{ taskId: 'new', status: 'SUCCESS', createdAt: '2026-09-08 10:00:00' }, { ...old, status: 'SUCCESS' }];
  await timer.callback();
  assert.deepEqual(keys(page), ['TASK:old']);
  assert.equal(page.data.patterns[0].running, false);
  await page.loadPatterns(true);
  assert.deepEqual(keys(page), ['TASK:new', 'TASK:old']);
});

test('a new row ahead of the displayed tail waits for explicit refresh', async () => {
  const { page } = fixture({ BOX: records('BOX', 25, 8) });
  await page.loadPatterns(true);
  const before = keys(page);
  page._sources.BOX.rows.push({ id: '9001', createdAt: '2026-09-09T12:00:00' });
  page.publishRows(40);
  assert.deepEqual(keys(page).slice(0, before.length), before);
  assert.equal(keys(page).includes('BOX:9001'), false);
  assert.equal(page.data.refreshAvailable, true);
});

test('switching accounts discards buffered and visible records from the old owner', async () => {
  const { page, state } = fixture({ BOX: records('BOX', 40, 8) });
  await page.loadPatterns(true);
  assert.ok(page._sources.BOX.rows.length > page.data.patterns.length);
  state.owner = 'another-owner'; state.data = { BOX: [{ id: 99, createdAt: '2026-09-08T12:00:00' }] };
  await page.loadPatterns(true);
  assert.deepEqual(keys(page), ['BOX:99']);
  assert.equal(page._sources.BOX.rows.length, 1);
});

test('a failed next source page preserves the prefix and retries without rereading finished sources', async () => {
  const data = { BOX: records('BOX', 40, 8), TASK: records('TASK', 1, 9) };
  const { page, state } = fixture(data);
  let fail = true;
  state.beforeGet = async (route, params) => {
    if (route === '/box/list' && params.page === 2 && fail) throw Error('fixture timeout');
  };
  await page.loadPatterns(true);
  const first = keys(page);
  assert.equal(first.length, 20);
  await page.loadPatterns(false);
  assert.deepEqual(keys(page), first);
  assert.equal(page._sources.BOX.page, 2);
  assert.match(page.data.loadError, /部分/);
  fail = false;
  await page.onRetry();
  assert.deepEqual(keys(page).slice(0, first.length), first);
  assert.deepEqual(keys(page), lib.merge(data).slice(0, 40).map(row => row.key));
  assert.equal(page.data.loadError, '');
  assert.deepEqual(state.calls.filter(call => call.kind === 'BOX').map(call => call.page), [1, 2, 2]);
  for (const kind of ['HISTORY', 'DRAFT', 'TASK']) assert.equal(state.calls.filter(call => call.kind === kind).length, 1);
});

const nextPoll = state => [...state.timers].reverse().find(timer => timer.ms === 5000 && !timer.cancelled);

test('running tasks past the first page refresh by ID without inserting a new head or changing pagination', async () => {
  const tasks = records('TASK', 25, 8);
  tasks[24].status = 'PROCESSING';
  const { page, state } = fixture({ TASK: tasks });
  await page.loadPatterns(true); await page.loadPatterns(false);
  const before = keys(page), sourcePage = page._sources.TASK.page, frontier = page._sources.TASK.frontier;
  const timer = nextPoll(state), callsBefore = state.calls.length;
  tasks[24] = { ...tasks[24], status: 'SUCCESS' };
  tasks.unshift({ taskId: 'new-head', status: 'SUCCESS', createdAt: '2026-09-09 12:00:00' });
  await timer.callback();
  assert.equal(page._rows['TASK:task-24'].running, false);
  assert.deepEqual(keys(page), before);
  assert.equal(page._sources.TASK.page, sourcePage); assert.equal(page._sources.TASK.frontier, frontier);
  assert.deepEqual(state.calls.slice(callsBefore).map(call => [call.kind, call.taskId]), [['TASK_DETAIL', 'task-24']]);
});

test('AI-ready tasks keep refreshing while the pattern compiles, then show the completed grid and stop', async () => {
  const task = { taskId: 'compiling', status: 'SUCCESS', patternStatus: 'PATTERN_COMPILING',
    resultKind: 'AI_DESIGN_PREVIEW', createdAt: '2026-09-08 12:00:00' };
  const { page, state } = fixture({ TASK: [task] });
  await page.loadPatterns(true);
  assert.equal(page.data.patterns[0].status, '正在制作图纸');
  const timer = nextPoll(state); assert.ok(timer);
  state.data.TASK[0] = { ...task, patternStatus: 'PATTERN_READY', experiencePatternReady: true,
    experiencePattern: { mappedPixelData: [[{ hex: '#123456' }, { hex: '#123456' }]] } };
  await timer.callback();
  assert.equal(page.data.patterns[0].status, 'AI 体验图纸');
  assert.equal(page.data.patterns[0].dimensions, '2 × 1');
  assert.equal(page.data.patterns[0].hasGrid, true);
  assert.equal(nextPoll(state), undefined);
});

test('task refresh batches are bounded and rotate so a slow first task cannot starve later tasks', async () => {
  const { page, state } = fixture({ TASK: records('TASK', 9, 8).map(row => ({ ...row, status: 'PROCESSING' })) });
  await page.loadPatterns(true);
  const before = keys(page);
  let active = 0, maxActive = 0;
  state.beforeGet = async route => {
    if (!route.startsWith('/ai/task/')) return;
    maxActive = Math.max(maxActive, ++active);
    await new Promise(resolve => setImmediate(resolve)); --active;
  };
  for (let round = 0; round < 3; round++) {
    const count = state.calls.length;
    await nextPoll(state).callback();
    assert.ok(state.calls.length - count <= 4);
    assert.deepEqual(keys(page), before);
  }
  assert.ok(maxActive <= 4);
  assert.equal(new Set(state.calls.filter(call => call.kind === 'TASK_DETAIL').map(call => call.taskId)).size, 9);
});

test('one failed task refresh preserves its state while another completes and can retry automatically', async () => {
  const tasks = records('TASK', 2, 8).map(row => ({ ...row, status: 'PROCESSING' }));
  const { page, state } = fixture({ TASK: tasks });
  await page.loadPatterns(true);
  const before = keys(page);
  state.data.TASK = tasks.map(row => ({ ...row, status: 'SUCCESS' }));
  state.beforeGet = async route => { if (route === '/ai/task/task-0') throw Error('fixture timeout'); };
  await nextPoll(state).callback();
  assert.equal(page._rows['TASK:task-0'].running, true);
  assert.equal(page._rows['TASK:task-1'].running, false);
  assert.match(page.data.loadError, /状态暂未更新/);
  assert.deepEqual(keys(page), before);
  state.beforeGet = null;
  await nextPoll(state).callback();
  assert.equal(page._rows['TASK:task-0'].running, false);
  assert.equal(page.data.loadError, '');
  assert.equal(nextPoll(state), undefined);
});

test('hidden page and changed owner reject late task responses without rescheduling', async () => {
  for (const cancel of [(page) => page.onHide(), (_, state) => { state.owner = 'other-owner'; }]) {
    const { page, state } = fixture({ TASK: [{ taskId: 'late', status: 'PROCESSING', createdAt: '2026-09-08 12:00:00' }] });
    await page.loadPatterns(true);
    let release;
    state.beforeGet = () => new Promise(resolve => { release = resolve; });
    const pending = nextPoll(state).callback();
    state.data.TASK[0] = { ...state.data.TASK[0], status: 'SUCCESS' };
    cancel(page, state); release(); await pending;
    assert.equal(page._rows['TASK:late'].running, true);
    assert.equal(nextPoll(state), undefined);
  }
});

test('load-more cancels an in-flight polling generation without clearing the displayed prefix', async () => {
  const tasks = records('TASK', 25, 8); tasks[0].status = 'PROCESSING';
  const { page, state } = fixture({ TASK: tasks });
  await page.loadPatterns(true);
  let release;
  state.beforeGet = route => route.startsWith('/ai/task/')
    ? new Promise(resolve => { release = resolve; }) : Promise.resolve();
  const oldPoll = nextPoll(state).callback();
  const before = keys(page);
  await page.loadPatterns(false);
  tasks[0] = { ...tasks[0], status: 'SUCCESS' };
  release(); await oldPoll;
  assert.deepEqual(keys(page).slice(0, before.length), before);
  assert.equal(page._rows['TASK:task-0'].running, true, 'a retired poll cannot overwrite the newer list read');
  state.beforeGet = null;
  await nextPoll(state).callback();
  assert.equal(page._rows['TASK:task-0'].running, false);
});
