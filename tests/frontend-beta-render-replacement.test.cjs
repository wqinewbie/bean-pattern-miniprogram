'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {fixture, flush} = require('./protocol-harness.cjs');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('waiting on one task ignores a completed response belonging to another task', async () => {
  const f = fixture();
  const module = {exports: {}};
  const source = fs.readFileSync(path.join(f.root, 'mixins/temp-beta-generating.js'), 'utf8');
  vm.runInNewContext(source, {module, wx:f.wx, setTimeout, clearTimeout, require:id=>f.load(id.slice(3)+'.js')});
  const page = module.exports({data:{}});
  page.setData = fields => Object.assign(page.data, fields);
  f.wx.redirectTo = options => f.state.routes.push(options.url);
  page.onLoad({taskId:'current-test-task'});
  page.onShow();
  await flush();
  f.respond('/ai/task/current-test-task', {taskId:'different-test-task', status:'SUCCESS',
    resultKind:'AI_DESIGN_PREVIEW', aiPreviewStatus:'AI_PREVIEW_READY', aiImageUrl:'wxfile://other'});
  await flush();
  assert.equal(page.data.stopped, true);
  assert.match(page.data.statusText, /任务与当前图纸不符/);
  assert.deepEqual(f.state.routes, []);
  page.onUnload();
});

test('a failed replacement keeps the last exports but retires the action awaiting its saved box', async () => {
  const f = fixture();
  const page = f.tempBetaResult();
  const cell = {id: 'A1', r: 250, g: 240, b: 220};
  const route = '/ai/task/' + page.data.taskId;
  const task = width => ({
    taskId: page.data.taskId, status: 'SUCCESS', resultKind: 'AI_DESIGN_PREVIEW',
    patternStatus: 'PATTERN_READY', patternReady: false, experiencePatternReady: true, patternKind: 'EXPERIENCE_PATTERN',
    experiencePattern: {patternKind: 'EXPERIENCE_PATTERN', width, height: 1,
      mappedPixelData: [Array(width).fill(cell)], gridSha256: (width === 2 ? 'a' : 'b').repeat(64)}
  });
  async function refresh(snapshot) {
    const done = page.loadBetaResult();
    await flush();
    f.respond(route, snapshot);
    await done;
  }
  let renderSucceeded = true;
  page.renderFromMappedData = async rows => {
    if (!renderSucceeded) return false;
    page.setData({resultImageUrl: 'effect-' + rows[0].length, colorNumberImageUrl: 'codes-' + rows[0].length});
    return true;
  };
  await refresh(task(2));
  page.setData({boxId: '7', isSaved: true});
  const clicked = page.onEnterImmersive();
  await flush();
  const earlier = f.pending('/box/detail/7');

  renderSucceeded = false;
  await refresh(task(3));
  assert.equal(page.data.patternGridWidth, 2);
  assert.equal(page.data.colorNumberImageUrl, 'codes-2');
  assert.equal(page.betaFlowReady(), false);
  assert.equal(page.data.boxId, null);

  // Even a subsequent server rollback to the exact same bytes cannot revive the earlier tap.
  await refresh(task(2));
  assert.equal(page.betaFlowReady(), true);
  f.respond(earlier, {id: '7'});
  await clicked;
  assert.deepEqual(f.state.routes, []);
  assert.equal(page.data.boxId, null);

  renderSucceeded = true;
  await refresh(task(3));
  assert.equal(page.data.resultImageUrl, 'effect-3');
  assert.equal(page.data.colorNumberImageUrl, 'codes-3');
  assert.equal(page.data.patternGridWidth, 3);
  assert.equal(page.betaFlowReady(), true);
});

test('a reply explicitly identifying another task clears cached artwork and its rename dialog', async () => {
  const f = fixture(), page = f.tempBetaResult();
  page.setData({resultImageUrl:'previous', colorNumberImageUrl:'previous-codes'});
  page.onRenameFlowPattern();
  const done = page.loadBetaResult();
  await flush();
  f.respond('/ai/task/' + page.data.taskId, {taskId:'other-test-task', status:'SUCCESS'});
  await done;
  assert.equal(page.betaFlowReady(), false);
  assert.equal(page.data.showFlowRename, false);
  assert.equal(page.data.resultImageUrl, '');
  assert.match(page.data.betaError, /任务与当前图纸不符/);
});

test('the verified saved version resumes without creating another box and survives a stale lookup', async () => {
  const f = fixture(), page = f.tempBetaResult();
  const hash = 'b'.repeat(64), id = '9007199254741011';
  const cell = { id: 'A1', r: 250, g: 240, b: 220 };
  const task = { taskId: page.data.taskId, status: 'SUCCESS', resultKind: 'AI_DESIGN_PREVIEW',
    patternStatus: 'PATTERN_READY', patternReady: false, experiencePatternReady: true, patternKind: 'EXPERIENCE_PATTERN',
    experiencePattern: { patternKind: 'EXPERIENCE_PATTERN', width: 2, height: 1,
      mappedPixelData: [[cell, cell]], gridSha256: hash } };
  page.renderFromMappedData = async () => {
    page.setData({ resultImageUrl: 'wxfile://effect', colorNumberImageUrl: 'wxfile://codes' });
    return true;
  };
  async function read(savedPattern, between) {
    const work = page.loadBetaResult();
    await flush();
    if (between) between();
    f.respond('/ai/task/' + task.taskId, { ...task, savedPattern });
    await work;
  }
  page.clearBetaImages();
  await read({ gridSha256: 'a'.repeat(64), boxId: id });
  assert.ok(!page.data.boxId);
  await read({ gridSha256: hash, boxId: id, name: 'saved' });
  assert.equal(page.data.boxId, id);
  assert.equal(page.data.name, 'saved');
  assert.equal(page.data.canEnterFocusMode, true);
  await read({ gridSha256: hash }, () => page.setData({ boxId: '77', name: 'new' }));
  assert.equal(page.data.boxId, '77');
  await read({ gridSha256: hash });
  assert.equal(page.data.boxId, null);
  assert.equal(page.data.isSaved, false);
  assert.equal(f.state.requests.filter(r => r.method === 'POST').length, 0);
});
