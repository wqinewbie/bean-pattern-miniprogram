const storage = require('./storage');
const request = require('./request');
const identity = require('./account-identity');
const drawingStorage = require('./drawing-storage-codec');
const handoffs = new Map();
let editSequence = 0;
const EDIT_STORAGE_TIP = '本机存储未就绪，请检查可用空间后重试';
const owner = () => storage.get(storage.KEYS.SESSION_ID, '');
const cancelled = () => new Error('OPERATION_CANCELLED');

function current(page) { return !page._patternDestroyed && page._patternOwner === owner() && page._patternIdentityEpoch === identity.epoch(); }
function invalidate(page) {
  page._patternEpoch = (page._patternEpoch || 0) + 1;
  for (const task of page._patternNativeTasks || []) { try { if (task && task.abort) task.abort(); } catch (_) {} }
  page._patternNativeTasks = [];
}
function begin(page) {
  invalidate(page);
  return capture(page);
}
// A nested step (e.g. history recovery during a box save) belongs to the
// caller's epoch. It must not cancel the action waiting for its result.
function capture(page, sameDocument = () => true) {
  const epoch = page._patternEpoch;
  const valid = () => current(page) && page._patternVisible !== false && epoch === page._patternEpoch && sameDocument();
  const check = () => { if (!valid()) throw cancelled(); };
  check();
  return { valid, check, request: request.forOwner(page._patternOwner, valid, task => {
    if (valid()) page._patternNativeTasks.push(task); else if (task && task.abort) task.abort();
  }) };
}
function bounded(promise, ms = 15000, message = '图片处理超时，请重试') {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    Promise.resolve(promise).then(value => { clearTimeout(timer); resolve(value); }, () => {
      clearTimeout(timer); reject(new Error('图片处理失败，请重新选择或重试'));
    });
  });
}
function imageInfo(path) {
  return bounded(new Promise((resolve, reject) => wx.getImageInfo({ src: path, success: resolve, fail: reject })));
}
function loadImage(canvas, path) {
  return new Promise((resolve, reject) => {
    const image = canvas.createImage();
    const timer = setTimeout(() => finish(new Error('图片解码超时，请重新选择')), 15000);
    let done = false;
    function finish(error) {
      if (done) return; done = true; clearTimeout(timer); image.onload = null; image.onerror = null;
      if (error) reject(error); else resolve(image);
    }
    image.onload = () => finish(); image.onerror = () => finish(new Error('图片解码失败，请重新选择'));
    image.src = path;
  });
}
async function saveAlbum(page, path, aiGenerated = false) {
  const epoch = page._patternAlbumEpoch;
  let nativeStarted = false;
  const valid = () => current(page) && (nativeStarted || (page._patternVisible !== false && epoch === page._patternEpoch));
  try {
    if (!valid()) return;
    await require('./save-image').saveImage(path, valid, () => { nativeStarted = true; }, aiGenerated);
    if (valid()) wx.showToast({ title: '已保存到相册', icon: 'success' });
  } catch (_) {
    if (valid()) wx.showToast({ title: '保存失败，请检查相册权限后重试', icon: 'none' });
  } finally { if (current(page)) page.setData({ saving: false, savingToAlbum: false }); }
}
function privateReset(data) {
  const reset = {};
  for (const key of Object.keys(data || {})) {
    if (/url|image|mappedPixelData|gridData|rgbData|colorPalette|colorStats|colorList|boxId|historyId|draftId|taskId|name|resultToken/i.test(key)) {
      reset[key] = Array.isArray(data[key]) ? [] : typeof data[key] === 'string' ? '' : typeof data[key] === 'boolean' ? false : null;
    }
  }
  return { ...reset, loading: false, generatingTimeout: false, showGeneratingOverlay: false, resultInitialLoading: false };
}
function withOwner(definition, options = {}) {
  const page = { ...definition };
  function claimGuest(instance) {
    // Only an explicitly allowed, unsaved local creation can be attached to its
    // first login. A prior account, server draft or history never changes owner.
    if (instance._patternDestroyed || instance._patternOwner !== '' || !owner()
        || typeof options.allowGuestClaim !== 'function' || !options.allowGuestClaim(instance)) return;
    invalidate(instance);
    instance._patternOwner = owner();
    instance._patternIdentityEpoch = identity.epoch();
    instance._ownedRequest = request.forOwner(instance._patternOwner, () => current(instance));
    if (typeof options.onGuestClaim === 'function') options.onGuestClaim(instance);
  }
  page.onLoad = function (...args) {
    this._patternOwner = owner(); this._patternDestroyed = false; this._patternVisible = true;
    this._patternIdentityEpoch = identity.epoch();
    this._patternEpoch = 0; this._patternNativeTasks = [];
    const set = this.setData.bind(this); this._patternSetData = set;
    this.setData = (values, done) => { if (current(this)) set(values, done); };
    this._ownedRequest = request.forOwner(this._patternOwner, () => current(this));
    return definition.onLoad && definition.onLoad.apply(this, args);
  };
  page.onShow = function (...args) {
    this._patternVisible = true;
    claimGuest(this);
    if (!current(this)) {
      invalidate(this); this._stableDocument = null;
      this._patternSetData({ ...privateReset(this.data), patternAccountInvalid: true });
      wx.showToast({ title: '账号已变化，旧备份保留，请重新打开图纸', icon: 'none' }); return;
    }
    return definition.onShow && definition.onShow.apply(this, args);
  };
  page.onHide = function (...args) {
    this._patternVisible = false; invalidate(this);
    if (current(this) && this.data.showGeneratingOverlay && typeof this._finishGeneratingOverlay === 'function') this._finishGeneratingOverlay();
    if (current(this)) this.setData({ loading: false,
      ...(this._stableBusy && !this._stableDocument ? { stableConversionError: '转换已暂停，请返回参数页重试。没有调用 AI 生成或消耗积分。' } : {}),
      ...(this.data.stableSavePending ? { stableSavePending: false, stableSaveError: '保存已暂停，请返回后重试保存，无需重新转换。' } : {}) });
    return definition.onHide && definition.onHide.apply(this, args);
  };
  page.onUnload = function (...args) {
    invalidate(this); this._stableDocument = null;
    const result = definition.onUnload && definition.onUnload.apply(this, args);
    this._patternDestroyed = true; return result;
  };
  for (const key of Object.keys(definition)) {
    if (!/^(on|handle)/.test(key) || ['onLoad', 'onShow', 'onHide', 'onUnload', 'onBack'].includes(key) || typeof definition[key] !== 'function') continue;
    page[key] = function (...args) { claimGuest(this); if (current(this)) return definition[key].apply(this, args); };
  }
  return page;
}
// Ownership tags remain in memory only; no Session is copied into a stored draft.
function claimHandoff(key) { handoffs.set(key, identity.capture()); }
function consumeHandoff(key) { const valid = handoffs.has(key) && identity.matches(handoffs.get(key)); handoffs.delete(key); return valid; }
function currentHandoff(key) { return handoffs.has(key) && identity.matches(handoffs.get(key)); }

