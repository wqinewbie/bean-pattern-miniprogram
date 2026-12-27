const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const beta = require('../utils/ai-beta');
function load(file, dependencies, globals = {}) {
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    module, require: name => { assert.ok(name in dependencies, 'Unexpected dependency ' + name); return dependencies[name]; },
    setTimeout, clearTimeout, ...globals
  });
  return module.exports;
}
function fixture() {
  const state = { owner: 'owner-a', requests: [], routes: [], album: [], handoffs: [], names: 0, toasts: [] };
  const storage = { KEYS: { SESSION_ID: 'session' }, get: () => state.owner, setJSON: (key, value) => state.handoffs.push(value) };
  const wx = { showToast: value => state.toasts.push(value), getWindowInfo: () => ({}) };
  const api = {
    post: async (endpoint, body) => { state.requests.push({ endpoint, body }); return state.post ? state.post(endpoint, body) : { boxId: 22, name: body.name, alreadySaved: false }; },
    put: async (endpoint, body) => { state.requests.push({ endpoint, body }); return state.put ? state.put(endpoint, body) : undefined; },
    get: async endpoint => { state.requests.push({ endpoint }); return state.get ? state.get(endpoint) : state.detail; }
  };
  const request = { ...api, forOwner(account, valid) {
    return Object.fromEntries(['post', 'put', 'get'].map(method => [method, async (...args) => {
      assert.equal(state.owner, account); if (!valid()) throw Error('OPERATION_CANCELLED');
      const value = await api[method](...args); if (!valid()) throw Error('OPERATION_CANCELLED'); return value;
    }]));
  } };
  const flow = load('utils/flow-pattern-actions.js', {
    './storage': storage, './request': request, './login-trigger': { showLogin: callback => { state.loginCallback = callback; } },
    './name-helper': { generatePatternName: () => 'default-' + (++state.names) },
    './flow-navigation': { open: url => state.routes.push(url) },
    './save-image': { saveImage: async (url, valid, onNative) => { if (!valid()) throw Error('OPERATION_CANCELLED'); if (onNative) onNative(); if (state.saveImage) await state.saveImage(url); state.album.push(url); } }
  }, { wx });
  const mixin = load('mixins/temp-beta-result.js', {
    '../utils/save-protocol': require('../utils/save-protocol'),
    '../utils/flow-pattern-actions': flow, '../utils/flow-navigation': { open: url => state.routes.push(url) },
    '../utils/request': request, '../utils/storage': storage, '../utils/config': { TOOLS_ONLY_RELEASE: false }, '../utils/ai-beta': beta,
    '../utils/style-credits': require('../utils/style-credits'), '../utils/pattern-edit-guard': require('../utils/pattern-edit-guard'),
    '../utils/pattern-operation': { claimHandoff: key => { state.claimedKey = key; } },
    '../utils/color-matcher': { calcColorStats: grid => [{ id: 'A1', r: 255, g: 255, b: 255, count: grid.flat().length }] }
  }, { wx });
  const page = mixin({ data: {} }); page.data = { ...page.data };
  page.setData = value => Object.assign(page.data, value);
  page.onLoad({ taskId: 'task-1' }); page._betaVisible = true; page._betaGridSha256 = 'hash-v1';
  Object.assign(page.data, { patternKind: 'EXPERIENCE_PATTERN', patternStatus: beta.PATTERN_READY, experiencePatternReady: true,
    gridData: [['A1', 'A1'], ['A1', 'A1']], originalImageUrl: '/source.png', resultImageUrl: '/effect.png', colorNumberImageUrl: '/codes.png' });
  return { state, page, flow, api };
}
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

test('album panel defaults to effect plus codes, does not save a box or spend credits, and retries only remaining image', async () => {
  const { state, page } = fixture(); page.onOpenSaveImages();
  assert.equal(page.data.exportOriginal, false); assert.equal(page.data.exportEffect, true); assert.equal(page.data.exportCodes, true);
  state.saveImage = async url => { if (url === '/codes.png') throw Error('auth deny'); };
  await page.onConfirmSaveImages(); assert.deepEqual(state.album, ['/effect.png']); assert.match(page.data.exportError, /已保存 1 张/);
  assert.equal(page.data.exportEffect, false); assert.equal(page.data.exportCodes, true);
  state.saveImage = null; await page.onConfirmSaveImages(); assert.deepEqual(state.album, ['/effect.png', '/codes.png']);
  assert.equal(state.requests.length, 0); assert.equal(page.data.showSaveImages, false);
});

test('album panel cancels an export that completes after leaving, but native permission hide preserves the authorized batch', async () => {
  const { flow, state } = fixture(); let release;
  const methods = flow.panelMethods(() => new Promise(resolve => { release = resolve; }));
  const page = { ...methods, _patternVisible: true, _patternEpoch: 1, data: {}, setData(value) { Object.assign(this.data, value); } };
  page.onOpenSaveImages(); const pending = page.onConfirmSaveImages(); await flush();
  page._patternVisible = false; page._patternEpoch++; release({ effect: '/effect.png', codes: '/codes.png' });
  await pending; assert.equal(state.album.length, 0);
  const native = fixture(); native.page.onOpenSaveImages();
  native.state.saveImage = async url => { if (url === '/effect.png') native.page.onHide(); };
  await native.page.onConfirmSaveImages(); assert.deepEqual(native.state.album, ['/effect.png', '/codes.png']);
});
