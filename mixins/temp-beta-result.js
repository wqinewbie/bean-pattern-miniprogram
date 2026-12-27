const { TOOLS_ONLY_RELEASE } = require('../utils/config');
const request = require('../utils/request');
const flow = require('../utils/flow-pattern-actions');
const flowNavigation = require('../utils/flow-navigation');
const storage = require('../utils/storage');
const beta = require('../utils/ai-beta');
const credits = require('../utils/style-credits');
const { wireId } = require('../utils/save-protocol');
const session = () => storage.get(storage.KEYS.SESSION_ID, '');
const ADAPTIVE_SIZING_MODES = ['AUTO_CONTINUOUS_V3', 'AUTO_CRAFT_V2', 'AUTO_DETAIL_V1'];
const IMAGE_FIELDS = { ai: 'aiImageUrl', original: 'originalImageUrl', effect: 'resultImageUrl', codes: 'colorNumberImageUrl' };
// Existing tab numbers are used by export and restored page state.
const TAB_KINDS = ['original', 'effect', 'codes', 'ai'];
const tabUrl = (data, index) => data[IMAGE_FIELDS[TAB_KINDS[index]]];

function openBetaGallery(page, kind, urls) {
  const owner = session();
  const current = page.data[IMAGE_FIELDS[kind]];
  if (!owner || owner !== page._betaOwner || !page._betaVisible || page._betaDestroyed || !current) return;
  const { taskId, activeImageTab, betaImageAttempt } = page.data;
  const epoch = page._resultEpoch;
  const attempt = page._betaGalleryAttempt = (page._betaGalleryAttempt || 0) + 1;
  wx.previewImage({
    current, urls, showmenu: false,
    fail(error) {
      if (attempt !== page._betaGalleryAttempt || !page._betaVisible || page._betaDestroyed
          || owner !== session() || epoch !== page._resultEpoch
          || taskId !== page.data.taskId || activeImageTab !== page.data.activeImageTab
          || betaImageAttempt !== page.data.betaImageAttempt || current !== page.data[IMAGE_FIELDS[kind]]
          || /cancel/i.test(String(error && error.errMsg || ''))) return;
      wx.showToast({ title: '大图未能打开，请点图片重试', icon: 'none' });
    }
  });
}