function stageEditHandoff(data) {
  const key = 'draw_edit_' + Date.now() + '_' + (++editSequence);
  try {
    const serialized = JSON.stringify(data);
    wx.setStorageSync(key, drawingStorage.pack(serialized));
    if (drawingStorage.unpack(wx.getStorageSync(key)) === serialized) {
      claimHandoff(key);
      return key;
    }
  } catch (_) { /* Storage can reject a write or fail during readback. */ }
  storage.remove(key);
  return '';
}

function readEditHandoff(key) {
  return JSON.parse(drawingStorage.unpack(wx.getStorageSync(key)));
}

function openStagedEditor(key, source) {
  const fail = () => {
    const notify = currentHandoff(key);
    if (handoffs.delete(key)) storage.remove(key);
    if (notify) wx.showToast({ title: '编辑器未打开，请重试', icon: 'none' });
  };
  try {
    require('./flow-navigation').open('/pages/draw/draw?source=' + source + '&storageKey=' + key, { fail });
  } catch (_) { fail(); }
}

module.exports = { owner, current, invalidate, begin, capture, bounded, imageInfo, loadImage, saveAlbum, withOwner, claimHandoff, consumeHandoff, currentHandoff, stageEditHandoff, readEditHandoff, openStagedEditor, EDIT_STORAGE_TIP };
