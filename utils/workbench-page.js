const withTempBeta = require('../mixins/temp-beta-generate');
const crop = require('./workbench-crop');
const direct = require('./workbench-direct');
const source = require('./flow-source');
const entry = require('./workbench-entry');
const navigation = require('./flow-navigation');
const { hasSession } = require('./profile-guard');
const { isLocalImagePath } = require('./workbench-source');
const AI_CLOSED_NOTICE = 'AI 生成尚未开放，可以直接转图或使用空白画板。';

// The three selectors bind before onLoad. Seed their labels and option lists
// from the same defaults as the controller without sharing mutable state.
function newDirectData() {
  return JSON.parse(JSON.stringify(direct.data));
}

// Keep the existing direct controller in its own data namespace. AI submission
// continues to use the established mixin; mode switches only change local UI.
function attachDirect(host) {
  const controller = { ...direct, data: newDirectData(), _workbenchHost: host };
  controller.setData = (patch, done) => {
    Object.assign(controller.data, patch);
    const update = {};
    Object.keys(patch).forEach(key => { update['direct.' + key] = patch[key]; });
    host.setData(update, done);
  };
  controller.selectComponent = selector => host.selectComponent(selector);
  controller.createSelectorQuery = () => host.createSelectorQuery();
  controller.onChooseImage = () => host.onChooseImage();
  // The shared crop has already been explicitly confirmed. Never crop it again
  // against an unrelated preview viewport or change the user's chosen ratio.
  controller.exportVisibleImage = () => Promise.resolve(host.data.uploadedImage);
  host._direct = controller;
  host.setData({ direct: controller.data });
  controller.onLoad({});
}

const base = withTempBeta({
  ...crop,
  data: { workbenchMode: 'direct', workbenchNotice: '', direct: newDirectData(),
    adjustX: 0, adjustY: 0, adjustScale: 1, adjustBaseW: 0, adjustBaseH: 0,
    adjustLeft: 0, adjustTop: 0, adjustBoxPx: 300, previewBoxPx: 1024 },
  noop() {},
  syncTabBar() {
    const tab = this.getTabBar && this.getTabBar();
    if (tab && tab.setSelected) tab.setSelected(0);
    if (tab && tab.setHidden) tab.setHidden(!!this.data.showAdjustModal);
  },
  readFlowSource() { return source.read(); },
  isLocalFlowImage: isLocalImagePath,
  rememberFlowSource(value, owner) { return source.remember(value, owner); }
});

module.exports = {
  ...base,
  onLoad(options = {}) {
    base.onLoad.call(this, options);
    attachDirect(this);
  },
  onShow() {
    const incoming = entry.consume();
    const app = getApp();
    if (incoming) {
      if (this.data.toolsOnlyRelease) this.setData({ workbenchMode: incoming.mode });
      else this.switchWorkbenchMode(incoming.mode);
      if (incoming.imageUrl) this._betaIncomingImage = incoming;
    } else if (app && app.globalData && app.globalData.tempBetaRetry) {
      this.setData({ workbenchMode: 'ai' });
    }
    if (this.data.toolsOnlyRelease) {
      const requestedAi = this.data.workbenchMode === 'ai';
      this.setData({ workbenchMode: 'direct', workbenchNotice: requestedAi ? AI_CLOSED_NOTICE : '' });
      if (app && app.globalData) delete app.globalData.tempBetaRetry;
    }
    base.onShow.call(this);
    if (this._direct && this._direct._patternOwner !== this._betaOwner
        && !(this._workbenchClaimGuest && this._direct._patternOwner === '')) {
      // A new account gets fresh private local state and fresh request ownership.
      this._direct.onUnload(); attachDirect(this);
    }
    if (this._direct) this._direct.onShow();
  },
  onHide() {
    base.onHide.call(this);
    if (this._direct) this._direct.onHide();
  },
  onUnload() {
    base.onUnload.call(this);
    if (this._direct) this._direct.onUnload();
  },
  switchWorkbenchMode(mode) {
    if (mode === 'ai' && this.data.toolsOnlyRelease) {
      this.setData({ workbenchMode: 'direct', workbenchNotice: AI_CLOSED_NOTICE });
      return;
    }
    if (!['direct', 'ai'].includes(mode)) return;
    if (mode === this.data.workbenchMode) {
      if (mode === 'direct' && this.data.workbenchNotice === AI_CLOSED_NOTICE) {
        this.setData({ workbenchNotice: '' });
      }
      return;
    }
    // An unsubmitted quote is an old button intent. Retire it so a late upload,
    // quote or capacity response cannot submit while the user is in direct mode.
    // Server-accepted/ambiguous tasks keep their exact original identity.
    if (!(this._betaPending && this._betaPending.submissionAttempted)) {
      this._primaryAction = null;
      this.resetCreditRequest(false);
      this.setData({ showGenerationConfirm: false, capacityChecking: false });
    }
    this.setData({ workbenchMode: mode, workbenchNotice: '' });
  },
  onDirectConvert() { this.switchWorkbenchMode('direct'); },
  onAiConvert() { this.switchWorkbenchMode('ai'); },
  onOpenBoard() { navigation.open('/pages/draw/draw'); },
  onOpenPatterns() { navigation.open('/pages/my-patterns/my-patterns'); },
  onDirectSetting(e) {
    const allowed = ['onSizeDropdownChange', 'onBrandDropdownChange', 'onColorCountDropdownChange',
      'onCustomSizeInput', 'onCustomSizeBlur', 'onEditCustom', 'onMirrorToggle', 'onSamplingToggle', 'onRetryBrands'];
    const method = e.currentTarget.dataset.method;
    if (this._direct && !this._direct.data.loading && allowed.includes(method)) return this._direct[method](e);
  },
  onPrimaryDirect() {
    if (this.data.workbenchMode !== 'direct' || this.data.cropProcessing || this.data.showAdjustModal
        || !this._direct || this._direct.data.loading) return;
    if (!this.data.uploadedImage) return this.onChooseImage();
    if (!hasSession()) return this.onBetaLogin();
    if (!this.data.hasCropSource || !isLocalImagePath(this.data.uploadedImage)) {
      return this.loadFlowImage({ imageUrl: this.data.uploadedImage, cropped: false, owner: this._betaOwner });
    }
    this._direct.setData({ imageUrl: this.data.uploadedImage });
    return this._direct.onGenerate();
  },
  onDirectCustomBlur(e) { if (this._direct) this._direct.onCustomSizeBlur(e); },
  onDirectCustomFocus() { if (this._direct && !this._direct.data.loading) this._direct.onEditCustom(); },
  onBetaLoginSuccess() {
    this._workbenchClaimGuest = this._betaOwner === '' && !!this._betaLoginDraft;
    try { base.onBetaLoginSuccess.call(this); } finally { this._workbenchClaimGuest = false; }
    this.setData({ workbenchNotice: '已登录，图片和裁剪已保留。确认参数后继续制作。' });
  }
};
