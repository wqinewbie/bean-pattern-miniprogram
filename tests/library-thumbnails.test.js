const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const library = require('../utils/flow-library');

function fixture() {
  const state = { owner: 'fixture-owner', timers: [], exports: [], tasks: [], painted: [] };
  let definition;
  const dependencies = {
    '../../utils/canvas2d/core': require('../utils/canvas2d/core'),
    '../../utils/storage': { KEYS: { SESSION_ID: 'owner' }, get: () => state.owner },
    '../../utils/flow-library': library,
    '../../utils/config': { API_BASE_URL: 'https://fixture.invalid' },
    '../../utils/request': {}, '../../utils/login-trigger': {}, '../../utils/flow-navigation': {},
    '../../utils/canvas2d/export': { exportCanvasToTempFilePath: () => new Promise((resolve, reject) => state.exports.push({ resolve, reject })) }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/my-patterns/my-patterns'), 'utf8'), {
    Page: value => { definition = value; }, require: key => dependencies[key], wx: {},
    setTimeout: callback => { const timer = { callback }; state.timers.push(timer); return timer; },
    clearTimeout: timer => { if (timer) timer.cancelled = true; }
  });
  const context = { fillRect(...rect) { state.painted.push({ color: this.fillStyle, rect }); } };
  const page = { ...definition, data: { ...definition.data },
    setData(values, callback) {
      Object.entries(values).forEach(([key, value]) => {
        const match = /^filteredPatterns\[(\d+)\]\.thumbnailUrl$/.exec(key);
        if (match) this.data.filteredPatterns[Number(match[1])].thumbnailUrl = value;
        else this.data[key] = value;
      });
      if (callback) callback();
    },
    createSelectorQuery() { return { select() { return this; }, fields() { return this; },
      exec(callback) { state.tasks.push(callback([{ node: { getContext: () => context } }])); } }; }
  };
  page.onLoad(); page._owner = state.owner; page._visible = true;
  const raw = { id: 1, name: 'fixed grid', createdAt: '2026-09-13T01:00:00',
    mappedPixelData: [[{ id: 0, hex: '#000000', isExternal: true }, { id: 1, hex: '#123456' }]] };
  page._sources = Object.fromEntries(Object.keys(library.SOURCES).map(kind => [kind,
    { rows: kind === 'BOX' ? [raw] : [], hasMore: false, frontier: -Infinity }]));
  page.publishRows(20);
  function start() {
    const timer = state.timers.find(item => !item.cancelled && !item.ran);
    assert.ok(timer); timer.ran = true; timer.callback();
  }
  return { page, state, raw, start };
}

test('a static cover uses the material grid, preserves external cells and is reused by filters', async () => {
  const { page, state, start } = fixture(); start();
  assert.equal(state.exports.length, 1);
  assert.deepEqual(state.painted.map(item => item.color), ['#FFFDF7', '#123456']);
  state.exports[0].resolve('wxfile://fixture-cover.png'); await Promise.all(state.tasks);
  assert.equal(page.data.filteredPatterns[0].thumbnailUrl, 'wxfile://fixture-cover.png');
  page.onSearchInput({ detail: { value: 'fixed' } }); start();
  assert.equal(state.exports.length, 1, 'search does not repaint an unchanged cover');
  assert.equal(page.data.filteredPatterns[0].thumbnailUrl, 'wxfile://fixture-cover.png');
});

test('a late local export cannot reappear after switching account', async () => {
  const { page, state, start } = fixture(); start();
  state.owner = 'another-owner'; page.data.filteredPatterns = [];
  state.exports[0].resolve('wxfile://old-owner.png'); await Promise.all(state.tasks);
  assert.equal(page.data.filteredPatterns.length, 0);
  assert.deepEqual(Object.keys(page._thumbnailUrls), []);
});

test('filter changes cancel a pending cover without writing into a different visible row', async () => {
  const { page, state, start } = fixture(); start();
  page.onSearchInput({ detail: { value: 'does-not-match' } });
  state.exports[0].resolve('wxfile://stale-filter.png'); await Promise.all(state.tasks);
  assert.equal(page.data.filteredPatterns.length, 0);
  assert.deepEqual(Object.keys(page._thumbnailUrls), []);
});

test('changed grids discard the old cover and export failure keeps the result card usable', async () => {
  const { page, state, raw, start } = fixture(); start();
  state.exports[0].resolve('wxfile://first-grid.png'); await Promise.all(state.tasks);
  page._sources.BOX.rows = [{ ...raw, mappedPixelData: [[{ id: 2, hex: '#ABCDEF' }]] }];
  page.publishRows(20); start();
  assert.equal(page.data.filteredPatterns[0].thumbnailUrl, '');
  state.exports[1].reject(Error('local export unavailable')); await Promise.all(state.tasks);
  assert.equal(page.data.filteredPatterns[0].hasGrid, true);
  assert.equal(page.data.filteredPatterns[0].boxId, '1');
  assert.equal(page.data.filteredPatterns[0].thumbnailUrl, '');
});

test('a private cover error belongs only to the displayed URL and live owner epoch', () => {
  const { page, state } = fixture();
  page._sources.BOX.rows = [];
  const task = { taskId: 'test-cover', status: 'SUCCESS', aiImageUrl: 'https://fixture.invalid/one' };
  page._sources.TASK.rows = [task];
  page.publishRows(20);
  const row = () => page.data.filteredPatterns[0];
  const error = { currentTarget: { dataset: { key: row().key, src: task.aiImageUrl, epoch: row().thumbnailEpoch } } };
  page.onCoverError(error);
  page.publishRows(20);
  assert.equal(row().coverFailed, true);
  task.aiImageUrl = 'https://fixture.invalid/two';
  page.publishRows(20);
  page.onCoverError(error);
  assert.equal(row().coverFailed, false);
  error.currentTarget.dataset.src = task.aiImageUrl;
  ++page._epoch;
  page.onCoverError(error);
  assert.equal(row().coverFailed, false);
  state.owner = 'other';
  error.currentTarget.dataset.epoch = page._epoch;
  page.onCoverError(error);
  assert.equal(row().coverFailed, false);
});