module.exports = function withTempBeta(page) {
  return Object.assign({}, page, {
    data: Object.assign({}, page.data, {
      tempAiBeta: true, toolsOnlyRelease: TOOLS_ONLY_RELEASE === true,
      aiImageUrl: '',
      originalImageUrl: '',
      feedbackRating: 0,
      feedbackComment: '',
      feedbackSent: false,
      feedbackSending: false,
      feedbackError: '',
      feedbackEnabled: true,
      betaError: '', settlementReviewRequired: false,
      betaImageErrors: {}, betaImageAttempt: 0,
      patternUpdateError: '',
      patternPollingPaused: false,
      displayingPreviousPattern: false,
      historySaved: false,
      aiPreviewStatus: '',
      aiPreviewStatusLabel: '',
      patternStatus: '',
      patternStatusLabel: '',
      experiencePatternReady: false,
      patternKind: '',
      patternExperienceStatus: '',
      patternGridWidth: 0,
      patternGridHeight: 0, styleName: '', creditLabel: '', activeImageTab: 1,
      savingToBox: false, showFlowDetails: false,
      savingToAlbum: false, patternRetrying: false, patternRetryAllowed: false, patternInitialCompileAllowed: false, patternEngineVersion: '',
      patternSizingMode: '', patternTargetSizingMode: '', patternResizeInProgress: false, patternAdaptiveRetryAllowed: false
    }),
    onLoad(options) {
      this._betaDestroyed = false;
      this._betaOwner = session();
      this._patternPollStartedAt = Date.now();
      this._patternPollDeadlineAt = 0;
      const info = wx.getWindowInfo ? wx.getWindowInfo() : {};
      this.setData({ taskId: options.taskId || '', betaTopInset: (Number(info.statusBarHeight) || 24) + 48 });
    },
    onShow() {
      this._betaVisible = true;
      if (!session() || session() !== this._betaOwner) {
        clearTimeout(this._patternPollTimer);
        this.clearBetaImages();
        this.setData({ betaError: '登录状态已变化，请从自己的历史进入' });
        return;
      }
      this.loadBetaResult();
    },
    onHide() {
      this._betaVisible = false;
      this._resultEpoch = (this._resultEpoch || 0) + 1;
      clearTimeout(this._patternPollTimer);
      this._patternPollTimer = undefined;
    },
    onUnload() { this._betaDestroyed = true; this.onHide(); this.clearBetaImages(); },
    invalidateBetaGrid() {
      this._betaGridEpoch = (this._betaGridEpoch || 0) + 1;
      this._betaRenderedPattern = ''; this._betaGridSha256 = '';
      this._betaMappedPixelData = null;
      this._flowDefaultName = '';
    },
    clearBetaImages() {
      this._saveEpoch = (this._saveEpoch || 0) + 1;
      this.invalidateBetaGrid();
      this._flowRenameContext = null;
      this.setData({ aiImageUrl: '', originalImageUrl: '', displayOriginalUrl: '',
        betaImageErrors: {}, betaImageAttempt: this.data.betaImageAttempt + 1,
        resultImageUrl: '', colorNumberImageUrl: '', mappedPixelData: null, gridData: [],
        colorList: [], colorPalette: [], totalBeads: 0, colorCount: 0,
        experiencePatternReady: false, showCanvas: false, isGenerating: false, savingToAlbum: false,
        patternGridWidth: 0, patternGridHeight: 0, patternSizingMode: '', patternTargetSizingMode: '', patternResizeInProgress: false,
        patternAdaptiveRetryAllowed: false, patternRetryAllowed: false, patternCompilationDeferred: false,
        patternInitialCompileAllowed: false, patternPollingPaused: false,
        patternUpdateError: '', displayingPreviousPattern: false, boxId: null, isSaved: false, canEnterFocusMode: false,
        savingToBox: false, flowSaveError: '', showSaveImages: false, showFlowRename: false });
      this.setData({ feedbackComment: '', feedbackRating: 0, feedbackSent: false, feedbackSending: false, feedbackError: '' });
    },
    async loadBetaResult() {
      if (!this._betaVisible || !session() || session() !== this._betaOwner) return;
      if (!this.data.taskId) { this.setData({ betaError: '任务编号缺失' }); return; }
      const taskId = this.data.taskId;
      const beforeRead = { id: this.data.boxId, name: this.data.name, busy: this._flowBusy || this._flowRenaming };
      const epoch = (this._resultEpoch || 0) + 1;
      this._resultEpoch = epoch;
      this.setData({ isGenerating: true, betaError: '', patternPollingPaused: false });
      try {
        // Re-authorize against the server; URL parameters/global preview caches are not trusted.
        const task = await request.get('/ai/task/' + encodeURIComponent(taskId));
        if (!this._betaVisible || epoch !== this._resultEpoch || this.data.taskId !== taskId || session() !== this._betaOwner) return;
        if (task && task.taskId != null && task.taskId !== taskId) {
          clearTimeout(this._patternPollTimer);
          this.clearBetaImages();
          this.setData({ betaError: '返回的任务与当前图纸不符，请重新查看结果。' });
          return;
        }
        const aiPreviewStatus = beta.aiPreviewStatusOf(task);
        const patternStatus = beta.patternStatusOf(task);
        const historyId = wireId(task && task.historyId);
        const settlementReviewRequired = credits.isSettlementReviewRequired(task);
        this.setData({ settlementReviewRequired });
        if (settlementReviewRequired) {
          // Review is not a failed generation or a pattern retry opportunity.
          // Read-only refresh of this same task remains available to confirm a
          // later trusted result; never schedule polling or conversion here.
          clearTimeout(this._patternPollTimer);
          this._patternPollTimer = undefined;
          this.clearBetaImages();
          this.setData(Object.assign(credits.taskCreditSummary(task), {
            aiPreviewStatus, aiPreviewStatusLabel: '结果待核对',
            patternStatus: '', patternStatusLabel: '结果待核对', patternKind: '',
            historySaved: !!historyId, historyId, feedbackEnabled: false,
            betaError: credits.settlementReviewMessage(task), isGenerating: false
          }));
          return;
        }
        if (aiPreviewStatus === beta.AI_PREVIEW_FAILED) {
          // A server terminal failure invalidates any cached result. It is not
          // a transport error that may retain a previously usable preview.
          clearTimeout(this._patternPollTimer);
          this._patternPollTimer = undefined;
          this.clearBetaImages();
          const releaseConfirmed = task.creditStatus === 'RELEASED' && credits.integer(task.chargedCredits) === 0;
          this.setData(Object.assign(credits.taskCreditSummary(task), {
            aiPreviewStatus, aiPreviewStatusLabel: 'AI 参考图生成失败',
            patternStatus, patternStatusLabel: '未生成体验图纸', patternKind: '',
            historySaved: false, historyId: null, feedbackEnabled: false,
            betaError: releaseConfirmed ? (task.billingMode === credits.PAID_PASS
              ? 'AI 生成失败，本次消耗 0 次。可用次数请在“次数与订单”查看。' : 'AI生成失败或超时，积分已返还，请稍后重试')
              : 'AI 生成未完成，请返回生成历史查看详情。', isGenerating: false
          }));
          return;
        }
        const hasReference = beta.aiPreviewReady(task);
        const patternReady = beta.experienceGridReady(task);
        const unreadableGrid = task && task.resultKind === beta.RESULT_KIND
          && patternStatus === beta.PATTERN_READY && !patternReady;
        const gridReadError = unreadableGrid ? '暂时无法读取这条记录的完整图纸数据。' : '';
        const mediaReadError = task && task.mediaTemporarilyUnavailable
          ? '图片暂时无法读取，请重试显示。' : '';
        if (!hasReference && !patternReady) {
          clearTimeout(this._patternPollTimer);
          this._patternPollTimer = undefined;
          this.clearBetaImages();
          const pending = aiPreviewStatus === beta.AI_PREVIEW_PENDING || aiPreviewStatus === beta.AI_PREVIEW_GENERATING;
          const conversion = beta.retainedConversionStatus(task);
          this.setData(Object.assign(credits.taskCreditSummary(task), {
            aiPreviewStatus, aiPreviewStatusLabel: '', patternStatus,
            patternStatusLabel: unreadableGrid ? '图纸暂时无法打开' : conversion === beta.PATTERN_COMPILING ? '正在制作图纸' : '', patternKind: '',
            patternRetryAllowed: conversion === beta.PATTERN_FAILED,
            historySaved: !!historyId, historyId, feedbackEnabled: false,
            betaError: gridReadError || mediaReadError || (conversion ? '' : pending ? '任务仍在处理中，可稍后从我的图纸查看。' : '当前任务暂时没有可显示的结果，请稍后重新查看。')
          }));
          if (pending || conversion === beta.PATTERN_COMPILING) this.schedulePatternPolling(task, epoch);
          return;
        }
        const metadata = task.processMeta || {};
        const pattern = task.experiencePattern || null;
        const patternGridWidth = patternReady ? Number(pattern.width || 0) : 0;
        const patternGridHeight = patternReady ? Number(pattern.height || 0) : 0;
        const patternSizingMode = String(task.patternSizingMode || pattern && pattern.patternSizingMode || 'FIXED');
        // Old servers did not provide a target and supported AUTO_DETAIL_V1 only.
        // Unknown explicit targets fail closed instead of being sent to retry.
        const requestedTarget = task.patternTargetSizingMode == null ? 'AUTO_DETAIL_V1' : task.patternTargetSizingMode;
        const patternTargetSizingMode = ADAPTIVE_SIZING_MODES.includes(requestedTarget) ? requestedTarget : '';
        const patternKey = patternReady ? JSON.stringify([taskId, patternGridWidth, patternGridHeight, pattern.mappedPixelData]) : '';
        const replacingDisplayed = !!(patternReady && this._betaRenderedPattern &&
          (this._betaRenderedPattern !== patternKey || this._betaGridSha256 !== (pattern.gridSha256 || '')));
        if (replacingDisplayed && !this.data.displayingPreviousPattern) {
          // Keep the last complete bitmap pair for viewing. Retire actions bound to it
          // as soon as the server confirms the replacement, before either PNG renders.
          this._betaGridEpoch = (this._betaGridEpoch || 0) + 1;
          this._flowDefaultName = '';
          this._flowRenameContext = null;
        }
        const patternEngineVersion = String(task.patternEngineVersion || pattern && (pattern.engineVersion || pattern.contractVersion) || '');
        const displayMetadata = { patternGridWidth, patternGridHeight, patternSizingMode, patternEngineVersion };
        const originalUrl = task.sourceImageUrl || task.originalImageUrl || task.imageUrl || '';
        const imageErrors = Object.assign({}, this.data.betaImageErrors);
        if (task.aiImageUrl !== this.data.aiImageUrl) imageErrors.ai = false;
        if (originalUrl !== this.data.originalImageUrl) imageErrors.original = false;
        this.setData(Object.assign(credits.taskCreditSummary(task), {
          aiImageUrl: hasReference ? task.aiImageUrl : '',
          activeImageTab: !hasReference && this.data.activeImageTab === 3 ? 1 : this.data.activeImageTab,
          originalImageUrl: originalUrl,
          displayOriginalUrl: originalUrl,
          betaImageErrors: imageErrors,
          betaError: gridReadError || mediaReadError,
          historySaved: !!historyId, historyId,
          feedbackEnabled: metadata.feedbackEnabled !== false && task.feedbackEnabled !== false,
          aiPreviewStatus,
          aiPreviewStatusLabel: hasReference ? 'AI 参考图已生成' : '参考图暂不可用',
          patternCompilationDeferred: task.patternCompilationDeferred === true,
          // Historical responses expose only the deferred state.
          patternInitialCompileAllowed: hasReference && task.patternCompilationDeferred === true
            && (task.patternInitialCompileAllowed === true || task.patternInitialCompileAllowed == null),
          patternRetryAllowed: patternStatus === beta.PATTERN_FAILED && task.patternRetryAllowed === true,
          previewQualityRejected: task.previewQualityRejected === true,
          patternStatus,
          patternStatusLabel: patternStatus === beta.PATTERN_COMPILING ? '正在制作体验图纸'
            : (patternStatus === beta.PATTERN_READY ? (patternReady ? '体验图纸已生成' : '图纸暂时无法打开')
              : (patternStatus === beta.PATTERN_FAILED ? '本次未生成体验图纸' : '')),
          experiencePatternReady: !!patternReady,
          patternKind: patternReady ? 'EXPERIENCE_PATTERN' : '',
          patternExperienceStatus: String(task.patternExperienceStatus || metadata.patternExperienceStatus || ''),
          displayingPreviousPattern: replacingDisplayed,
          ...(replacingDisplayed ? { boxId: null, isSaved: false, canEnterFocusMode: false,
            showFlowRename: false, showSaveImages: false, flowSaveError: '' } : displayMetadata),
          patternTargetSizingMode,
          patternResizeInProgress: task.patternResizeInProgress === true,
          patternUpdateError: patternReady && task.patternResizeInProgress !== true && task.patternResizeErrorCode
            ? '图纸更新未完成，当前仍是上一次成功的图纸。重试使用已有参考图，生成用量不变。' : '',
          patternAdaptiveRetryAllowed: task.patternAdaptiveRetryAllowed === true && !!patternTargetSizingMode,
          isGenerating: !!patternReady
        }));
        if (patternReady && typeof this.renderFromMappedData === 'function') {
          // Native image preview hides/shows the page. Reuse complete local exports
          // after re-authorizing the task, rather than drawing on destroyed canvases.
          if (replacingDisplayed || patternKey !== this._betaRenderedPattern || !this.data.resultImageUrl || !this.data.colorNumberImageUrl) {
            // Keep the last complete grid and its exports visible while rendering
            // the replacement. A failed export must never replace a usable pair.
            this.setData({ showCanvas: true });
            const isCurrent = () => this._betaVisible && epoch === this._resultEpoch && this.data.taskId === taskId && session() === this._betaOwner;
            const rendered = await this.renderFromMappedData(pattern.mappedPixelData, Math.max(patternGridWidth, patternGridHeight), isCurrent);
            if (!isCurrent()) return;
            if (rendered && this.data.resultImageUrl && this.data.colorNumberImageUrl) {
              this._betaGridSha256 = pattern.gridSha256 || '';
              this._betaRenderedPattern = patternKey;
              this.setData({ ...displayMetadata, displayingPreviousPattern: false,
                betaImageErrors: Object.assign({}, this.data.betaImageErrors, { effect: false, codes: false }) });
            }
            else this.setData({ betaError: replacingDisplayed
              ? '新图纸显示失败，请点“重试显示”打开新版。'
              : '图纸图片渲染失败，请重试显示。重试使用已有结果，生成用量不变。' });
          }
          // Resume only the exact server-verified original. A refresh that raced a
          // newer local save or rename must not undo that successful action.
          const saved = task.savedPattern;
          if (saved && !beforeRead.busy && !this._flowBusy && !this._flowRenaming
              && (replacingDisplayed || (beforeRead.id === this.data.boxId && beforeRead.name === this.data.name))
              && !this.data.displayingPreviousPattern && patternKey === this._betaRenderedPattern
              && saved.gridSha256 && saved.gridSha256 === this._betaGridSha256
              && this.data.resultImageUrl && this.data.colorNumberImageUrl) {
            const id = wireId(saved.boxId);
            if (id || !Object.prototype.hasOwnProperty.call(saved, 'boxId')) {
              const name = id && typeof saved.name === 'string' ? saved.name : '';
              const changed = String(this.data.boxId || '') !== (id || '');
              if (changed) {
                this._flowRenameContext = null;
                this._flowDefaultName = '';
              }
              this.setData({ boxId: id, name, patternName: name, isSaved: !!id, canEnterFocusMode: !!id,
                ...(changed ? { showFlowRename: false, flowSaveError: '' } : {}) });
            }
          }
          this.setData({ isGenerating: false });
        } else {
          // This authoritative response withdrew the displayed grid. Invalidate
          // actions already waiting on its saved box, even if that grid later returns.
          this.invalidateBetaGrid();
          this.setData({ isGenerating: false, resultImageUrl: '', colorNumberImageUrl: '',
            mappedPixelData: null, gridData: [], colorList: [], colorPalette: [], colorCount: 0, totalBeads: 0, showCanvas: false,
            boxId: null, isSaved: false, canEnterFocusMode: false, flowSaveError: '', showSaveImages: false });
        }
        if (patternStatus === beta.PATTERN_COMPILING || task.patternResizeInProgress === true) this.schedulePatternPolling(task, epoch);
        else {
          clearTimeout(this._patternPollTimer);
          this._patternPollTimer = undefined;
        }
      } catch (err) {
        if (this._betaVisible && epoch === this._resultEpoch) {
          const unauthorized = !session() || session() !== this._betaOwner
            || [401, 403, 404].includes(Number(err && (err.statusCode || err.code)))
            || /UNAUTHORIZED|SESSION_CHANGED|ACCOUNT_IDENTITY_(?:REQUIRED|MISMATCH)|PROFILE_INCOMPLETE|401|403|404/.test(String(err && err.message || ''));
          const hasCachedGrid = this.data.experiencePatternReady && this._betaGridSha256
            && this.data.resultImageUrl && this.data.colorNumberImageUrl;
          if (unauthorized || (!this.data.aiImageUrl && !hasCachedGrid)) {
            this.clearBetaImages();
            this.setData({
            aiImageUrl: '', originalImageUrl: '', aiPreviewStatus: '', aiPreviewStatusLabel: '',
            patternStatus: '', patternStatusLabel: '', experiencePatternReady: false,
            betaError: beta.friendlyError(err), isGenerating: false
            });
          }
          else {
            this.setData({ betaError: beta.friendlyError(err), isGenerating: false });
            this.schedulePatternPolling({}, epoch);
          }
        }
      }
    },
    schedulePatternPolling(task, epoch) {
      if (this.data.settlementReviewRequired || credits.isSettlementReviewRequired(task)) {
        clearTimeout(this._patternPollTimer);
        this._patternPollTimer = undefined;
        return;
      }
      if (!this._betaVisible || epoch !== this._resultEpoch || session() !== this._betaOwner) return;
      const now = Date.now();
      const serverWindow = Number(task && task.pollDeadlineMs);
      if (!this._patternPollDeadlineAt) {
        const boundedWindow = Number.isFinite(serverWindow) && serverWindow > 0
          ? Math.min(serverWindow, beta.MAX_POLL_MS) : beta.MAX_POLL_MS;
        this._patternPollDeadlineAt = this._patternPollStartedAt + boundedWindow;
      }
      if (now >= this._patternPollDeadlineAt) {
        clearTimeout(this._patternPollTimer);
        this._patternPollTimer = undefined;
        this.setData({ patternPollingPaused: true, isGenerating: false });
        return;
      }
      const requestedDelay = Number(task && task.pollAfterMs);
      const delay = Math.max(1000, Math.min(10000, Number.isFinite(requestedDelay) ? requestedDelay : 3000));
      clearTimeout(this._patternPollTimer);
      this._patternPollTimer = setTimeout(() => {
        this._patternPollTimer = undefined;
        if (this._betaVisible && epoch === this._resultEpoch && session() === this._betaOwner) this.loadBetaResult();
      }, Math.min(delay, Math.max(1, this._patternPollDeadlineAt - now)));
    },
    onBetaPreview(e) {
      if (!this._betaVisible || this._betaDestroyed || !session() || session() !== this._betaOwner) return;
      const target = e.currentTarget.dataset;
      if (target.kind === 'ai') {
        if (this.currentBetaImageEvent(e) !== 'ai') return;
        if (this.data.experiencePatternReady) {
          if (this.data.activeImageTab === 3) this.onPreviewImage(e);
          return;
        }
      }
      const kind = target.original ? 'original' : 'ai';
      openBetaGallery(this, kind, [this.data[IMAGE_FIELDS[kind]]]);
    },
    onBetaPatternPreview(e) {
      if (session() !== this._betaOwner || !this.data.experiencePatternReady) return;
      const kind = e.currentTarget.dataset.kind === 'codes' ? 'codes' : 'effect';
      openBetaGallery(this, kind, [this.data[IMAGE_FIELDS[kind]]]);
    },
    currentBetaImageEvent(e) {
      const data = e && e.currentTarget && e.currentTarget.dataset || {};
      const field = Object.prototype.hasOwnProperty.call(IMAGE_FIELDS, data.kind) && IMAGE_FIELDS[data.kind];
      return this._betaVisible && !this._betaDestroyed && !!session() && session() === this._betaOwner
        && field && data.src === this.data[field] && Number(data.attempt) === this.data.betaImageAttempt
        ? data.kind : '';
    },
    onBetaImageError(e) {
      const kind = this.currentBetaImageEvent(e);
      if (!kind) return;
      // A successful prior export may have expired from local temporary storage.
      // Keep its grid intact, but do not reuse the broken cached image pair.
      if (kind === 'effect' || kind === 'codes') this._betaRenderedPattern = '';
      this.setData({ betaImageErrors: Object.assign({}, this.data.betaImageErrors, { [kind]: true }) });
    },
    onBetaImageLoad(e) {
      const kind = this.currentBetaImageEvent(e);
      if (kind && this.data.betaImageErrors[kind])
        this.setData({ betaImageErrors: Object.assign({}, this.data.betaImageErrors, { [kind]: false }) });
    },
    onRetryBetaImage(e) {
      const kind = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.kind;
      if (!Object.prototype.hasOwnProperty.call(IMAGE_FIELDS, kind) || !this._betaVisible || this._betaDestroyed
          || !session() || session() !== this._betaOwner || this.data.isGenerating) return;
      this.setData({
        betaImageErrors: Object.assign({}, this.data.betaImageErrors, { [kind]: false }),
        betaImageAttempt: this.data.betaImageAttempt + 1
      });
      // Read the same authorized task and re-render if needed; never generate/recompile a task.
      return this.loadBetaResult();
    },
    onImageTabChange(e) {
      const index = Number(e.currentTarget.dataset.index);
      if (!this._betaVisible || this._betaDestroyed || !session() || session() !== this._betaOwner) return;
      if (!Number.isInteger(index) || index < 0 || index >= TAB_KINDS.length) return;
      if (index === 3 && !(this.data.experiencePatternReady && this.data.aiImageUrl)) return;
      this.setData({ activeImageTab: index });
    },
    onPreviewImage(e) {
      const kind = TAB_KINDS[this.data.activeImageTab];
      if (this.data.betaImageErrors[kind] || (e && this.currentBetaImageEvent(e) !== kind)) return;
      const urls = [0, 3, 1, 2].filter(index => !this.data.betaImageErrors[TAB_KINDS[index]])
        .map(index => tabUrl(this.data, index)).filter(Boolean);
      openBetaGallery(this, kind, urls);
    },
    onRefreshBetaPattern() {
      if (this.data.isGenerating || !this._betaVisible || !session() || session() !== this._betaOwner) return;
      if (this.data.patternPollingPaused) {
        this._patternPollStartedAt = Date.now();
        this._patternPollDeadlineAt = 0;
      }
      return this.loadBetaResult();
    },
    onAdaptiveBetaPattern() {
      const target = this.data.patternTargetSizingMode;
      if (ADAPTIVE_SIZING_MODES.includes(target)) return this.onRetryBetaPattern(target);
    },
    async onRetryBetaPattern(sizingMode) {
      const adaptive = ADAPTIVE_SIZING_MODES.includes(sizingMode);
      if (typeof sizingMode === 'string' && !adaptive) return;
      if (!this._betaVisible || !session() || session() !== this._betaOwner
          || this.data.settlementReviewRequired || this.data.displayingPreviousPattern || this.data.patternRetrying || this.data.isGenerating || this.data.patternResizeInProgress
          || this.data.patternStatus === beta.PATTERN_COMPILING) return;
      if (adaptive && (!this.data.patternAdaptiveRetryAllowed || sizingMode !== this.data.patternTargetSizingMode)) return;
      if (!adaptive && !this.data.patternInitialCompileAllowed && !this.data.patternRetryAllowed) return;
      const owner = this._betaOwner, taskId = this.data.taskId;
      const samePage = () => !this._betaDestroyed && this._betaOwner === owner && this.data.taskId === taskId;
      this.setData({ patternRetrying: true, betaError: '', patternUpdateError: '' });
      try {
        let confirmed = true;
        try {
          await request.post('/ai/task/' + encodeURIComponent(taskId) + '/pattern/retry', adaptive ? { sizingMode } : {});
        } catch (_) { confirmed = false; }
        if (!samePage()) return;
        if (session() !== owner) {
          this.clearBetaImages();
          this.setData({ betaError: '登录状态已变化，请从自己的历史进入' });
          return;
        }
        if (!this._betaVisible) return;
        this._patternPollStartedAt = Date.now(); this._patternPollDeadlineAt = 0;
        // A lost POST response can follow a completed conversion. Re-read once without resubmitting it.
        const refresh = this.loadBetaResult();
        const epoch = this._resultEpoch;
        await refresh;
        if (!confirmed && samePage() && this._betaVisible && epoch === this._resultEpoch && session() === owner && !this.data.betaError) {
          if (!adaptive && (this.data.patternInitialCompileAllowed || this.data.patternRetryAllowed)) this.setData({ betaError: '尚未确认提交，稍后可刷新图纸状态。' });
          else if (adaptive && this.data.experiencePatternReady && this.data.patternAdaptiveRetryAllowed
              && !this.data.patternResizeInProgress && !this.data.patternUpdateError)
            this.setData({ patternUpdateError: '尚未确认更新，当前显示上次完成的图纸。可稍后刷新状态。' });
        }
      } finally {
        if (samePage()) this.setData({ patternRetrying: false });
      }
    },
    onBetaAgain() {
      if (this.data.settlementReviewRequired) return;
      if (this.data.toolsOnlyRelease) { this.setData({ betaError: 'AI 生成尚未开放，请使用直接转图或空白画板。' }); return; }
      if (session() !== this._betaOwner || !this.data.aiImageUrl) return;
      const app = getApp();
      const retry = { owner: this._betaOwner, taskId: this.data.taskId };
      app.globalData.tempBetaRetry = retry;
      flowNavigation.open('/pages/convert/convert', { fail: () => {
        if (app.globalData.tempBetaRetry !== retry) return;
        delete app.globalData.tempBetaRetry;
        if (!this._betaDestroyed && this._betaVisible && session() === retry.owner)
          this.setData({ betaError: '无法打开制作页，请重试。' });
      } });
    },
    onBetaHistory() { flowNavigation.open('/pages/my-patterns/my-patterns'); },
    onFeedbackRating(e) { if (!this.data.feedbackSending) this.setData({ feedbackRating: Number(e.currentTarget.dataset.rating), feedbackSent: false, feedbackError: '' }); },
    onFeedbackComment(e) { if (!this.data.feedbackSending) this.setData({ feedbackComment: String(e.detail.value || '').slice(0, 500), feedbackSent: false, feedbackError: '' }); },
    async onSendBetaFeedback() {
      if (this._betaDestroyed || this._betaVisible === false || this.data.feedbackSending || session() !== this._betaOwner) return;
      if (!this.data.feedbackEnabled) { this.setData({ betaError: '体验反馈暂未开放', feedbackError: '体验反馈暂未开放' }); return; }
      if (!this.data.feedbackRating) { this.setData({ betaError: '请先选择体验评分', feedbackError: '请先选择体验评分' }); return; }
      this.setData({ feedbackSending: true, feedbackError: '', betaError: '' });
      const current = () => !this._betaDestroyed && session() === this._betaOwner;
      try {
        await request.post('/ai/task/' + encodeURIComponent(this.data.taskId) + '/feedback', { rating: this.data.feedbackRating, comment: this.data.feedbackComment });
        if (current()) this.setData({ feedbackSent: true });
      } catch (err) { if (current()) this.setData({ feedbackError: '反馈尚未保存，请检查网络后重试。已填写的内容会保留。' }); }
      finally { if (current()) this.setData({ feedbackSending: false }); }
    },
    ...flow.panelMethods(async page => ({ original: page.data.originalImageUrl,
      effect: page.data.resultImageUrl, codes: page.data.colorNumberImageUrl }), (page, selected) => {
      const taskId = page.data.taskId, grid = page.data.gridData, hash = page._betaGridSha256;
      const original = page.data.originalImageUrl, epoch = page._betaGridEpoch;
      return () => page.data.taskId === taskId && page.data.gridData === grid && page._betaGridSha256 === hash
        && page._betaGridEpoch === epoch && !page.data.displayingPreviousPattern
        && (!selected.includes('original') || page.data.originalImageUrl === original);
    }),
    betaFlowReady() {
      return this._betaVisible && !!session() && session() === this._betaOwner
        && this.data.patternStatus === beta.PATTERN_READY && this.data.experiencePatternReady === true
        && this.data.patternKind === 'EXPERIENCE_PATTERN' && !!this._betaGridSha256
        && !this.data.displayingPreviousPattern && !this.data.patternResizeInProgress && !this.data.patternRetrying && !this.data.isGenerating;
    },
    saveBetaFlow(intent) {
      if (!this.betaFlowReady()) {
        this.setData({ betaError: '体验图纸尚未就绪，请待图纸显示完成后再开始拼豆。' }); return;
      }
      const taskId = this.data.taskId, gridSha256 = this._betaGridSha256;
      const gridEpoch = this._betaGridEpoch;
      const sameGridLifetime = () => this.data.taskId === taskId && this._betaGridEpoch === gridEpoch;
      const sameVersion = () => sameGridLifetime() && this._betaGridSha256 === gridSha256;
      const owner = this._betaOwner;
      return flow.saveAndAct(this, intent, (name, api, automaticName) => require('../utils/trusted-box-save').save(api, owner,
        { type: 'TASK', id: taskId, version: gridSha256 }, name, wx,
        () => !this._betaDestroyed && session() === owner && this._betaOwner === owner && sameGridLifetime(), automaticName), sameVersion);
    },
    onPrimaryPatternAction() { return this.data.boxId ? this.onEnterImmersive() : this.onSaveToBox(); },
    onSaveToBox() { return this.saveBetaFlow('save'); },
    onConfirmSave() { return this.onSaveToBox(); },
    onEnterImmersive() { return this.saveBetaFlow('focus'); },
    onEditPattern() { return this.onEnterEditMode(); },
    onEnterEditMode() {
      if (!this.betaFlowReady()) { this.setData({ betaError: '体验图纸尚未就绪，不能编辑。' }); return; }
      const guard = require('../utils/pattern-edit-guard');
      if (!guard.dimensions(this.data.gridData)) { this.setData({ betaError: guard.INVALID_GRID_TIP }); return; }
      return this.saveBetaFlow('edit');
    },
    async openSavedFlowEdit(boxId, api) {
      const taskId = this.data.taskId, gridSha256 = this._betaGridSha256;
      const detail = await api.get('/box/detail/' + encodeURIComponent(boxId));
      if (!this.betaFlowReady() || this.data.taskId !== taskId || this._betaGridSha256 !== gridSha256
          || String(this.data.boxId) !== String(boxId)) return;
      if (!detail || detail.resultKind !== beta.RESULT_KIND || detail.patternKind !== 'EXPERIENCE_PATTERN'
          || detail.experiencePatternReady !== true) throw new Error('PATTERN_NOT_READY');
      const mapped = typeof detail.mappedPixelData === 'string' ? JSON.parse(detail.mappedPixelData) : detail.mappedPixelData;
      const guard = require('../utils/pattern-edit-guard');
      if (!guard.matchesSavedExperienceGrid(detail, mapped)) throw new Error(guard.INVALID_GRID_TIP);
      // The saved owner-verified snapshot is the source; edits become a new
      // manual revision and never overwrite its grid or its beading progress.
      const colorPalette = require('../utils/color-matcher').calcColorStats(mapped);
      const derived = { gridData: mapped.map(row => row.map(cell => cell.isExternal ? -1 : cell.id)), colorPalette };
      const handoff = guard.revisionHandoff({ gridData: derived.gridData, colorPalette: derived.colorPalette,
        brand: detail.brand || 'MARD', colorCount: derived.colorPalette.length, name: detail.name,
        sourceUrl: detail.sourceUrl || detail.originalImageUrl || detail.inputImageUrl || '' });
      handoff.editSourceType = 'AI'; handoff.sourceBoxId = String(boxId);
      handoff.resultKind = beta.RESULT_KIND; handoff.patternKind = 'EXPERIENCE_PATTERN';
      const patternOp = require('../utils/pattern-operation');
      const key = patternOp.stageEditHandoff(handoff);
      if (!key) { this.setData({ betaError: patternOp.EDIT_STORAGE_TIP }); return; }
      if (this.data.betaError === patternOp.EDIT_STORAGE_TIP) this.setData({ betaError: '' });
      patternOp.openStagedEditor(key, 'ai-result');
    },
    onSaveToAlbum() { return this.onSaveImage(); },
    async onSaveImage() {
      if (!this._betaVisible || !session() || session() !== this._betaOwner || this.data.savingToAlbum) return;
      const index = this.data.activeImageTab;
      if (index === 3) return this.onOpenSaveImages();
      if (index > 0 && !this.data.experiencePatternReady) return;
      const url = tabUrl(this.data, index);
      if (!url) { this.setData({ betaError: '当前图片尚未生成，请先刷新图纸' }); return; }
      const epoch = (this._saveEpoch || 0) + 1; this._saveEpoch = epoch;
      let nativeStarted = false;
      const current = () => !this._betaDestroyed && epoch === this._saveEpoch && session() === this._betaOwner
        && (nativeStarted || this._betaVisible);
      this.setData({ savingToAlbum: true, betaError: '' });
      try {
        await require('../utils/save-image').saveImage(url, current, () => { nativeStarted = true; }, index === 1 || index === 2);
        if (current()) wx.showToast({ title: '已保存到相册', icon: 'success' });
      } catch (error) {
        if (current()) this.setData({ betaError: error && error.message === 'OPERATION_CANCELLED'
          ? '保存已取消' : '保存失败，请检查相册权限后重试' });
      } finally {
        if (!this._betaDestroyed && epoch === this._saveEpoch && session() === this._betaOwner) this.setData({ savingToAlbum: false });
      }
    },
    onShareAppMessage() { return { title: 'AI 生成体验版 · 结果仅供参考', path: '/pages/ai-generate/ai-generate' }; }
  });
};
