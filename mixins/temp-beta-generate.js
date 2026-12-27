const request = require('../utils/request');
const { TOOLS_ONLY_RELEASE } = require('../utils/config');
const storage = require('../utils/storage');
const { ensureProfileComplete, hasSession } = require('../utils/profile-guard');
const beta = require('../utils/ai-beta');
const credits = require('../utils/style-credits');
const identity = require('../utils/account-identity');
const paidSubmission = require('../utils/ai-pass-submission');
const { normalizeCropSource } = require('../utils/beta-crop-source');

function session() { return storage.get(storage.KEYS.SESSION_ID, ''); }
function imageInfo(src) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('读取图片超时，请重试')), 15000);
    wx.getImageInfo({ src, success: value => { clearTimeout(timer); resolve(value); }, fail: () => { clearTimeout(timer); reject(new Error('图片读取失败，请重新选择')); } });
  });
}
function imageBytes(filePath) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('读取图片大小超时，请重试')), 15000);
    try {
      wx.getFileSystemManager().stat({ path: filePath,
        success: value => { clearTimeout(timer); resolve(value.stats && value.stats.size); },
        fail: () => { clearTimeout(timer); reject(new Error('图片读取失败，请重新选择')); }
      });
    } catch (_) { clearTimeout(timer); reject(new Error('图片读取失败，请重新选择')); }
  });
}

