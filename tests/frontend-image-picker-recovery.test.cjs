'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, clone, IDENTITY_B } = require('./protocol-harness.cjs');

const image = 'wxfile://previous-crop';
const chosen = 'wxfile://replacement';
const denied = { errMsg: 'chooseImage:fail auth deny (synthetic)' };
const cancelled = { errMsg: 'chooseImage:fail cancel' };

function legacy() {
  const f = fixture();
  const definition = f.load('utils/workbench-direct.js');
  const requests = [];
  const imports = [];
  const page = {
    ...definition, data: clone(definition.data),
    setData(patch) { Object.assign(this.data, patch); },
    loadBrandsFromServer() {}, addScrollHintAnimation() {},
    prepareSelectedImage(path) { imports.push(path); this.setData({ imageUrl: path }); }
  };
  f.wx.chooseMedia = request => requests.push(request);
  page.onLoad({});
  page.setData({ imageUrl: image, resultReady: true });
  return { f, page, requests, imports };
}

function shared() {
  const f = fixture();
  const definition = f.load('mixins/temp-beta-generate.js')({ data: {}, syncTabBar() {} });
  const requests = [], imports = [];
  const page = {
    ...definition, data: clone(definition.data),
    setData(patch) { Object.assign(this.data, patch); },
    loadBetaHistory() {}, openBetaCrop(path) { imports.push(path); }
  };
  f.wx.chooseImage = request => requests.push(request);
  f.wx.getImageInfo = call => call.success({ type: 'png', width: 128, height: 128, orientation: 'up' });
  page.onLoad({});
  page.onShow();
  page.setData({ workbenchMode: 'direct', uploadedImage: image, hasCropSource: true });
  return { f, page, requests, imports };
}

test('legacy route opens a single picker and explains permission denial without discarding the image', () => {
  const { f, page, requests, imports } = legacy();
  page.onChooseImage();
  page.onChooseImage();
  assert.equal(requests.length, 1);
  requests[0].fail(denied);
  assert.match(f.state.toasts.at(-1).title, /权限/);
  assert.equal(page.data.imageUrl, image);
  assert.equal(page.data.resultReady, true);
  assert.deepEqual(imports, []);
  page.onChooseImage();
  assert.equal(requests.length, 2);
  requests[1].fail(cancelled);
  assert.equal(f.state.toasts.length, 1);
});

test('legacy route defers the selected image until the page returns and consumes it once', () => {
  const { page, requests, imports } = legacy();
  page.onChooseImage();
  page.onHide();
  const result = { tempFiles: [{ tempFilePath: chosen }] };
  requests[0].success(result);
  assert.deepEqual(imports, []);
  page.onShow();
  page.onShow();
  requests[0].success(result);
  assert.deepEqual(imports, [chosen]);
});

test('legacy denial before page return is shown on return, while cancellation stays quiet', () => {
  const { f, page, requests } = legacy();
  page.onChooseImage();
  page.onHide();
  requests[0].fail(denied);
  assert.equal(f.state.toasts.length, 0);
  page.onShow();
  assert.match(f.state.toasts.at(-1).title, /权限/);
});

test('shared route ignores a late permission failure across an account change', () => {
  const { f, page, requests } = shared();
  page.onChooseImage();
  page.onHide();
  f.identity.acceptLogin({ id: '202', accountIdentity: IDENTITY_B }, 'SYNTHETIC_OWNER_B');
  page.onShow();
  requests[0].fail(denied);
  assert.equal(page.data.betaError, '');
  page.onChooseImage();
  assert.equal(requests.length, 2);
});

test('shared direct mode handles denial, cancel and a success returned before onShow', async () => {
  const { page, requests, imports } = shared();
  page.onChooseImage();
  page.onChooseImage();
  assert.equal(requests.length, 1);
  requests[0].fail(denied);
  assert.match(page.data.betaError, /权限/);
  assert.doesNotMatch(page.data.betaError, /积分/);
  assert.equal(page.data.uploadedImage, image);
  page.setData({ betaError: '' });
  page.onChooseImage();
  requests[1].fail(cancelled);
  assert.equal(page.data.betaError, '');
  page.onChooseImage();
  page.onHide();
  await requests[2].success({ tempFilePaths: [chosen], tempFiles: [{ size: 500 }] });
  page.onShow();
  assert.deepEqual(imports, [chosen]);
});

test('both routes allow another attempt after a synchronous platform failure', () => {
  for (const make of [legacy, shared]) {
    const { f, page, requests } = make();
    const api = make === legacy ? 'chooseMedia' : 'chooseImage';
    const original = f.wx[api];
    f.wx[api] = () => { throw Error('synthetic native failure'); };
    assert.doesNotThrow(() => page.onChooseImage());
    f.wx[api] = original;
    page.onChooseImage();
    assert.equal(requests.length, 1);
  }
});

test('explicit maker routes are one-shot, account-bound and immune to a stale navigation failure', () => {
  const f = fixture();
  const entry = f.load('utils/workbench-entry.js');
  const oldFail = entry.queue({ mode: 'ai' });
  entry.queue({ mode: 'direct' });
  oldFail();
  assert.equal(entry.consume().mode, 'direct');
  assert.equal(entry.consume(), null);
  const currentFail = entry.queue({ mode: 'direct' });
  currentFail();
  assert.equal(entry.consume(), null);
  entry.queue({ mode: 'ai' });
  f.values.set('sessionId', 'SYNTHETIC_OWNER_B');
  assert.equal(entry.consume(), null);
});
