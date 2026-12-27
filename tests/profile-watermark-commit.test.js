const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture() {
  let definition;
  const local = new Map([['enabled', false], ['text', 'SYNTH_OLD']]);
  const app = {globalData: {watermarkConfigLoaded: true, watermarkConfig: {
    enabled: false, text: 'SYNTH_OLD', isVip: true, canCustomize: true
  }}};
  const calls = {posts: 0, successToasts: 0};
  const request = {
    post: async () => { calls.posts++; throw Error('仅VIP用户可以自定义水印'); },
    get: async () => { throw Error('offline'); }
  };
  const storage = {KEYS: {WATERMARK_ENABLED: 'enabled', WATERMARK_TEXT: 'text', SESSION_ID: 'session'},
    get: (k, d) => k === 'session' ? 'synthetic-session' : local.has(k) ? local.get(k) : d,
    set: (k, v) => local.set(k, v), remove: k => local.delete(k)};
  const store = {get: (k, d) => app.globalData[k] === undefined ? d : app.globalData[k], set: (k, v) => { app.globalData[k] = v; }};
  const context = {getApp: () => app, console: {error() {}}, wx: {
    showLoading() {}, hideLoading() {}, showToast(v) { if (v.icon === 'success') calls.successToasts++; }
  }, require: n => n.endsWith('/request') ? request : n.endsWith('/storage') ? storage : n.endsWith('/store') ? store : {}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../pages/profile/profile.js'), 'utf8'), {...context, Page: d => { definition = d; }});
  const page = {...definition, data: {...definition.data, canCustomizeWatermark: true, watermarkEnabled: false,
    watermarkText: 'SYNTH_OLD', draftWatermarkEnabled: false, draftWatermarkText: 'SYNTH_NEW'},
    setData(v) { Object.assign(this.data, v); }};
  const module = {exports: {}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../utils/watermark-helper.js'), 'utf8'), {...context, module});
  return {page, local, app, calls, helper: module.exports};
}

test('permission denial followed by offline refresh cannot export with the old no-watermark entitlement', async () => {
  const f = fixture();
  await f.page.onConfirmSettings();
  assert.equal(f.calls.posts, 1);
  assert.equal(f.calls.successToasts, 0);
  assert.equal(f.local.has('enabled'), false);
  assert.equal(f.page.data.canCustomizeWatermark, false);
  const exported = await f.helper.getWatermarkConfig();
  assert.equal(exported.watermarkConfig.enabled, true);
  assert.notEqual(exported.watermarkConfig.text, 'SYNTH_OLD');
  assert.notEqual(exported.watermarkConfig.text, 'SYNTH_NEW');
});

test('nonVIP closing settings cannot commit a stale editable draft or announce a save', async () => {
  const f = fixture(); f.page.data.canCustomizeWatermark = false;
  await f.page.onConfirmSettings();
  assert.equal(f.calls.posts, 0);
  assert.equal(f.calls.successToasts, 0);
  assert.equal(f.local.get('text'), 'SYNTH_OLD');
  assert.equal(f.page.data.watermarkText, 'SYNTH_OLD');
});