module.exports = function withTempBeta(page) {
  const data = Object.assign({}, page.data, {
    tempAiBeta: true, toolsOnlyRelease: TOOLS_ONLY_RELEASE === true, mode: 'auto', availability: null,
    privacyConsent: false, crossBorderConsent: false, betaHistory: [],
    historyLoading: false, historyHasMore: false, historyPage: 1, betaError: '', historyError: '',
    isGenerating: false, magicCount: 0, uploadedImage: '',
    styleCatalog: null, catalogLoaded: false, catalogLoading: false, styleKey: '', selectedStyle: null,
    creditWallet: null, walletError: '', styleError: '', quote: null,
    creditError: '', creditRequiredCredits: null, creditRefreshLoading: false,
    capacityChecking: false, capacityError: '', capacityFull: false,
    showGenerationConfirm: false, quotePreparing: false, quoteError: '', quoteNotice: '', submissionUncertain: false,
    submittedTaskReady: false, navigatingTask: false, paidSubmissionRecovery: false, paidSubmissionChecking: false,
    sessionReady: false, availabilityError: '', consentPrompting: false, showProcessingDetails: false,
    processingProvider: '', processingRecipient: '', processingRegion: '', overseasRequired: false,
    showAdjustModal: false, cropProcessing: false, cropReady: false, hasCropSource: false
  });
  return Object.assign({}, page, {
    data,
    onLoad(options = {}) {
      this._betaAlive = true;
      this._betaDestroyed = false;
      this._overseasConsents = new Set();
      const shared = this.readFlowSource && this.readFlowSource();
      let routedImage = options.imageUrl;
      // 制作 encodes this query value once; in-memory shared paths are already raw.
      try { if (routedImage) routedImage = decodeURIComponent(routedImage); } catch (_) { /* Invalid paths use the existing read-error recovery. */ }
      this._betaIncomingImage = routedImage ? { imageUrl: routedImage, cropped: options.cropped === '1', owner: session() }
        : (shared ? Object.assign({}, shared, { owner: session() }) : null);
      const info = wx.getWindowInfo ? wx.getWindowInfo() : {};
      const top = Number(info.statusBarHeight) || 24;
      const box = Math.max(160, Math.min(340, (Number(info.windowWidth) || 375) - 44, (Number(info.windowHeight) || 667) - top - 248));
      this.setData({ betaTopInset: top + 48, statusBarHeight: top, adjustBoxPx: box, previewBoxPx: 1024 });
    },
    onShow() {
      this._betaAlive = true;
      this.syncTabBar();
      const owner = session();
      this.setData({ sessionReady: !!owner });
      if (owner !== this._betaOwner) {
        this.clearSubmittedTask();
        this._overseasConsents = new Set();
        this._primaryAction = null;
        this.setData({ consentPrompting: false, showProcessingDetails: false, capacityChecking: false, capacityError: '', capacityFull: false });
        this.clearBetaCrop();
        this._betaOriginalImage = null;
        this._betaOwner = owner;
        this._betaChoosingImage = null;
        this._paidSubmissionCheck = null;
        this.setData({ paidSubmissionRecovery: false, paidSubmissionChecking: false });
        this.resetCreditRequest(true);
        this._betaReuseTaskId = null;
        this._betaRequestedStyleKey = null;
        this.setData({ isGenerating: false, uploadedImage: '', hasCropSource: false, betaHistory: [], availability: null, privacyConsent: false, crossBorderConsent: false, betaError: '', historyError: '', styleCatalog: null, catalogLoaded: false, selectedStyle: null, styleKey: '', quote: null, creditWallet: null, creditRefreshLoading: false, walletError: '', styleError: '', availabilityError: '', showGenerationConfirm: false, mode: 'auto' });
      }
      if (!this.data.toolsOnlyRelease) {
        if (this.data.quote) this.scheduleQuoteExpiry();
        this.loadBetaAvailability();
        this.loadStyleCatalog();
        this.loadCreditWallet();
        this.restorePaidSubmission();
      }
      this.loadBetaHistory(true);
      const app = getApp();
      if (this._betaIncomingImage) {
        const incoming = this._betaIncomingImage;
        this._betaIncomingImage = null;
        if (incoming.owner === owner) this.loadFlowImage(incoming);
      }
      const retry = app && app.globalData && app.globalData.tempBetaRetry;
      if (retry) {
        delete app.globalData.tempBetaRetry;
        if (!this.data.toolsOnlyRelease && retry.owner === owner) this.loadRetrySource(retry.taskId);
      }
    },
    onHide() {
      this._betaAlive = false;
      this._primaryAction = null;
      this.setData({ consentPrompting: false, showGenerationConfirm: false, capacityChecking: false });
      this.clearQuoteExpiry();
      if (this.data.quotePreparing) this.resetCreditRequest(false);
      if (!this._betaChoosingImage) this.clearBetaCrop();
    },
    onUnload() { this._betaAlive = false; this._betaDestroyed = true; this.clearSubmittedTask(); this._overseasConsents = new Set(); this._primaryAction = null; this.resetCreditRequest(true); this.clearBetaCrop(); this._betaOriginalImage = null; },
    clearSubmittedTask() {
      this._betaAcceptedTask = null;
      this._betaTaskOpening = null;
      this.setData({ submittedTaskReady: false, navigatingTask: false });
    },
    acceptSubmittedTask(taskId, owner, receipt, open = true) {
      // Keep the server-accepted identity until the progress page really opens.
      // A navigation failure must not turn the next tap into a new paid task.
      this._betaAcceptedTask = { taskId, owner, receipt };
      this.resetCreditRequest(false);
      this.setData({ submittedTaskReady: true, showGenerationConfirm: false, paidSubmissionRecovery: false, betaError: '' });
      // A task accepted after a local mode switch must not steal the direct
      // workbench. Its identity remains available when AI mode is reopened.
      if (open && this.data.workbenchMode !== 'direct') this.openSubmittedTask();
    },
    openSubmittedTask() {
      const task = this._betaAcceptedTask;
      if (!task || this._betaTaskOpening || !this._betaAlive || this._betaDestroyed
          || task.owner !== session() || task.owner !== this._betaOwner) return;
      const attempt = {};
      this._betaTaskOpening = attempt;
      this.setData({ navigatingTask: true, betaError: '' });
      const finish = opened => {
        if (this._betaDestroyed || task !== this._betaAcceptedTask || attempt !== this._betaTaskOpening
            || task.owner !== session() || task.owner !== this._betaOwner) return;
        this._betaTaskOpening = null;
        if (opened) {
          paidSubmission.remove(task.receipt);
          this._betaAcceptedTask = null;
        }
        this.setData({ navigatingTask: false, submittedTaskReady: !opened,
          betaError: opened ? '' : '任务已提交，打开进度失败。请点击“查看生成进度”，不会重新生成或重复扣费。' });
      };
      try {
        wx.navigateTo({ url: '/pages/generating/generating?taskId=' + encodeURIComponent(task.taskId),
          success: () => finish(true), fail: () => finish(false) });
      } catch (_) { finish(false); }
    },
    async restorePaidSubmission() {
      if (this.data.toolsOnlyRelease || !this._betaAlive || !hasSession() || this._paidSubmissionCheck) return;
      const snapshot = identity.capture();
      const owner = session();
      const check = this._paidSubmissionCheck = {};
      const valid = () => this._paidSubmissionCheck === check && this._betaAlive
        && this._betaOwner === owner && identity.matches(snapshot);
      try {
        if (!identity.current() && this.data.availability?.billingMode === credits.PAID_PASS) {
          await request.get('/user/profile');
        }
        if (!valid()) return;
        const receipt = paidSubmission.current();
        if (!receipt || this._betaPending?.receipt?.quoteId === receipt.quoteId
            || this._betaAcceptedTask?.receipt?.quoteId === receipt.quoteId) return;
        this.setData({ paidSubmissionRecovery: true, paidSubmissionChecking: true, betaError: '' });
        const outcome = await request.get('/credits/ai-pass/submission', { quoteId: receipt.quoteId });
        if (!valid() || paidSubmission.current()?.quoteId !== receipt.quoteId) return;
        if (outcome?.state === 'ACCEPTED' && /^beta_[a-f0-9]{32}$/.test(outcome.taskId || '')) {
          this.acceptSubmittedTask(outcome.taskId, owner, receipt, false);
        } else if (outcome?.state === 'NOT_ACCEPTED') {
          paidSubmission.remove(receipt);
          this.resetCreditRequest(true);
          this.setData({ paidSubmissionRecovery: false, betaError: '上次生成未提交，未预占次数。请重新确认生成。' });
        } else {
          this.setData({ betaError: '上次生成还未确认，请稍后核对或到我的图纸查看。', paidSubmissionRecovery: true });
        }
      } catch (_) {
        if (valid() && this.data.paidSubmissionRecovery) {
          this.setData({ betaError: '暂时无法核对上次生成，请稍后重试。' });
        }
      } finally {
        if (this._paidSubmissionCheck === check) {
          this._paidSubmissionCheck = null;
          if (!this._betaDestroyed) this.setData({ paidSubmissionChecking: false });
        }
      }
    },
    async loadFlowImage(incoming) {
      const epoch = this._betaCropEpoch = (this._betaCropEpoch || 0) + 1;
      try {
        const info = await imageInfo(incoming.imageUrl);
        if (!this.cropSelectionCurrent(epoch, incoming.owner)) return;
        const sourcePath = info.path || incoming.imageUrl;
        const bytes = await imageBytes(sourcePath);
        if (!this.cropSelectionCurrent(epoch, incoming.owner)) return;
        beta.validateImage(info, bytes);
        // The explicit cropped flag is only used for local files already confirmed in 制作.
        const shared = this.readFlowSource && this.readFlowSource();
        const localImage = this.isLocalFlowImage ? this.isLocalFlowImage(incoming.imageUrl) : !/^https?:\/\//i.test(incoming.imageUrl);
        if (incoming.cropped && (shared && shared.imageUrl === incoming.imageUrl && shared.cropped || localImage)) {
          this.resetCreditRequest(true);
          this._betaOriginalImage = incoming.original || shared && shared.imageUrl === incoming.imageUrl && shared.original
            || { path: incoming.imageUrl, info };
          this.setData({ uploadedImage: incoming.imageUrl, hasCropSource: true });
        } else await this.openBetaCrop(sourcePath, info, epoch, incoming.owner);
      } catch (err) { if (this.cropSelectionCurrent(epoch, incoming.owner)) this.setData({ betaError: beta.friendlyError(err) }); }
    },
    onDirectConvert() {
      if (typeof this.switchWorkbenchMode === 'function') return this.switchWorkbenchMode('direct');
      if (this._betaOwner !== session() || this.data.isGenerating || this.data.cropProcessing || this._betaImageWork || !this.canChangeCreditRequest()) return;
      if (this.rememberFlowSource && this.data.uploadedImage && !this._betaReuseTaskId)
        this.rememberFlowSource({ imageUrl: this.data.uploadedImage, cropped: true }, this._betaOwner);
      wx.switchTab({ url: '/pages/convert/convert' });
    },
    onBetaPatterns() { wx.switchTab({ url: '/pages/my-patterns/my-patterns' }); },
    setCropTabHidden(hidden) {
      const tab = this.getTabBar && this.getTabBar();
      if (tab && tab.setHidden) tab.setHidden(hidden);
    },
    clearBetaCrop() {
      if (this._adjustGesture) this._adjustGesture.cancel();
      this._betaCropEpoch = (this._betaCropEpoch || 0) + 1;
      this._betaCropCandidate = null;
      this._adjustDragging = false; this._adjustPinching = false;
      this.setData({ showAdjustModal: false, tempImage: '', cropReady: false, cropProcessing: false });
      this.setCropTabHidden(false);
    },
    cropSelectionCurrent(epoch, owner) { return !this._betaDestroyed && epoch === this._betaCropEpoch && owner === session(); },
    async openBetaCrop(path, info, epoch, owner) {
      if (!this.cropSelectionCurrent(epoch, owner) || this._betaImageWork) return;
      this._betaImageWork = epoch;
      this.setData({ cropProcessing: true, betaError: '' });
      try {
        const source = await normalizeCropSource(this, path, info);
        if (!this.cropSelectionCurrent(epoch, owner)) return;
        this._betaCropCandidate = source;
        this.initAdjustMetrics(source.path, { info: source.info, box: this.data.adjustBoxPx });
        this.setData({ tempImage: source.path, showAdjustModal: true, cropReady: true });
        this.setCropTabHidden(true);
      } catch (err) {
        if (this.cropSelectionCurrent(epoch, owner)) this.setData({ betaError: beta.friendlyError(err) });
      } finally {
        if (this._betaImageWork === epoch) this._betaImageWork = null;
        if (this.cropSelectionCurrent(epoch, owner)) this.setData({ cropProcessing: false });
      }
    },
    onCancelAdjust() { this.clearBetaCrop(); },
    async onReAdjustImage() {
      if (this.data.isGenerating || this.data.cropProcessing || this._betaImageWork || !this.canChangeCreditRequest() || !this._betaOriginalImage) return;
      const epoch = this._betaCropEpoch = (this._betaCropEpoch || 0) + 1;
      const owner = session(), source = this._betaOriginalImage;
      await this.openBetaCrop(source.path, source.info, epoch, owner);
    },
    async onConfirmAdjust() {
      if (!this.data.showAdjustModal || !this.data.cropReady || this.data.cropProcessing || this._betaImageWork || this.data.isGenerating || !this.canChangeCreditRequest()) return;
      const epoch = this._betaCropEpoch, owner = session(), source = this._betaCropCandidate;
      if (!source) return;
      this._betaImageWork = epoch;
      this.setData({ cropProcessing: true, betaError: '' });
      try {
        const croppedPath = await this.cropImageToSquare();
        const info = await imageInfo(croppedPath);
        if (!this._betaAlive || !this.cropSelectionCurrent(epoch, owner)) return;
        if (info.type !== 'png' || !Number.isInteger(info.width) || !Number.isInteger(info.height)
            || Math.min(info.width, info.height) < 64 || Math.max(info.width, info.height) > 1024
            || (info.orientation && info.orientation !== 'up')) throw new Error('裁剪结果异常，请重新调整');
        this.resetCreditRequest(true);
        this._betaReuseTaskId = null;
        this._betaRequestedStyleKey = null;
        this._betaOriginalImage = source;
        if (this.rememberFlowSource) this.rememberFlowSource({ imageUrl: croppedPath, cropped: true, width: info.width, height: info.height, original: source }, owner);
        this.setData({ uploadedImage: croppedPath, hasCropSource: true, showGenerationConfirm: false });
        this.clearBetaCrop();
      } catch (err) {
        if (this._betaAlive && this.cropSelectionCurrent(epoch, owner)) this.setData({ betaError: beta.friendlyError(err) });
      } finally {
        if (this._betaImageWork === epoch) this._betaImageWork = null;
        if (this.cropSelectionCurrent(epoch, owner)) this.setData({ cropProcessing: false });
      }
    },
    onAdjustTouchStart(e) { if (!this.data.cropProcessing && page.onAdjustTouchStart) page.onAdjustTouchStart.call(this, e); },
    onAdjustTouchMove(e) { if (!this.data.cropProcessing && page.onAdjustTouchMove) page.onAdjustTouchMove.call(this, e); },
    onAdjustTouchEnd(e) { if (page.onAdjustTouchEnd) page.onAdjustTouchEnd.call(this, e); },
    async loadBetaAvailability() {
      if (!hasSession()) { this.setData({ availability: null, magicCount: 0 }); return; }
      const owner = session(), epoch = this._availabilityEpoch = (this._availabilityEpoch || 0) + 1;
      try {
        const next = beta.normalizeAvailability(await request.get('/ai/temp-beta/availability'));
        if (!this._betaAlive || owner !== session() || epoch !== this._availabilityEpoch) return;
        const previous = this.data.availability;
        const changed = !previous || previous.providerRegion !== next.providerRegion || previous.providerDisplayName !== next.providerDisplayName || previous.consentVersion !== next.consentVersion;
        if (changed && !(this._betaPending && this._betaPending.submissionAttempted)) this.resetCreditRequest(true);
        this.setData({ availability: next, magicCount: next.remainingToday, availabilityError: '' });
        if (!this.data.paidSubmissionRecovery) this.restorePaidSubmission();
        this.updateProcessingInfo();
        this.maybePrepareCreditQuote();
      } catch (err) {
        if (this._betaAlive && owner === session() && epoch === this._availabilityEpoch) this.setData({ availability: null, availabilityError: beta.friendlyError(err) });
      }
    },
    updateProcessingInfo() {
      const source = this.data.styleCatalog && this.data.styleCatalog.enabled ? this.data.selectedStyle : this.data.availability;
      const provider = source && source.providerDisplayName || '';
      // The submission notice and the expanded policy use the same selected recipient.
      const recipient = /seedream|火山/i.test(provider) ? '火山引擎' : /retro/i.test(provider) ? 'Retro Diffusion' : provider;
      this.setData({ processingProvider: provider, processingRecipient: recipient, processingRegion: source && source.providerRegion || '', overseasRequired: !!(source && source.providerRegion === 'OVERSEAS') });
    },
    async loadStyleCatalog() {
      if (!hasSession()) { this.setData({ styleCatalog: null, catalogLoaded: false }); return; }
      const owner = session(), epoch = (this._catalogEpoch || 0) + 1;
      this._catalogEpoch = epoch;
      this.setData({ catalogLoading: true, styleError: '' });
      try {
        const catalog = credits.normalizeCatalog(await request.get('/ai/temp-beta/styles'));
        if (!this._betaAlive || owner !== session() || epoch !== this._catalogEpoch) return;
        const wantedStyle = this._betaRequestedStyleKey || this.data.styleKey;
        const selected = catalog.styles.find(item => item.styleKey === wantedStyle) || catalog.styles.find(item => item.enabled) || null;
        this._betaRequestedStyleKey = null;
        const previous = this.data.selectedStyle;
        const changed = (!previous && !!selected) || !!previous && (!selected || previous.styleKey !== selected.styleKey || previous.credits !== selected.credits || previous.policyVersion !== selected.policyVersion || previous.providerRegion !== selected.providerRegion || previous.providerDisplayName !== selected.providerDisplayName)
          || !!this.data.styleCatalog && this.data.styleCatalog.enabled !== catalog.enabled;
        // A request with an unknown outcome retains its original selection and frozen payload.
        if (this._betaPending && this._betaPending.submissionAttempted) return;
        this.setData({ styleCatalog: catalog, catalogLoaded: true, selectedStyle: selected, styleKey: selected && selected.styleKey || '' });
        if (changed && !(this._betaPending && this._betaPending.submissionAttempted)) this.resetCreditRequest(true);
        this.updateProcessingInfo();
        this.maybePrepareCreditQuote();
      } catch (err) {
        if (this._betaAlive && owner === session() && epoch === this._catalogEpoch) this.setData({ catalogLoaded: false, styleError: beta.friendlyError(err) });
      } finally {
        if (this._betaAlive && owner === session() && epoch === this._catalogEpoch) this.setData({ catalogLoading: false });
      }
    },
    async loadCreditWallet() {
      if (!hasSession()) { this.setData({ creditWallet: null }); return; }
      const owner = session(), epoch = (this._walletEpoch || 0) + 1;
      this._walletEpoch = epoch;
      try {
        const wallet = credits.normalizeWallet(await request.get('/credits/wallet'));
        if (this._betaAlive && owner === session() && epoch === this._walletEpoch) {
          const update = { creditWallet: wallet, walletError: '' };
          const need = credits.integer(this.data.creditRequiredCredits);
          const mode = this.data.availability?.billingMode;
          if (this.data.creditError && mode && wallet.billingMode === mode && need !== null) {
            const stillShort = wallet.availableCredits < need;
            update.creditError = stillShort ? this.creditShortageMessage(need, wallet) : '';
            update.creditRequiredCredits = stillShort ? need : null;
          }
          this.setData(update);
          return wallet;
        }
      } catch (err) {
        if (this._betaAlive && owner === session() && epoch === this._walletEpoch) this.setData({ creditWallet: null, walletError: beta.friendlyError(err) });
      }
      return null;
    },
    creditShortageMessage(required, wallet = this.data.creditWallet) {
      const paid = !!this.data.availability && this.data.availability.billingMode === credits.PAID_PASS;
      if (paid) return '可用 AI 生成次数不足。如已购买，请刷新余额或查看订单。';
      const available = wallet && wallet.availableCredits;
      const known = credits.integer(available);
      const need = credits.integer(required);
      if (known !== null && need !== null && known < need)
        return '赠送积分不足，本次需要 ' + need + ' 积分，当前可用 ' + known + ' 积分。支付暂未开放。';
      return '本次需要 ' + (need === null ? '服务端报价对应的' : need) + ' 赠送积分，请刷新积分确认可用余额。支付暂未开放。';
    },
    paidBalanceUnknown() {
      const { availability, creditWallet, walletError } = this.data;
      return availability?.billingMode === credits.PAID_PASS && (!!walletError || creditWallet?.billingMode !== credits.PAID_PASS
        || credits.integer(creditWallet?.availableCredits) === null);
    },
    checkCreditBalance(required) {
      // A stale wallet can belong to a different billing mode after a configuration change.
      if (this._betaPending && this._betaPending.submissionAttempted) return true;
      if (this.data.creditError) return false;
      const wallet = this.data.creditWallet;
      const paid = !!this.data.availability && this.data.availability.billingMode === credits.PAID_PASS;
      const available = credits.integer(wallet && paid === (wallet.billingMode === credits.PAID_PASS) ? wallet.availableCredits : null);
      const need = credits.integer(required);
      if (available === null || need === null || available >= need) return true;
      this.clearQuoteExpiry();
      this.setData({ creditRequiredCredits: need, creditError: this.creditShortageMessage(need) });
      return false;
    },
    async onRefreshCredits() {
      if (this.data.creditRefreshLoading || this.data.isGenerating || this.data.quotePreparing || this.data.submissionUncertain) return;
      const owner = session();
      if (!this._betaAlive || owner !== this._betaOwner) return;
      this.setData({ creditRefreshLoading: true });
      try {
        const wallet = await this.loadCreditWallet();
        if (!this._betaAlive || owner !== session() || owner !== this._betaOwner || !wallet || this.data.creditError) return;
        this.setData({ betaError: '' });
        return this.maybePrepareCreditQuote();
      } finally {
        if (owner === session()) this.setData({ creditRefreshLoading: false });
      }
    },
    resetCreditRequest(resetConsent) {
      // Source/style/terms changes cancel a pending button intent immediately;
      // a routine quote refresh keeps the same intent and its duplicate-click lock.
      if (resetConsent) this._primaryAction = null;
      this.clearQuoteExpiry();
      this._quoteEpoch = (this._quoteEpoch || 0) + 1;
      this._betaPending = null;
      this.setData(Object.assign({ quote: null, quotePreparing: false, quoteError: '', quoteNotice: '', submissionUncertain: false, creditError: '', creditRequiredCredits: null }, resetConsent ? { privacyConsent: false, crossBorderConsent: false, consentPrompting: false, capacityChecking: false, capacityError: '', capacityFull: false } : {}));
    },
    clearQuoteExpiry() { if (this._quoteExpiryTimer) clearTimeout(this._quoteExpiryTimer); this._quoteExpiryTimer = null; },
    creditSignature() {
      const { uploadedImage, mode, selectedStyle: style, availability } = this.data;
      return style && availability ? [uploadedImage, mode, style.styleKey, style.policyVersion, style.providerRegion,
        style.providerDisplayName, style.credits, availability.billingMode, availability.consentVersion].join('|') : '';
    },
    quoteRequestCurrent(pending, owner, epoch) {
      return this._betaAlive && owner === session() && this._betaOwner === owner && epoch === this._quoteEpoch && pending === this._betaPending
        && pending.signature === this.creditSignature() && this.data.privacyConsent
        && (!this.data.overseasRequired || this.data.crossBorderConsent);
    },
    requireQuoteConfirmation(reason = 'QUOTE_EXPIRED', rejected) {
      // A local expiry cannot determine the outcome of an attempted submission.
      // Only a definite rejection of this same request may retire its receipt.
      if (rejected ? rejected !== this._betaPending : this._betaPending?.submissionAttempted) return;
      if (rejected) paidSubmission.remove(rejected.receipt);
      const { capacityError, capacityFull } = this.data;
      this.resetCreditRequest(true);
      const cause = reason === 'QUOTE_EXPIRED' ? '用量确认已过期' : '用量或处理条件已变化';
      this.setData({ capacityError, capacityFull, showGenerationConfirm: false,
        quoteError: cause + '，图片已保留。请点击“重新确认用量”，确认后再生成。' });
    },
    scheduleQuoteExpiry() {
      this.clearQuoteExpiry();
      const pending = this._betaPending, quote = this.data.quote, owner = this._betaOwner;
      if (!quote || !pending || pending.submissionAttempted) return;
      if (credits.quoteExpired(quote)) return this.requireQuoteConfirmation();
      this._quoteExpiryTimer = setTimeout(() => {
        if (!this._betaAlive || owner !== session() || owner !== this._betaOwner || this._betaPending !== pending || pending.submissionAttempted) return;
        this.scheduleQuoteExpiry();
      }, Math.min(2147483647, Math.max(1, quote.expiresAtMs - Date.now() + 1)));
      if (this._quoteExpiryTimer && this._quoteExpiryTimer.unref) this._quoteExpiryTimer.unref();
    },
    maybePrepareCreditQuote() {
      if (this.data.toolsOnlyRelease) { return; }
      const d = this.data;
      if (d.workbenchMode === 'direct' || this.paidBalanceUnknown()) return;
      if (this._betaAcceptedTask || this._paidSubmissionCheck || d.paidSubmissionRecovery) return;
      if (!this._betaAlive || this._betaOwner !== session() || !d.showGenerationConfirm || !hasSession() || !d.catalogLoaded || !d.styleCatalog || !d.styleCatalog.enabled
          || !d.availability || !d.availability.available || d.availability.settlementLimitReached || !d.uploadedImage || !d.selectedStyle || !d.selectedStyle.enabled
          || !d.privacyConsent || d.overseasRequired && !d.crossBorderConsent || d.quoteError || d.creditError || d.isGenerating
          || d.capacityChecking || d.showAdjustModal || d.cropProcessing || this._betaImageWork || this._betaChoosingImage
          || this._betaPending && this._betaPending.submissionAttempted) return;
      if (!this.checkCreditBalance(d.quote ? d.quote.credits : d.selectedStyle.credits)) return;
      if (d.quote) return this.scheduleQuoteExpiry();
      return this.onGetCreditQuote();
    },
    async onPrimaryGenerate() {
      // Capture the action advertised on the button before setData clears the
      // error. Checking space or usage never authorizes a new generation.
      const spaceOnly = !!this.data.capacityError;
      const quoteOnly = !!this.data.quoteError;
      if (this.data.toolsOnlyRelease) { this.setData({ betaError: 'AI 生成尚未开放，请使用直接转图或空白画板。' }); return; }
      if (this.data.workbenchMode === 'direct') return;
      if (this._betaOwner !== session()) { this.onShow(); return; }
      if (this._betaAcceptedTask) return this.openSubmittedTask();
      if (this.data.paidSubmissionRecovery || (paidSubmission.current() && !this._betaPending?.receipt)) {
        return this.restorePaidSubmission();
      }
      if (this._paidSubmissionCheck || this._primaryAction || this.data.isGenerating || this.data.quotePreparing || this.data.creditRefreshLoading || this.data.cropProcessing || this.data.showAdjustModal || this._betaImageWork || this._betaChoosingImage) return;
      if (!this.data.uploadedImage) return this.onChooseImage();
      if (!hasSession()) return this.onBetaLogin();
      // A retry with an uncertain outcome always retains its original consent,
      // quote and idempotency key. It is never a new authorization or upload.
      if (this._betaPending && this._betaPending.submissionAttempted) return quoteOnly || spaceOnly ? undefined : this.onGenerate();
      if (this.data.availability?.settlementLimitReached) {
        this.setData({ betaError: '任务扣次正在核对，请稍后刷新。原任务可在“我的图纸”查看。' });
        return this.loadBetaAvailability();
      }
      if (this.data.creditError || this.paidBalanceUnknown()) return this.onRefreshCredits();
      const d = this.data, owner = session(), signature = this.creditSignature();
      if (!d.catalogLoaded || !d.availability || !d.availability.available
          || d.styleCatalog && d.styleCatalog.enabled && (!d.selectedStyle || !d.selectedStyle.enabled)) {
        this.setData({ betaError: '当前风格暂不可用，请刷新后重试' }); return;
      }
      if (d.availability.requiresQuote && !(d.styleCatalog && d.styleCatalog.enabled)) {
        this.setData({ betaError: beta.friendlyError('STYLE_CREDIT_QUOTE_REQUIRED') }); return;
      }
      const advertisedCredits = d.quote ? d.quote.credits : d.selectedStyle && d.selectedStyle.credits;
      if (d.styleCatalog && d.styleCatalog.enabled && !this.checkCreditBalance(advertisedCredits)) return;
      const action = { owner, signature };
      this._primaryAction = action;
      try {
        // Starting a new pattern must not spend credits before discovering an
        // already-full box. The save endpoint still handles concurrent fills.
        // Ambiguous submissions above bypass this check and keep their identity.
        this.setData({ capacityChecking: true, capacityError: '', capacityFull: false, showGenerationConfirm: false, quoteNotice: '' });
        const current = () => this._primaryAction === action && this._betaAlive && !this._betaDestroyed
          && owner === session() && owner === this._betaOwner && signature === this.creditSignature();
        try {
          const capacity = await request.get('/privilege/check/pattern-box');
          if (!current()) return;
          if (!capacity || typeof capacity.canAdd !== 'boolean' || !Number.isInteger(capacity.current)
              || capacity.current < 0 || !Number.isInteger(capacity.limit) || capacity.limit < 0) throw new Error('CAPACITY_UNAVAILABLE');
          if (!capacity.canAdd || capacity.current >= capacity.limit) {
            this.setData({ capacityFull: true, capacityError: '我的图纸已存满（' + capacity.current + '/' + capacity.limit + '），请先整理后再生成。' });
            return;
          }
          if (spaceOnly) {
            this.setData({ quoteNotice: quoteOnly ? '图纸空间可用，请重新确认用量。' : '图纸空间可用，尚未提交。点击“立即生成”后才会开始。' });
            return;
          }
        } catch (_) {
          if (current()) this.setData({ capacityError: '暂时无法确认图纸空间。请重新检查，本次未提交生成，也未扣费。' });
          return;
        } finally {
          if (this._primaryAction === action) this.setData({ capacityChecking: false });
        }
        // The short notice beside the button explains upload, processing and
        // saving. This explicit button action replaces the general checkbox.
        if (this.paidBalanceUnknown()) return;
        this.setData({ showGenerationConfirm: true, privacyConsent: true, betaError: '', quoteError: '' });
        if (d.overseasRequired) {
          this.setData({ betaError: '当前仅支持国内图片处理，本次未提交、未扣积分。' }); return;
        }
        if (!this.primaryActionCurrent(action)) return;
        if (d.styleCatalog && d.styleCatalog.enabled) {
          await this.maybePrepareCreditQuote();
          if (!this.primaryActionCurrent(action) || !this.data.quote || this.data.creditError || this.data.quoteError) return;
          const quote = this.data.quote;
          // A changed price never becomes a larger automatic charge. The new
          // amount is displayed and requires another deliberate button press.
          if (quoteOnly) {
            this.setData({ quoteNotice: '已确认本次用量为 ' + quote.credits + ' ' + quote.unitName + '，尚未提交。点击“立即生成”后才会开始。' });
            return;
          }
          if (quote.credits !== advertisedCredits) {
            this.setData({ quoteNotice: '本次用量已更新为 ' + quote.credits + ' ' + quote.unitName + '，请再次点击生成确认。' }); return;
          }
          return await this.onGenerate({ quoteId: quote.quoteId, credits: quote.credits, signature, action });
        }
        if (!quoteOnly) return await this.onGenerate();
        this.setData({ quoteNotice: '当前生成配置已变化，尚未提交，请重新确认。' });
      } finally {
        if (this._primaryAction === action) this._primaryAction = null;
      }
    },
    primaryActionCurrent(action) {
      return this._primaryAction === action && this._betaAlive && !this._betaDestroyed
        && action.owner === session() && action.owner === this._betaOwner
        && action.signature === this.creditSignature() && this.data.privacyConsent && !this.paidBalanceUnknown();
    },
    overseasConsentScope() {
      return [this._betaOwner, this.data.processingProvider, this.data.processingRegion,
        this.data.availability && this.data.availability.consentVersion].join('|');
    },
    async ensureOverseasConsent() { return false; },
    onProcessingDetails() { this.setData({ showProcessingDetails: !this.data.showProcessingDetails }); },
    onRevokeProcessingConsent() {
      if (this.data.isGenerating || this.data.submissionUncertain || this._betaPending?.submissionAttempted || this._betaAcceptedTask) return;
      this._overseasConsents = new Set(); this._primaryAction = null;
      this.resetCreditRequest(true);
      this.setData({ consentPrompting: false, showGenerationConfirm: false, betaError: '', quoteNotice: '已撤回图片处理授权，当前图片仍保留在本页。' });
    },
    onRetryQuote() { if (this.data.quoteError) return this.onPrimaryGenerate(); },
    canChangeCreditRequest() {
      if (this._betaAcceptedTask) {
        this.setData({ betaError: '任务已提交，请先查看本次生成进度，或从我的图纸进入。' });
        return false;
      }
      if (this._betaPending && this._betaPending.submissionAttempted) {
        this.setData({ betaError: '本次提交结果尚未确认，请先重试本次生成或查看历史' });
        return false;
      }
      return true;
    },
    onBetaStyle(e) {
      if (this.data.isGenerating || !this.canChangeCreditRequest()) return;
      const selected = this.data.styleCatalog && this.data.styleCatalog.styles.find(item => item.styleKey === e.currentTarget.dataset.style);
      if (!selected || !selected.enabled || selected.providerRegion !== 'CN' || selected.styleKey !== 'cartoon' || selected.styleKey === this.data.styleKey) return;
      this.resetCreditRequest(true);
      this._betaRequestedStyleKey = null;
      this.setData({ selectedStyle: selected, styleKey: selected.styleKey, betaError: '' });
      this.updateProcessingInfo();
    },
    onCreditCenter() { wx.navigateTo({ url: '/pages/vip/vip?tab=credits' }); },
    async onBetaLogin() {
      if (!hasSession() && this._betaOwner === '' && this.data.uploadedImage && !this._betaReuseTaskId)
        this._betaLoginDraft = { imageUrl: this.data.uploadedImage, original: this._betaOriginalImage };
      if (await ensureProfileComplete()) this.onShow();
    },
    onBetaLoginSuccess() {
      // A locally chosen anonymous image may follow the login it initiated. Account A never follows account B.
      const draft = this._betaOwner === '' && this._betaLoginDraft;
      this._betaLoginDraft = null;
      this.onShow();
      if (draft && hasSession()) {
        this._betaOriginalImage = draft.original;
        this.setData({ uploadedImage: draft.imageUrl, hasCropSource: !!draft.original, showGenerationConfirm: true });
        if (this.rememberFlowSource) this.rememberFlowSource({ imageUrl: draft.imageUrl, cropped: true, original: draft.original }, session());
      }
    },
    onChooseImage() {
      if (this.data.isGenerating || this.data.cropProcessing || this._betaImageWork || this._betaChoosingImage || !this.canChangeCreditRequest()) return;
      const owner = session(), epoch = this._betaCropEpoch = (this._betaCropEpoch || 0) + 1;
      const snapshot = identity.capture();
      const picker = this._betaChoosingImage = {};
      const current = () => this._betaChoosingImage === picker && this.cropSelectionCurrent(epoch, owner) && identity.matches(snapshot);
      const finish = () => { if (this._betaChoosingImage === picker) this._betaChoosingImage = null; };
      const fail = err => {
        if (current() && !/cancel/i.test(String(err && err.errMsg || ''))) {
          this.setData({ betaError: '未能读取相册或相机，请检查微信权限后重试。' });
        }
        finish();
      };
      try {
        wx.chooseImage({
          count: 1, sizeType: ['original'], sourceType: ['album', 'camera'],
          success: async res => {
            if (!current()) { finish(); return; }
            try {
              const filePath = res?.tempFilePaths?.[0];
              if (!filePath) throw new Error('没有读到图片，请重新选择');
              const info = await imageInfo(filePath);
              if (!current()) return;
              beta.validateImage(info, res.tempFiles?.[0]?.size);
              await this.openBetaCrop(filePath, info, epoch, owner);
            } catch (err) {
              if (current()) this.setData({ betaError: beta.friendlyError(err) });
            } finally { finish(); }
          },
          fail
        });
      } catch (_) { fail(); }
    },
    onPrivacyConsent(e) {
      if (this.data.isGenerating || this.data.submissionUncertain) return;
      const agreed = e.detail.value.includes('agree');
      if (!agreed) this.resetCreditRequest(false);
      this.setData({ privacyConsent: agreed });
      return this.maybePrepareCreditQuote();
    },
    onCrossBorderConsent() { this.setData({ crossBorderConsent: false }); },
    onBetaPrivacy() { wx.navigateTo({ url: '/pages/privacy-policy/privacy-policy' }); },
    domesticSubmissionAllowed() {
      const selected = this.data.styleCatalog && this.data.styleCatalog.enabled ? this.data.selectedStyle : this.data.availability;
      return !!selected && selected.providerRegion === 'CN'
        && (!this.data.styleCatalog || !this.data.styleCatalog.enabled || selected.styleKey === 'cartoon');
    },
    async onGetCreditQuote() {
      if (this.data.toolsOnlyRelease) { this.setData({ betaError: 'AI 生成尚未开放，请使用直接转图或空白画板。' }); return; }
      if (this.data.workbenchMode === 'direct') return;
      if (this._betaAcceptedTask || this.data.paidSubmissionRecovery || this._paidSubmissionCheck) return;
      if (this.data.isGenerating || this.data.quotePreparing || this.data.showAdjustModal || this.data.cropProcessing || this._betaImageWork || this._betaChoosingImage) return;
      if (this._betaPending && this._betaPending.submissionAttempted) { this.setData({ betaError: '本次提交结果尚未确认，请重试原提交或查看生成历史' }); return; }
      const owner = session();
      let epoch, pending;
      try {
        if (!hasSession() || !this._betaAlive || owner !== this._betaOwner) return;
        if (!this.domesticSubmissionAllowed()) throw new Error('当前仅支持国内图片处理，本次未提交、未扣积分。');
        const { availability, uploadedImage, selectedStyle, mode, privacyConsent, crossBorderConsent, overseasRequired } = this.data;
        if (!this.data.catalogLoaded || !this.data.styleCatalog.enabled || !selectedStyle || !selectedStyle.enabled) throw new Error('请选择当前可用的风格');
        if (!availability || !availability.available) throw new Error('当前账号暂未开放 AI 生成。');
        if (availability.settlementLimitReached && !this._betaPending?.submissionAttempted)
          throw new Error('任务扣次正在核对，请稍后刷新。原任务可在“我的图纸”查看。');
        if (!uploadedImage) throw new Error('请先选择图片');
        if (!privacyConsent || (overseasRequired && !crossBorderConsent)) throw new Error('请先阅读并确认图片处理说明');
        if (!this.checkCreditBalance(selectedStyle.credits)) return;
        // This only prepares a quote. The main button may continue the same
        // explicit action when its captured context and displayed price match.
        const previous = this._betaPending;
        const reuse = previous?.retryQuote && !previous.submissionAttempted && previous.owner === owner
          && previous.signature === this.creditSignature() && previous.upload;
        this.resetCreditRequest(false);
        epoch = this._quoteEpoch;
        pending = { signature: this.creditSignature(), owner, clientRequestId: reuse ? previous.clientRequestId : beta.requestId(), styleKey: selectedStyle.styleKey };
        this._betaPending = pending;
        this.setData({ quotePreparing: true, quoteError: '', betaError: '' });
        pending.upload = reuse || (this._betaReuseTaskId
          ? await request.get('/ai/task/' + encodeURIComponent(this._betaReuseTaskId) + '/reuse-upload', { clientRequestId: pending.clientRequestId })
          : await request.uploadImage(uploadedImage, '/ai/temp-beta/upload', { clientRequestId: pending.clientRequestId }));
        if (!this.quoteRequestCurrent(pending, owner, epoch)) return;
        const { uploadToken } = pending.upload;
        const response = await request.post('/ai/temp-beta/quote', {
          styleKey: selectedStyle.styleKey, mode, imageUrl: pending.upload.imageUrl || pending.upload.url,
          uploadToken, clientRequestId: pending.clientRequestId
        });
        if (!this.quoteRequestCurrent(pending, owner, epoch)) return;
        if (String(response && response.providerRegion || '').toUpperCase() !== 'CN') {
          this.resetCreditRequest(true);
          throw new Error('图片处理服务已变化，本次未提交、未扣积分，请刷新后重试。');
        }
        const quote = credits.normalizeQuote(response, selectedStyle.styleKey, this.data.availability.billingMode || undefined);
        if (quote.providerRegion !== selectedStyle.providerRegion || quote.providerDisplayName !== selectedStyle.providerDisplayName
            || quote.policyVersion !== selectedStyle.policyVersion || quote.unitName !== (selectedStyle.unitName || '积分')) {
          this.resetCreditRequest(true);
          await this.loadStyleCatalog();
          if (this._betaAlive && owner === session()) this.setData({ betaError: '图片处理服务或条款已变化，请重新阅读并同意说明' });
          return;
        }
        if (credits.quoteExpired(quote)) return this.requireQuoteConfirmation();
        pending.quote = quote;
        this.setData({ quote, quoteNotice: quote.credits !== selectedStyle.credits
          ? '本次用量已更新为 ' + quote.credits + ' ' + quote.unitName + '，请确认后继续。' : '' });
        if (this.checkCreditBalance(quote.credits)) this.scheduleQuoteExpiry();
      } catch (err) {
        if (this._betaAlive && owner === session() && (epoch === undefined || epoch === this._quoteEpoch)) {
          const network = /network|request:fail|网络|timeout|超时/i.test(String(err?.message || ''));
          if (pending && pending.upload && network) pending.retryQuote = true;
          const message = network ? '网络异常，用量未确认。本次未提交生成，也未消耗次数或积分。' : beta.friendlyError(err);
          this.setData({ betaError: message, quoteError: message, quote: null });
        }
      } finally { if (this._betaAlive && owner === session() && epoch === this._quoteEpoch) this.setData({ quotePreparing: false }); }
    },
    async onGenerate(expectedQuote) {
      if (this.data.toolsOnlyRelease) { this.setData({ betaError: 'AI 生成尚未开放，请使用直接转图或空白画板。' }); return; }
      if (this._betaOwner !== session()) { this.onShow(); return; }
      if (this._betaAcceptedTask) return this.openSubmittedTask();
      if (this.data.isGenerating || this.data.quotePreparing || this.data.showAdjustModal || this.data.cropProcessing || this._betaImageWork || this._betaChoosingImage) return;
      this.setData({ isGenerating: true, betaError: '' });
      const owner = session();
      try {
        if (!await ensureProfileComplete()) return;
        if (!this._betaAlive || owner !== session()) return;
        if (this.data.workbenchMode === 'direct' && !(this._betaPending && this._betaPending.submissionAttempted)) return;
        if (!this.domesticSubmissionAllowed()) throw new Error('当前仅支持国内图片处理，本次未提交、未扣积分。');
        if (expectedQuote && typeof expectedQuote.quoteId === 'string'
            && (expectedQuote.action && !this.primaryActionCurrent(expectedQuote.action)
              || !this.data.quote || this.data.quote.quoteId !== expectedQuote.quoteId
              || this.data.quote.credits !== expectedQuote.credits || this.creditSignature() !== expectedQuote.signature)) {
          this.setData({ quoteNotice: '本次生成信息已更新，请再次点击生成确认。' }); return;
        }
        if (!this.data.catalogLoaded) throw new Error('风格目录暂不可用，请重试');
        if (this.data.styleCatalog && this.data.styleCatalog.enabled) { await this.submitCreditGeneration(owner); return; }
        const { availability, uploadedImage, privacyConsent, crossBorderConsent, mode } = this.data;
        if (availability && availability.requiresQuote === true && !(this._betaPending && this._betaPending.submissionAttempted))
          throw new Error('STYLE_CREDIT_QUOTE_REQUIRED');
        if (!availability || !availability.available) throw new Error('当前账号暂未开放 AI 生成。');
        if (availability.settlementLimitReached && !this._betaPending?.submissionAttempted)
          throw new Error('任务扣次正在核对，请稍后刷新。原任务可在“我的图纸”查看。');
        if (!uploadedImage) throw new Error('请先选择图片');
        if (!privacyConsent || (availability.overseas && !crossBorderConsent)) throw new Error('请先阅读并确认图片处理说明');
        if (!this._betaPending && availability.remainingToday <= 0) throw new Error('今日生成次数已达上限，请明日再试。');
        const signature = [uploadedImage, mode, availability.providerRegion, availability.consentVersion].join('|');
        if (!this._betaPending || !this._betaPending.submissionAttempted && this._betaPending.signature !== signature)
          this._betaPending = { signature, owner, clientRequestId: beta.requestId() };
        const pending = this._betaPending;
        if (!pending.upload) pending.upload = this._betaReuseTaskId
          ? await request.get('/ai/task/' + encodeURIComponent(this._betaReuseTaskId) + '/reuse-upload', { clientRequestId: pending.clientRequestId })
          : await request.uploadImage(uploadedImage, '/ai/temp-beta/upload', { clientRequestId: pending.clientRequestId });
        if (!this._betaAlive || owner !== session() || pending !== this._betaPending) return;
        if (!pending.submissionAttempted) {
          const current = this.data.availability;
          const currentSignature = current && [this.data.uploadedImage, this.data.mode, current.providerRegion, current.consentVersion].join('|');
          if (!current || !current.available || current.requiresQuote || pending.signature !== currentSignature
              || !this.data.privacyConsent || current.overseas && !this.data.crossBorderConsent) return;
        }
        const upload = pending.upload;
        if (!pending.body) pending.body = {
          imageUrl: upload.imageUrl || upload.url, uploadToken: upload.uploadToken,
          pipelineProfile: beta.PROFILE, deferPatternCompilation: true, mode, clientRequestId: pending.clientRequestId,
          consentVersion: availability.consentVersion, consentRegion: availability.providerRegion,
          privacyConsent: true, crossBorderConsent: availability.overseas && crossBorderConsent
        };
        pending.submissionAttempted = true;
        const result = await request.post('/ai/generate', pending.body);
        if (!this._betaAlive || owner !== session() || pending !== this._betaPending) return;
        if (!result || !result.taskId) throw new Error('任务提交结果异常，请先查看生成历史');
        this.acceptSubmittedTask(result.taskId, owner);
      } catch (err) {
        if (this._betaAlive && owner === session() && credits.codeOf(err) === 'STYLE_CREDIT_QUOTE_REQUIRED') {
          this.resetCreditRequest(true);
          this.setData({ betaError: beta.friendlyError(err), styleError: beta.friendlyError(err) });
          return;
        }
        if (this._betaAlive && owner === session()) this.setData({ betaError: beta.friendlyError(err), submissionUncertain: !!(this._betaPending && this._betaPending.submissionAttempted) });
      } finally {
        if (!this._betaDestroyed && owner === session()) {
          this.setData({ isGenerating: false });
          if (this._betaPending && this._betaPending.submissionAttempted) this.setData({ submissionUncertain: true });
        }
      }
    },
    async submitCreditGeneration(owner) {
      if (this.data.toolsOnlyRelease) { this.setData({ betaError: 'AI 生成尚未开放，请使用直接转图或空白画板。' }); return; }
      const { availability, privacyConsent, crossBorderConsent, overseasRequired, quote, selectedStyle, uploadedImage, mode } = this.data;
      const pending = this._betaPending;
      if (!availability || !availability.available || !selectedStyle || !selectedStyle.enabled) throw new Error('当前风格暂不可用，请重试');
      if (availability.settlementLimitReached && !pending?.submissionAttempted)
        throw new Error('任务扣次正在核对，请先查看原任务。');
      if (!privacyConsent || (overseasRequired && !crossBorderConsent)) throw new Error('请先阅读并确认图片处理说明');
      const signature = this.creditSignature();
      if (!pending || !quote || !pending.quote || !pending.submissionAttempted && pending.signature !== signature || pending.quote.quoteId !== quote.quoteId) throw new Error('正在准备本次积分，请稍后确认');
      if (!this.checkCreditBalance(quote.credits)) return;
      if (!pending.submissionAttempted && credits.quoteExpired(quote)) return this.requireQuoteConfirmation();
      this.clearQuoteExpiry();
      // Freeze the exact consent/quote payload before the first attempt. Ambiguous retries reuse it.
      if (!pending.body) pending.body = {
        imageUrl: pending.upload.imageUrl || pending.upload.url, uploadToken: pending.upload.uploadToken,
        pipelineProfile: beta.PROFILE, deferPatternCompilation: true, mode, styleKey: selectedStyle.styleKey, quoteId: quote.quoteId,
        clientRequestId: pending.clientRequestId, consentVersion: availability.consentVersion,
        consentRegion: quote.providerRegion, privacyConsent: true, crossBorderConsent: overseasRequired && crossBorderConsent
      };
      if (availability.billingMode === credits.PAID_PASS && !pending.receipt) {
        if (!identity.current()) await request.get('/user/profile');
        if (!this._betaAlive || owner !== session() || this._betaPending !== pending) return;
        if (!pending.submissionAttempted && credits.quoteExpired(quote)) return this.requireQuoteConfirmation();
        const previous = paidSubmission.current();
        if (previous && previous.quoteId !== quote.quoteId) {
          await this.restorePaidSubmission();
          return;
        }
        pending.receipt = paidSubmission.save(quote.quoteId);
        if (!pending.receipt) throw new Error('无法记录本次生成，请检查登录状态和小程序存储后重试。此次未提交。');
      }
      pending.submissionAttempted = true;
      try {
        const result = await request.post('/ai/generate', pending.body);
        if (!this._betaAlive || owner !== session() || this._betaPending !== pending) return;
        if (!result || !result.taskId) throw new Error('任务提交结果异常，请先查看生成历史');
        this.acceptSubmittedTask(result.taskId, owner, pending.receipt);
        this.loadCreditWallet();
      } catch (err) {
        if (owner === session() && this._betaPending === pending && credits.codeOf(err) === 'INSUFFICIENT_CREDITS') {
          paidSubmission.remove(pending.receipt);
          this.resetCreditRequest(false);
          this.setData({ creditRequiredCredits: quote.credits, creditError: this.creditShortageMessage(quote.credits) });
          this.loadCreditWallet();
          // Keep this definite rejection visible. Background catalog reads cannot start a new upload.
          return;
        }
        if (owner === session() && this._betaPending === pending
            && /^(QUOTE_EXPIRED|QUOTE_MISMATCH|PRICE_CHANGED|POLICY_CHANGED)$/.test(credits.codeOf(err))) {
          this.requireQuoteConfirmation(credits.codeOf(err), pending);
          this.loadCreditWallet();
          this.loadStyleCatalog();
          return;
        }
        throw err;
      }
    },
    async loadBetaHistory(refresh) {
      if (!hasSession()) { this.setData({ betaHistory: [] }); return; }
      if (this.data.historyLoading && !refresh) return;
      const owner = session(), pending = this._betaPending;
      const pendingQuoteId = pending && pending.submissionAttempted && pending.quote && pending.quote.quoteId;
      const epoch = (this._historyEpoch || 0) + 1;
      this._historyEpoch = epoch;
      const pageNumber = refresh ? 1 : this.data.historyPage;
      this.setData({ historyLoading: true, historyError: '' });
      try {
        const response = await request.get('/ai/temp-beta/history', { page: pageNumber, pageSize: 20 });
        if (!this._betaAlive || owner !== session() || epoch !== this._historyEpoch) return;
        const list = (response.list || []).map(item => {
          const aiPreviewStatus = beta.aiPreviewStatusOf(item);
          const patternStatus = beta.patternStatusOf(item);
          const statusLabel = aiPreviewStatus === beta.AI_PREVIEW_READY
            ? (patternStatus === beta.PATTERN_READY ? 'AI 参考图 + 体验图纸'
              : (patternStatus === beta.PATTERN_COMPILING ? 'AI 参考图 · 图纸制作中'
                : (patternStatus === beta.PATTERN_FAILED ? 'AI 参考图 · 本次无体验图纸' : 'AI 参考图')))
            : (aiPreviewStatus === beta.AI_PREVIEW_FAILED ? '未生成成功'
              : (aiPreviewStatus === beta.AI_PREVIEW_PENDING ? '等待生成'
                : (aiPreviewStatus === beta.AI_PREVIEW_GENERATING ? '正在生成 AI 参考图' : '状态异常')));
          return Object.assign({}, item, credits.taskCreditSummary(item), {
            aiPreviewStatus, patternStatus, statusLabel,
            modeLabel: (beta.MODES.find(mode => mode.value === item.mode) || {}).label || '参考图'
          });
        });
        // Only this request's explicit server terminal state resolves an ambiguous submission.
        // A late history response must never discard a newer quote or another owner's request.
        if (this._betaOwner === owner && pending === this._betaPending
            && typeof pendingQuoteId === 'string' && pendingQuoteId.length > 0
            && this.data.quote && this.data.quote.quoteId === pendingQuoteId
            && (response.list || []).some(item => item.quoteId === pendingQuoteId
              && [beta.AI_PREVIEW_FAILED, beta.AI_PREVIEW_READY].includes(item.aiPreviewStatus))) {
          this.resetCreditRequest(false);
          this.setData({ betaError: '' });
        }
        this.setData({ betaHistory: refresh ? list : this.data.betaHistory.concat(list), historyPage: pageNumber + 1, historyHasMore: !!response.hasMore });
      } catch (err) { if (owner === session() && epoch === this._historyEpoch) this.setData({ historyError: beta.friendlyError(err) }); }
      finally { if (epoch === this._historyEpoch) this.setData({ historyLoading: false }); }
    },
    onRefreshBetaHistory() { this.loadBetaAvailability(); this.loadStyleCatalog(); this.loadCreditWallet(); this.loadBetaHistory(true); },
    onMoreBetaHistory() { this.loadBetaHistory(false); },
    onBetaHistoryItem(e) {
      const item = this.data.betaHistory.find(row => String(row.taskId) === String(e.currentTarget.dataset.id));
      if (!item) return;
      const pageName = beta.aiPreviewStatusOf(item) === beta.AI_PREVIEW_READY ? 'ai-result/ai-result' : 'generating/generating';
      wx.navigateTo({ url: '/pages/' + pageName + '?taskId=' + encodeURIComponent(item.taskId) });
    },
    async loadRetrySource(taskId) {
      const owner = session(), imageEpoch = this._betaCropEpoch || 0;
      try {
        const task = await request.get('/ai/task/' + encodeURIComponent(taskId));
        if (!this._betaAlive || owner !== session() || imageEpoch !== (this._betaCropEpoch || 0)) return;
        const source = task.sourceImageUrl || task.originalImageUrl || task.imageUrl;
        if (!source) throw new Error('原图已不可用，请重新选择图片');
        this.clearBetaCrop();
        this._betaOriginalImage = null;
        this.resetCreditRequest(true);
        this._betaReuseTaskId = taskId;
        const selected = this.data.styleCatalog && this.data.styleCatalog.styles.find(item => item.styleKey === task.styleKey && item.enabled);
        this._betaRequestedStyleKey = !selected && task.styleKey || null;
        // A new generation always follows the uploaded image; old task hints remain historical metadata.
        this.setData(Object.assign({ uploadedImage: source, hasCropSource: false, mode: 'auto', privacyConsent: false, crossBorderConsent: false }, selected ? { selectedStyle: selected, styleKey: selected.styleKey } : {}));
        this.updateProcessingInfo();
      } catch (err) { if (this._betaAlive && owner === session() && imageEpoch === (this._betaCropEpoch || 0)) this.setData({ betaError: beta.friendlyError(err) }); }
    }
  });
};
