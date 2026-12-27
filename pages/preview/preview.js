const { indexSavedMaterials, sameIndexedDrawing } = require('../../utils/material-color');
const patternOp = require('../../utils/pattern-operation');
const flow = require('../../utils/flow-pattern-actions');
const { parseGrid, readableMappedGrid, compactDraftPreview } = require('../../utils/flow-library');
const flowNavigation = require('../../utils/flow-navigation');
const protocol = require('../../utils/save-protocol');
// Image URLs, user content and native paths are excluded from production logs.
const diagnostics = { log() {}, warn() {}, error() {} };
const request = require('../../utils/request');
const { getSafeAreaLayout } = require('../../utils/safe-area');
const { drawPatternWithAxes } = require('../../utils/pattern-canvas');
const storage = require('../../utils/storage');
const { ensureProfileComplete } = require('../../utils/profile-guard');
const { generatePatternName } = require('../../utils/name-helper');
const { renderResult, experienceEffectLayout, renderExperienceEffect } = require('../../utils/canvas2d/renderers/resultRenderer');
const { waitCanvas2dReady } = require('../../utils/canvas2d/controller');
const { previewSize, resultExportSize, patternBoardSize } = require('../../utils/canvas2d/size-strategies');
const { showCapacityFullIfNeeded, showRequestErrorToast } = require('../../utils/capacity-toast');
const { getWatermarkConfig } = require('../../utils/watermark-helper');
const analytics = require('../../utils/analytics');

function storedPixels(value) {
  if (typeof value === 'string') return value;
  return Array.isArray(value) ? JSON.stringify(value) : null;
}

function releaseCanvas2dComp(comp) {
  if (!comp) return;
  if (typeof comp.release === 'function') {
    comp.release();
  } else if (typeof comp.resizeWithDpr === 'function') {
    comp.resizeWithDpr(1, 1, 1);
  } else if (typeof comp.resizeSync === 'function') {
    comp.resizeSync(1, 1);
  }
}

Page(patternOp.withOwner({
  data: {
    sourceType: 'BOX',
    sourceTaskId: '',
    privateOriginal: false,
    sourceHistoryId: null,
    boxId: null,
    historyId: null,
    linkedHistoryBoxId: null,
    linkedHistoryOpenError: '',
    draftId: null,
    isSaved: false,
    showNameModal: false,
    patternNameInput: '',
    savingToBox: false,
    navTop: 88,
    loading: true,
    isHydrated: false,
    initialLoading: true,
    loadError: '',
    activeTab: 'result',
    originalUrl: '',
    currentPreviewUrl: '',
    originalPreviewError: false,
    originalPreviewRetrying: false,
    originalPreviewVersion: 0,
    name: '',
    currentSize: 64,
    brandName: 'MARD',
    colorCount: 0,
    gridData: [],
    colorPalette: [],
    totalBeads: 0,
    hasPatternData: false,
    hasResultData: false,
    resultRendered: false,
    renderedPatternUrl: '',
    renderedResultUrl: '',
    previewImageErrors: { result: false, pattern: false },
    previewImageVersions: { result: 0, pattern: 0 },
    canvas2dReadyMap: {},
    savingToAlbum: false,
    isFromBox: true,
    canEnterFocusMode: true,
    // 水印配置
    watermarkConfig: null,
    appName: '',
    isVip: false,
    canCustomizeWatermark: false,
    isAiStyle: false,
    aiStyleTag: 'AI',
    mirrorOn: false,
    mirroredOriginalUrl: '',
  },

  onLoad(options) {
    this.loadWatermarkConfig();
    const layout = getSafeAreaLayout();
    const boxId = options.boxId ? String(options.boxId) : '';
    const historyId = options.historyId ? String(options.historyId) : '';
    const draftId = options.draftId ? String(options.draftId) : '';
    const isAi = options.isAi === '1' || options.isAi === 'true';
    let sourceType = (options.sourceType || '').toUpperCase();
    if (!['BOX', 'HISTORY', 'DRAFT'].includes(sourceType)) {
      if (boxId) sourceType = 'BOX';
      else if (historyId) sourceType = 'HISTORY';
      else if (draftId) sourceType = 'DRAFT';
      else sourceType = 'BOX';
    }
    const mirrorOn = options.mirror === '1' || options.mirror === 'true';
    const isFromBox = sourceType === 'BOX';
    this.setData({ navTop: layout.navTop, sourceType, isFromBox, canEnterFocusMode: false, isAiStyle: isAi, mirrorOn });
    const id = sourceType === 'DRAFT' ? draftId : sourceType === 'HISTORY' ? historyId : boxId;
    if (!protocol.wireId(id)) {
      wx.showToast({ title: '图纸不存在', icon: 'none' });
      this.setData({ loading: false, isHydrated: true, initialLoading: false, loadError: '没有找到这张图纸，请从我的图纸重新打开。' });
      return;
    }
    this.loadDetail(sourceType, id);
  },

  onShow() {
    this._linkedHistoryOpen = null;
    const originalJob = this._previewOriginalRetryJob;
    if (this.data.originalPreviewRetrying && (!originalJob || !this._previewDocumentCurrent(originalJob.document)))
      this.setData({ originalPreviewRetrying: false });
    if (!this.data.isHydrated || this.data.loading || this.data.loadError || !this.data.hasPatternData) return;
    // onHide invalidates unfinished canvas/export callbacks. Resume only the
    // current document; completed local previews remain reusable.
    if (this.data.activeTab === 'result' && this.data.hasResultData && !this.data.renderedResultUrl)
      this._renderResultCanvas2d();
    if (!this.data.renderedPatternUrl) this._generatePatternPreview2d();
  },

  onUnload() {
    ['#resultExport2dComp', '#patternExport2dComp', '#resultCanvas2dComp'].forEach((selector) => {
      releaseCanvas2dComp(this.selectComponent(selector));
    });
    this.setData({
      gridData: [],
      colorPalette: [],
      canvas2dReadyMap: {},
      renderedPatternUrl: '',
      renderedResultUrl: '',
      currentPreviewUrl: '',
      mirroredOriginalUrl: ''
    });
  },

  async loadWatermarkConfig() {
    try {
      const { appName, watermarkConfig } = await getWatermarkConfig();
      
      this.setData({ 
        watermarkConfig: watermarkConfig,
        appName: appName,
        isVip: watermarkConfig.isVip || false,
        canCustomizeWatermark: watermarkConfig.canCustomize || false
      });
      
      diagnostics.log('[preview] 水印和小程序名称配置加载成功', {
        watermarkEnabled: watermarkConfig && watermarkConfig.enabled,
        watermarkText: watermarkConfig && watermarkConfig.text,
        watermarkColor: watermarkConfig && watermarkConfig.color,
        appName: appName,
        isVip: watermarkConfig && watermarkConfig.isVip
      });
    } catch (e) {
      diagnostics.error('[preview] 加载水印配置失败', e);
      // 使用默认配置
      this.setData({
        watermarkConfig: {
          enabled: 1,
          text: '拼豆魔法屋出品',
          fontSize: 24,
          color: 'rgba(100,100,100,0.25)',
          angle: -30,
          spacingXRatio: 0.22,
          spacingYRatio: 0.18,
          opacity: 0.25
        },
        appName: '拼豆魔法屋',
        isVip: false,
        canCustomizeWatermark: false
      });
    }
  },


  loadDetail(sourceType, id) {
    this._detailRequest = { sourceType, id };
    this._linkedHistoryOpen = null;
    this._linkedSourcePixels = null;
    this._compactDraftRevision = null;
    this._flowDefaultName = '';
    const requestOwner = storage.get(storage.KEYS.SESSION_ID, '');
    const epoch = this._detailEpoch = (this._detailEpoch || 0) + 1;
    const current = () => !this._patternDestroyed && requestOwner === storage.get(storage.KEYS.SESSION_ID, '') && epoch === this._detailEpoch;
    this._protocolBoxBaseline = null;
    this._trustedDraftToken = null;
    // A detail retry can return a different revision. The previous grid and its
    // exported images must expire together, even if a local image URL is reused.
    const versions = this.data.previewImageVersions;
    this.setData({
      loading: true, isHydrated: false, loadError: '', flowSaveError: '', linkedHistoryOpenError: '', sourceTaskId: '',
      compactDraftRecovery: false, compactDraftReadOnly: false, privateOriginal: false, sourceHistoryId: null,
      boxId: null, historyId: null, draftId: null, linkedHistoryBoxId: null, isSaved: false, canEnterFocusMode: false,
      hasPatternData: false, hasResultData: false, gridData: [], colorPalette: [], totalBeads: 0,
      resultRendered: false, renderedResultUrl: '', renderedPatternUrl: '',
      originalUrl: '', currentPreviewUrl: '', mirroredOriginalUrl: '', originalPreviewError: false, originalPreviewRetrying: false,
      originalPreviewVersion: this.data.originalPreviewVersion + 1,
      previewImageErrors: { result: false, pattern: false },
      previewImageVersions: { result: versions.result + 1, pattern: versions.pattern + 1 }
    });
    const apiMap = { BOX: '/box/detail/', HISTORY: '/history/detail/', DRAFT: '/draft/detail/' };
    const apiUrl = (apiMap[sourceType] || '/box/detail/') + encodeURIComponent(id);
    this._ownedRequest.get(apiUrl).then((data) => {
      if (!current()) return;
      if (!data) {
        wx.showToast({ title: '图纸不存在', icon: 'none' });
        this.setData({ loading: false, isHydrated: true, initialLoading: false, loadError: '这张图纸已不存在，可返回我的图纸选择其他作品。' });
        return;
      }
      // The original displayed grid and its revision travel together to the editor.
      // Server-side eligibility remains authoritative; there is no save-time GET.
      if (!protocol.wireId(id) || protocol.wireId(data.id) !== String(id)) {
        const label = sourceType === 'DRAFT' ? '草稿' : '图纸';
        this.setData({ loading: false, isHydrated: true, initialLoading: false, loadError: label + '编号不匹配，请从我的图纸重新打开。' });
        return;
      }
      if (sourceType === 'DRAFT') {
        this._trustedDraftToken = protocol.writeToken(data.draftWriteToken);
      }
      if (sourceType === 'BOX' && data.sourceType === 'DRAW'
          && (data.drawingEditable === true || (data.drawingEditable == null && !data.draftId))
          && protocol.decimal(data.drawingRevision, true) && !data.sourceTaskId && !data.sourceBoxId
          && !data.processMeta && !data.snapshotMeta && !data.saveKey && !data.privateSourceKey && !data.privatePreviewKey
          && !data.historyId && !data.focusStartedAt && !Number(data.focusCompletedCells)
          && typeof data.mappedPixelData === 'string') {
        this._protocolBoxBaseline = { id: String(data.id), revision: data.drawingRevision,
          mappedPixelData: data.mappedPixelData, draftId: data.draftId || null };
      }
      const isExperiencePattern = data.resultKind === 'AI_DESIGN_PREVIEW' || data.aiStyle === 'AI_DESIGN_PREVIEW';
      if (isExperiencePattern && !((sourceType === 'BOX' || (sourceType === 'DRAFT' && data.sourceBoxId)) && data.patternKind === 'EXPERIENCE_PATTERN' && data.experiencePatternReady === true)) {
        this.setData({ loading: false, isHydrated: true, initialLoading: false, gridData: [], colorPalette: [], canEnterFocusMode: false });
        if (data.taskId) wx.redirectTo({ url: '/pages/ai-result/ai-result?taskId=' + encodeURIComponent(data.taskId) });
        else this.setData({ loadError: '这条旧记录没有可用的 AI 任务编号，请返回我的图纸查看其他记录。' });
        return;
      }
      const manualRevision = isExperiencePattern && (data.manualRevision === true
        || data.experiencePattern?.sizingMode === 'MANUAL_EDIT' || (sourceType === 'DRAFT' && !!data.sourceBoxId));
      const savedTaskId = sourceType === 'BOX' && isExperiencePattern && typeof data.sourceTaskId === 'string'
        ? data.sourceTaskId.trim() : '';
      let parsedMappedPixelData = [];
      let invalidMappedGrid = false;
      try {
        if (data.mappedPixelData) {
          const rows = typeof data.mappedPixelData === 'string' ? JSON.parse(data.mappedPixelData) : data.mappedPixelData;
          parsedMappedPixelData = Array.isArray(rows) ? parseGrid(rows) : [];
          invalidMappedGrid = rows != null && (!Array.isArray(rows) || rows.length > 0) && !parsedMappedPixelData.length;
        }
      } catch (_) { invalidMappedGrid = true; }
      if (sourceType === 'BOX' && !require('../../utils/pattern-edit-guard').matchesSavedExperienceGrid(data, parsedMappedPixelData)) {
        this._protocolBoxBaseline = null;
        this.setData({ loading: false, isHydrated: true, initialLoading: false, isExperiencePattern, sourceTaskId: savedTaskId,
          loadError: '读取到的网格与已存图纸尺寸不一致，请重新打开图纸。' });
        return;
      }
      if (parsedMappedPixelData.length && !readableMappedGrid(parsedMappedPixelData)) {
        invalidMappedGrid = true;
        parsedMappedPixelData = [];
      }
      let compactDraftRecovery = false;
      let parsedGridData = [], parsedColorPalette = [];
      if (parsedMappedPixelData.length) {
        const derived = this._deriveLegacyFromMapped(parsedMappedPixelData);
        parsedGridData = derived.gridData;
        parsedColorPalette = derived.colorPalette;
      } else if (sourceType === 'DRAFT') {
        // Historical manual drafts store compact grid/palette pairs without
        // mapped material cells. Keep those deep links readable as well.
        const compact = compactDraftPreview(data);
        if (compact) {
          compactDraftRecovery = true;
          this._compactDraftRevision = require('../../utils/pattern-edit-guard').compactDraftRevision(data, compact);
          this._trustedDraftToken = null;
          parsedGridData = compact.gridData;
          parsedColorPalette = compact.colorPalette;
        } else if (data.gridData != null || data.colorPalette != null) {
          invalidMappedGrid = true;
        }
      }
      const linkedHistoryBoxId = sourceType === 'HISTORY' ? protocol.wireId(data.boxId) : null;
      if (invalidMappedGrid && !parsedGridData.length) {
        this._protocolBoxBaseline = null;
        this.setData({ loading: false, isHydrated: true, initialLoading: false, linkedHistoryBoxId,
          isExperiencePattern, sourceTaskId: savedTaskId, loadError: '这张图纸的网格数据不完整，请重新打开。' });
        return;
      }
      const hasPatternData = parsedGridData.length > 0 && parsedColorPalette.length > 0;
      const sourceTaskId = hasPatternData ? savedTaskId : '';
      const recordSourceType = String(data.sourceType || data.source || data.type || '').toUpperCase();
      const aiStyleTag = data.aiStyle || data.style || 'AI';
      const isAiStyle = this.data.isAiStyle || recordSourceType.includes('AI') || !!(data.aiStyle || data.originalImageUrl || data.inputImageUrl);
      const savedPrivateOriginal = sourceType !== 'DRAFT' && data.privateOriginal === true;
      const originalUrl = sourceType === 'DRAFT' ? '' : savedPrivateOriginal ? (data.sourceUrl || '')
        : (data.originalImageUrl || data.inputImageUrl || data.sourceUrl || '');
      const totalBeads = parsedColorPalette.reduce((sum, c) => sum + (c.count || 0), 0);
      const drawingWasUpdated = sourceType === 'BOX' && typeof data.drawingRevision === 'string' && data.drawingRevision !== '0';
      const renderedPatternUrl = compactDraftRecovery || isExperiencePattern || drawingWasUpdated ? '' : (data.renderedPatternUrl || '');
      // A draft can change after its last save to the box. A linked ID by itself
      // cannot establish which drawing the controls would open or rename.
      const returnedBoxId = sourceType === 'BOX' ? String(id) : null;
      const returnedDraftId = sourceType === 'DRAFT' ? String(id) : protocol.wireId(data.draftId);
      const returnedHistoryId = sourceType === 'HISTORY' ? String(id) : null;
      if (parsedMappedPixelData.length) {
        this._linkedSourcePixels = storedPixels(data.mappedPixelData);
      }
      const isSaved = sourceType === 'BOX' || (sourceType !== 'BOX' && !!returnedBoxId);
      const canEnterFocusMode = sourceType === 'BOX' || isSaved;
      let activeTab = 'pattern';
      if (hasPatternData) activeTab = 'result';
      else if (originalUrl && (!isAiStyle || !renderedPatternUrl)) activeTab = 'original';
      // The view and editor use palette indexes. Keep the original serialized cells
      // in the logic layer for revision and linked-record comparisons.
      this.setData({ compactDraftRecovery, compactDraftReadOnly: compactDraftRecovery && !this._compactDraftRevision,
        originalPreviewError: savedPrivateOriginal && !originalUrl,
        privateOriginal: data.privateOriginal === true, originalHistoryId: savedPrivateOriginal && sourceType === 'BOX' ? protocol.wireId(data.historyId) : null,
        sourceHistoryId: protocol.wireId(data.sourceHistoryId), isExperiencePattern, manualRevision, sourceTaskId, sourceBoxId: data.sourceBoxId || null, patternKind: data.patternKind || '', name: data.name || '', sourceUrl: data.sourceUrl || '', originalUrl, currentPreviewUrl: originalUrl, currentSize: data.gridSize || 64, brandName: (data.brand || 'MARD').toUpperCase(), colorCount: data.colorCount || parsedColorPalette.length, gridData: parsedGridData, colorPalette: parsedColorPalette, totalBeads, hasPatternData, hasResultData: hasPatternData, renderedPatternUrl, activeTab, boxId: returnedBoxId, draftId: returnedDraftId, historyId: returnedHistoryId, linkedHistoryBoxId, isSaved, canEnterFocusMode, loading: false, isHydrated: true, initialLoading: hasPatternData ? true : false, isAiStyle, aiStyleTag }, () => { if (hasPatternData && !renderedPatternUrl) setTimeout(() => this._generatePatternPreview2d(), 200); this.ensureMirroredOriginalUrl(); });
      const linked = sourceType !== 'BOX' && this._linkedSourcePixels && protocol.wireId(data.boxId);
      if (linked) {
        this._linkedBoxReadEpoch = epoch;
        this._ownedRequest.get('/box/detail/' + linked).then(box => {
          if (current() && this._linkedBoxReadEpoch === epoch && !this.data.boxId && box
              && protocol.wireId(box.id) === linked && this._savedBoxMatchesPreview(box)) {
            this.setData({ boxId: linked, isSaved: true, canEnterFocusMode: true });
          }
        }).catch(() => {
          // The draft is still usable. An explicit save can confirm it through the trusted source protocol.
        });
      }
    }).catch((err) => {
      if (!current()) {
        if (!this._patternDestroyed && this._patternVisible !== false && requestOwner === this._patternOwner && !storage.get(storage.KEYS.SESSION_ID, '')) this.onShow();
        return;
      }
      const message = (err && err.message) ? err.message : '加载失败';
      wx.showToast({ title: message.length > 8 ? '加载失败' : message, icon: 'none' });
      this.setData({ loading: false, isHydrated: true, initialLoading: false, loadError: '图纸暂时未能加载，请检查网络后重试。' });
    });
  },

  onOpenGenerationRecord() {
    if (!patternOp.current(this) || this._patternVisible === false || this.data.loading || !this.data.isHydrated
        || this.data.sourceType !== 'BOX' || !this.data.isExperiencePattern || !this.data.sourceTaskId) return;
    flowNavigation.open('/pages/ai-result/ai-result?taskId=' + encodeURIComponent(this.data.sourceTaskId));
  },

  onCanvas2dReady(e) {
    const compId = e.currentTarget.id;
    const canvasId = e.detail.canvasId;
    diagnostics.log('[preview][canvas2d] ready', { compId, canvasId, activeTab: this.data.activeTab, hasResultData: this.data.hasResultData, resultRendered: this.data.resultRendered });
    if (compId === 'resultExport2dComp' || compId === 'patternExport2dComp') {
      this.setData({ [`canvas2dReadyMap.${compId}`]: true });
      return;
    }
    this.setData({ [`canvas2dReadyMap.${compId}`]: true });
    if (compId === 'resultCanvas2dComp' && this.data.hasResultData && !this.data.resultRendered) this._renderResultCanvas2d();
  },

  onCanvas2dError(e) {
    const target = e.currentTarget;
    if (!target || target.id !== 'resultCanvas2dComp' || !this._previewDocumentCurrent(this._previewDocument())
        || this.data.activeTab !== 'result' || !this.data.hasResultData || this.data.renderedResultUrl
        || Number(target.dataset && target.dataset.version) !== this.data.previewImageVersions.result) return;
    this._previewResultRenderJob = null;
    this._failPreviewRaster('result');
  },


  onBack() { wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/my-patterns/my-patterns' }) }); },
  onRetryLoad() {
    if (this.data.loading) return;
    const source = this._detailRequest;
    if (source) this.loadDetail(source.sourceType, source.id);
    else flowNavigation.open('/pages/my-patterns/my-patterns');
  },

  onTabChange(e) {
    const tab = e.currentTarget.dataset.tab;
    analytics.track('preview_tab_switch', {
      tab_name: tab,
      pattern_source: this.data.sourceType || ''
    });
    if (tab === 'original') {
      const url = (this.data.mirrorOn && this.data.mirroredOriginalUrl) || this.data.originalUrl || '';
      this.setData({ activeTab: tab, currentPreviewUrl: url });
    } else {
      this.setData({ activeTab: tab, currentPreviewUrl: '' });
    }
    if (this.data.previewImageErrors[tab]) {
      this.onRetryPreviewImage({ currentTarget: { dataset: { kind: tab } } });
      return;
    }
    if (tab === 'result' && this.data.hasResultData && !this.data.resultRendered && !this.data.renderedResultUrl) this._renderResultCanvas2d();
    else if (tab === 'pattern' && this.data.hasPatternData && !this.data.renderedPatternUrl) this._generatePatternPreview2d();
  },

  onPreviewImage() {
    const { activeTab, currentPreviewUrl, renderedPatternUrl, renderedResultUrl, originalUrl, mirrorOn, mirroredOriginalUrl } = this.data;
    if (activeTab === 'original') { const url = (mirrorOn && mirroredOriginalUrl) || currentPreviewUrl || originalUrl; if (!url) return; wx.previewImage({ urls: [url], current: url }); }
    else if (activeTab === 'result' && renderedResultUrl) wx.previewImage({ urls: [renderedResultUrl], current: renderedResultUrl, showmenu: !this.data.isExperiencePattern });
    else if (activeTab === 'pattern' && renderedPatternUrl) wx.previewImage({ urls: [renderedPatternUrl], current: renderedPatternUrl, showmenu: !this.data.isExperiencePattern });
  },

  onOriginalPreviewError(e) {
    if (!this._previewDocumentCurrent(this._previewDocument())) return;
    const { src, version } = (e && e.currentTarget && e.currentTarget.dataset) || {};
    if (!this.data.currentPreviewUrl || src !== this.data.currentPreviewUrl || Number(version) !== this.data.originalPreviewVersion) return;
    this.setData({ originalPreviewError: true, currentPreviewUrl: '' });
  },

  onRetryOriginalPreview() {
    const document = this._previewDocument();
    if (!this._previewDocumentCurrent(document) || this.data.loading || !this.data.isHydrated || !this.data.originalPreviewError) return;
    const type = this.data.sourceType, id = type === 'BOX' ? this.data.boxId : type === 'HISTORY' ? this.data.historyId : '';
    const originalImage = require('../../utils/original-image');
    const source = originalImage.savedSource(this.data);
    if (!source || (!source.original && !source.private)) return;
    const existing = this._previewOriginalRetryJob;
    if (existing && this._previewDocumentCurrent(existing.document)) return existing.promise;
    const original = this.data.originalUrl;
    const current = () => this._previewDocumentCurrent(document) && this.data.sourceType === type
      && (type === 'BOX' ? this.data.boxId : this.data.historyId) === id && this.data.originalUrl === original;
    const job = { document }; this._previewOriginalRetryJob = job;
    this.setData({ originalPreviewRetrying: true });
    // Refresh the authorized URL only. Never replace the retained grid with a
    // potentially newer record while the user is viewing this document.
    job.promise = originalImage.renew(this, source).then(url => {
      if (!current()) return;
      this.setData({ originalUrl: url, currentPreviewUrl: this.data.activeTab === 'original' ? url : '', mirroredOriginalUrl: '', originalPreviewError: false,
        originalPreviewVersion: this.data.originalPreviewVersion + 1 });
      this.ensureMirroredOriginalUrl();
    }).catch(error => {
      if (!current()) return;
      this.setData({ originalPreviewError: true, currentPreviewUrl: '' });
      wx.showToast({ title: error && error.message === 'ORIGINAL_SOURCE_CHANGED'
        ? '原图信息已变化，请重新打开图纸' : '原图暂不可用，请稍后重试', icon: 'none' });
    }).finally(() => {
      if (this._previewOriginalRetryJob === job) this._previewOriginalRetryJob = null;
      if (this._previewDocumentCurrent(document)) this.setData({ originalPreviewRetrying: false });
    });
    return job.promise;
  },

  _setPreviewRaster(kind, file) {
    if (!['result', 'pattern'].includes(kind) || typeof file !== 'string' || !file.trim()) throw new Error('EMPTY_EXPORT');
    this.setData({
      [kind === 'result' ? 'renderedResultUrl' : 'renderedPatternUrl']: file,
      previewImageErrors: { ...this.data.previewImageErrors, [kind]: false },
      previewImageVersions: { ...this.data.previewImageVersions, [kind]: this.data.previewImageVersions[kind] + 1 }
    });
  },

  _failPreviewRaster(kind) {
    this.setData({
      [kind === 'result' ? 'renderedResultUrl' : 'renderedPatternUrl']: '',
      ...(kind === 'result' ? { resultRendered: false } : {}),
      previewImageErrors: { ...this.data.previewImageErrors, [kind]: true },
      initialLoading: false
    });
  },

  onPreviewRasterError(e) {
    if (!this._previewDocumentCurrent(this._previewDocument())) return;
    const { kind, src, version } = (e && e.currentTarget && e.currentTarget.dataset) || {};
    if (!['result', 'pattern'].includes(kind)) return;
    const current = this.data[kind === 'result' ? 'renderedResultUrl' : 'renderedPatternUrl'];
    if (!current || src !== current || Number(version) !== this.data.previewImageVersions[kind]) return;
    // Keep the owned grid; a missing preview file is not a failed saved drawing.
    this._failPreviewRaster(kind);
  },

  onRetryPreviewImage(e) {
    if (!this._previewDocumentCurrent(this._previewDocument()) || this.data.loading || this.data.loadError) return;
    const kind = e && e.currentTarget && e.currentTarget.dataset.kind;
    if (!['result', 'pattern'].includes(kind) || kind !== this.data.activeTab || !this.data.previewImageErrors[kind]) return;
    this.setData({
      previewImageErrors: { ...this.data.previewImageErrors, [kind]: false },
      previewImageVersions: { ...this.data.previewImageVersions, [kind]: this.data.previewImageVersions[kind] + 1 }
    });
    return kind === 'result' ? this._renderResultCanvas2d() : this._generatePatternPreview2d();
  },

  ensureMirroredOriginalUrl() {
    const { originalUrl, mirrorOn } = this.data;
    // A signed GET is immutable. The preview already mirrors via WXSS.
    if (!mirrorOn || !originalUrl || this.data.privateOriginal || /[?#]/.test(originalUrl)) return;
    if (this.data.mirroredOriginalUrl) return;

    if (/^https?:\/\//i.test(originalUrl)) {
      const mirrored = originalUrl + (originalUrl.includes('?') ? '&' : '?') + 'imageMogr2/flip/horizontal';
      this.setData({ mirroredOriginalUrl: mirrored });
      if (this.data.activeTab === 'original') {
        this.setData({ currentPreviewUrl: mirrored });
      }
    }
  },

  _renderResultCanvas2d() {
    if (this.data.previewImageErrors.result) return;
    const document = this._previewDocument();
    if (!this._previewDocumentCurrent(document)) return;
    const existing = this._previewResultRenderJob;
    if (existing && this._previewDocumentCurrent(existing.document)) return existing.promise;
    const { gridData, colorPalette } = this.data;
    diagnostics.log('[preview] _renderResultCanvas2d start', { gridDataLength: gridData.length, colorPaletteLength: colorPalette.length });
    if (!gridData.length || !colorPalette.length) { diagnostics.warn('[preview] _renderResultCanvas2d skip: no data'); return; }
    const job = { document };
    this._previewResultRenderJob = job;
    const current = () => this._previewResultRenderJob === job && this._previewDocumentCurrent(document);
    job.promise = waitCanvas2dReady(this, 'resultCanvas2dComp', { timeout: 5000 }).then(({ comp, ctx, canvas }) => {
      if (!current()) throw new Error('OPERATION_CANCELLED');
      const rect = { width: 1024, height: 1024 };
      const canvasSize = previewSize(rect.width);
      const layout = this.data.isExperiencePattern ? experienceEffectLayout(gridData.length, gridData[0].length) : null;
      const width = layout ? layout.width : canvasSize;
      const height = layout ? layout.height : canvasSize;
      // This bitmap is also saved to the album. Paint directly at its final
      // pixel size so fractional screen DPR cannot blend adjacent bead cells.
      if (typeof comp.resizeWithDpr === 'function') comp.resizeWithDpr(width, height, 1);
      else comp.resizeSync(width, height);
      const payload = { gridData, colorPalette, gridSize: gridData.length };
      if (layout) renderExperienceEffect(ctx, payload, layout);
      else renderResult(ctx, payload, { width, height });
      this.setData({ resultRendered: true, initialLoading: false });
      diagnostics.log('[preview] _renderResultCanvas2d success');
      return comp.exportTempFilePath({ x: 0, y: 0, width, height });
    }).then((tempFilePath) => {
      if (!current()) return;
      if (!tempFilePath) throw new Error('EMPTY_EXPORT');
      this._setPreviewRaster('result', tempFilePath);
      diagnostics.log('[preview] result preview image generated');
    }).catch((err) => {
      if (!current()) return;
      diagnostics.error('[preview] _renderResultCanvas2d failed', err);
      this._failPreviewRaster('result');
      wx.showToast({ title: '效果图暂未生成，请重试', icon: 'none' });
    }).finally(() => {
      if (this._previewResultRenderJob === job) this._previewResultRenderJob = null;
    });
    return job.promise;
  },

  _generatePatternPreview2d() {
    if (this.data.previewImageErrors.pattern) return;
    if (this.data.renderedPatternUrl || !this.data.gridData.length || !this.data.colorPalette.length) return;
    const document = this._previewDocument();
    if (!this._previewDocumentCurrent(document)) return;
    const existing = this._previewPatternRenderJob;
    if (existing && this._previewDocumentCurrent(existing.document)) return existing.promise;
    const job = { document };
    this._previewPatternRenderJob = job;
    job.promise = this.exportFlowImage('codes').then(file => {
      if (this._previewDocumentCurrent(document)) this._setPreviewRaster('pattern', file);
    }).catch(error => {
      if (!this._previewDocumentCurrent(document)) return;
      this._failPreviewRaster('pattern');
      wx.showToast({ title: error && error.code === 'PATTERN_CANVAS_LAYOUT_LIMIT'
        ? '图纸过大，请减小尺寸后重试' : '色号图暂未生成，请重试', icon: 'none' });
    }).finally(() => {
      if (this._previewPatternRenderJob === job) this._previewPatternRenderJob = null;
    });
    return job.promise;
  },

  ...flow.panelMethods(async (page, selected) => ({
    original: page.data.originalUrl,
    effect: selected.includes('effect') ? ((!page.data.isExperiencePattern && page.data.renderedResultUrl) || await page.exportFlowImage('effect')) : '',
    codes: selected.includes('codes') ? ((!page.data.isExperiencePattern && page.data.renderedPatternUrl) || await page.exportFlowImage('codes')) : ''
  }), (page, selected) => {
    const document = page._previewDocument(), original = page.data.originalUrl;
    return () => page._previewDocumentMatches(document)
      && (!selected.includes('original') || page.data.originalUrl === original);
  }),
  _savedBoxMatchesPreview(box) {
    const guard = require('../../utils/pattern-edit-guard');
    if (!guard.matchesSavedExperienceGrid(box)) throw new Error(guard.SAVED_GRID_MISMATCH);
    if (this.data.sourceType === 'BOX' && !this._linkedSourcePixels) return true;
    if (!['BOX', 'DRAFT', 'HISTORY'].includes(this.data.sourceType)) return true;
    if (typeof this._linkedSourcePixels !== 'string') return false;
    if (storedPixels(box.mappedPixelData) === this._linkedSourcePixels) return true;
    // Draft reuse on the server compares the exact stored snapshot.
    if (this.data.sourceType === 'DRAFT') return false;
    const rows = parseGrid(box.mappedPixelData);
    if (!readableMappedGrid(rows)) return false;
    return sameIndexedDrawing(this.data, indexSavedMaterials(rows));
  },
  saveFlowSnapshot(name, api, automaticName) {
    // A late link lookup cannot settle an explicit save, including after a network failure.
    this._linkedBoxReadEpoch = null;
    if (this.data.compactDraftRecovery) throw new Error('当前显示旧草稿的恢复副本，请先编辑并另存。');
    const source = this.data.draftId && this.data.sourceType === 'DRAFT'
      ? { type: 'DRAFT', id: String(this.data.draftId), version: this._trustedDraftToken }
      : this.data.historyId ? { type: 'HISTORY', id: String(this.data.historyId), version: null } : null;
    if (!source) throw new Error('保存来源未确认，请重新打开原件。');
    const document = this._previewDocument(), owner = this._patternOwner;
    const current = () => this._previewDocumentCurrent(document);
    return require('../../utils/trusted-box-save').save(api, owner, source, name, wx, current, automaticName).then(async saved => {
      if (source.type !== 'HISTORY' || !this._linkedSourcePixels || saved.protocolSnapshotMatches === false || !current()) return saved;
      // Another page may already have linked an older box before this save.
      const id = protocol.wireId(saved.boxId || saved.id);
      if (!id) throw new Error('保存结果尚未确认，请重试。');
      this.setData({ linkedHistoryBoxId: id });
      const box = await api.get('/box/detail/' + id);
      if (current() && (!box || protocol.wireId(box.id) !== id || !this._savedBoxMatchesPreview(box))) {
        throw new Error('保存回执关联的图纸与当前历史画稿未能核对。可查看关联图纸，或继续编辑历史画稿。');
      }
      return { ...saved, drawingRevision: box && box.drawingRevision };
    });
  },
  onOpenLinkedHistoryBox() {
    const id = this.data.linkedHistoryBoxId;
    if (!id || this.data.sourceType !== 'HISTORY' || !patternOp.current(this)
        || this._patternVisible === false || this._linkedHistoryOpen) return;
    const opening = { id };
    this._linkedHistoryOpen = opening;
    this.setData({ linkedHistoryOpenError: '' });
    const fail = () => {
      if (this._linkedHistoryOpen !== opening) return;
      this._linkedHistoryOpen = null;
      if (patternOp.current(this) && this._patternVisible !== false && this.data.linkedHistoryBoxId === id) {
        this.setData({ linkedHistoryOpenError: '关联图纸未能打开，请重试，也可返回我的图纸查看。' });
        if (this.data.hasPatternData) wx.showToast({ title: '关联图纸未能打开，请重试', icon: 'none' });
      }
    };
    try {
      flowNavigation.open('/pages/preview/preview?sourceType=BOX&boxId=' + encodeURIComponent(id), { fail });
    } catch (_) { fail(); }
  },
  onSaveToMyPatterns() {
    if (this.data.linkedHistoryBoxId && !this.data.boxId) return this.onOpenLinkedHistoryBox();
    const document = this._previewDocument();
    return flow.saveAndAct(this, 'save', (name, api, automaticName) => this.saveFlowSnapshot(name, api, automaticName), () => this._previewDocumentCurrent(document));
  },
  onPrimaryPatternAction() {
    if (this._detailRequest && this.data.sourceType === 'BOX' && !this.data.boxId) return this.onRetryLoad();
    if (this.data.compactDraftRecovery) return this.handleToggleEditMode();
    return this.data.boxId ? this.onEnterFocusMode() : this.onSaveToMyPatterns();
  },
  onConfirmSavePattern() { return this.onSaveToMyPatterns(); },
  onNameInput(e) { this.setData({ patternNameInput: e.detail.value || '' }); },
  onCloseNameModal() { this.setData({ showNameModal: false }); },
  onEnterFocusMode() {
    if (this._detailRequest && this.data.sourceType === 'BOX' && !this.data.boxId) return this.onRetryLoad();
    if (this.data.linkedHistoryBoxId && !this.data.boxId) return this.onOpenLinkedHistoryBox();
    const document = this._previewDocument();
    return flow.saveAndAct(this, 'focus', (name, api, automaticName) => this.saveFlowSnapshot(name, api, automaticName), () => this._previewDocumentCurrent(document));
  },
  _showCapacityFullIfNeeded(result) { showCapacityFullIfNeeded(result, { type: 'box' }); },

  _previewDocument() {
    return { owner: this._patternOwner, epoch: this._patternEpoch, detail: this._detailEpoch,
      grid: this.data.gridData, palette: this.data.colorPalette, size: this.data.currentSize, mirror: this.data.mirrorOn };
  },
  _previewDocumentCurrent(doc) {
    return patternOp.current(this) && this._patternVisible !== false && doc.owner === this._patternOwner
      && doc.epoch === this._patternEpoch && this._previewDocumentMatches(doc);
  },
  _previewDocumentMatches(doc) {
    return doc.detail === this._detailEpoch
      && doc.grid === this.data.gridData && doc.palette === this.data.colorPalette
      && doc.size === this.data.currentSize && doc.mirror === this.data.mirrorOn;
  },
  exportFlowImage(kind) {
    const document = this._previewDocument();
    if (!this._previewExportJobs) this._previewExportJobs = new Map();
    const existing = this._previewExportJobs.get(kind);
    if (existing && this._previewDocumentCurrent(existing.document)) return existing.promise;
    const job = { document };
    const tail = this._previewExportTail || Promise.resolve();
    job.promise = tail.catch(() => {}).then(() => this._performPreviewExport(kind, document)).finally(() => {
      if (this._previewExportJobs.get(kind) === job) this._previewExportJobs.delete(kind);
    });
    this._previewExportTail = job.promise.catch(() => {});
    this._previewExportJobs.set(kind, job);
    return job.promise;
  },
  async _performPreviewExport(kind, document) {
    const check = () => {
      if (!this._previewDocumentCurrent(document)) {
        const error = new Error('OPERATION_CANCELLED'); error.code = 'OPERATION_CANCELLED'; throw error;
      }
    };
    check();
    const id = kind === 'effect' ? 'resultExport2dComp' : 'patternExport2dComp';
    let comp;
    try {
      const ready = await waitCanvas2dReady(this, id, { timeout: 5000 }); comp = ready.comp; const ctx = ready.ctx;
      check();
      let width = resultExportSize(document.size), height = width;
      const resize = (w,h) => typeof comp.resizeWithDpr === 'function' ? comp.resizeWithDpr(w,h,1) : comp.resizeSync(w,h);
      if (kind === 'effect') {
        const payload = { gridData: document.grid, colorPalette: document.palette, gridSize: document.size };
        const layout = this.data.isExperiencePattern ? experienceEffectLayout(document.grid.length, document.grid[0].length) : null;
        if (layout) { width = layout.width; height = layout.height; }
        resize(width,height);
        if (layout) renderExperienceEffect(ctx,payload,layout); else renderResult(ctx,payload,{width,height});
      } else {
        const latest = await getWatermarkConfig(); check();
        const options = { maxCanvasSize: 4096, appName: latest.appName || this.data.appName,
          watermark: latest.watermarkConfig || this.data.watermarkConfig, aiGenerated: this.data.isExperiencePattern === true };
        const board = patternBoardSize(document.grid.length, document.grid[0].length);
        const layout = drawPatternWithAxes(ctx,document.grid,document.palette,document.size,board,options);
        width=layout.totalWidth; height=layout.totalHeight; resize(width,height);
        drawPatternWithAxes(ctx,document.grid,document.palette,document.size,board,options);
      }
      check();
      const file = await comp.exportTempFilePath({ x:0,y:0,width,height }); check();
      if (!file) throw new Error('EMPTY_EXPORT');
      return file;
    } finally { releaseCanvas2dComp(comp); }
  },

  handleToggleEditMode() {
    const { gridData, colorPalette, currentSize, brandName, colorCount, sourceType, draftId, boxId, name } = this.data;
    if (!gridData || !gridData.length) { wx.showToast({ title: '暂无可编辑图纸', icon: 'none' }); return; }

    if (!colorPalette || !colorPalette.length) {
      wx.showToast({ title: '图纸数据不完整', icon: 'none' });
      return;
    }
    const editGuard = require('../../utils/pattern-edit-guard');
    if (!editGuard.dimensions(gridData)) { wx.showToast({ title: editGuard.INVALID_GRID_TIP, icon: 'none' }); return; }

    analytics.track('preview_edit_click', {
      pattern_source: sourceType || '',
      pattern_id: boxId || draftId || ''
    });
    if (this.data.compactDraftRecovery && !this._compactDraftRevision) {
      wx.showToast({ title: '恢复副本的来源不完整，请导出并核对原草稿。', icon: 'none' }); return;
    }
    const editHandoff = this._compactDraftRevision || editGuard.revisionHandoff({
      gridSize: currentSize,
      gridData,
      colorPalette,
      brand: brandName || 'MARD',
      colorCount: colorCount || 0,
      editSourceType: sourceType,
      draftId: draftId || null,
      boxId: boxId || null,
      sourceUrl: this.data.sourceUrl || this.data.originalUrl || this.data.currentPreviewUrl || '',
      name: name || ''
    });
    if (this._protocolBoxBaseline && String(boxId) === this._protocolBoxBaseline.id) {
      Object.assign(editHandoff, { editSourceType: 'DRAW', isEditRevision: false,
        boxId: this._protocolBoxBaseline.id, draftId: this._protocolBoxBaseline.draftId,
        drawingRevision: this._protocolBoxBaseline.revision,
        rawMappedPixelData: this._protocolBoxBaseline.mappedPixelData, name: name || '拼豆图纸' });
    }
    if (this.data.privateOriginal && !this.data.compactDraftRecovery) {
      Object.assign(editHandoff, {
        editSourceType: 'DIRECT_IMAGE', sourceUrl: '',
        historyId: sourceType === 'HISTORY' ? protocol.wireId(this.data.historyId) : this.data.sourceHistoryId,
        sourceBoxId: sourceType === 'BOX' ? protocol.wireId(boxId) : protocol.wireId(this.data.sourceBoxId)
      });
      if (sourceType === 'DRAFT') {
        editHandoff.draftId = protocol.wireId(draftId);
        editHandoff.draftWriteToken = this._trustedDraftToken;
        editHandoff.boxId = boxId;
        editHandoff.name = name;
      }
    }
    if (!this.data.compactDraftRecovery && this.data.isExperiencePattern) {
      editHandoff.editSourceType = 'AI';
      editHandoff.sourceBoxId = this.data.sourceBoxId || boxId;
      editHandoff.resultKind = 'AI_DESIGN_PREVIEW'; editHandoff.patternKind = 'EXPERIENCE_PATTERN';
    }
    const storageKey = patternOp.stageEditHandoff(editHandoff);
    if (!storageKey) { wx.showToast({ title: patternOp.EDIT_STORAGE_TIP, icon: 'none' }); return; }
    patternOp.openStagedEditor(storageKey, 'preview');
  },

  onSaveImage() {
    if (this.data.savingToAlbum) return;
    this._patternAlbumEpoch = this._patternEpoch;
    const { activeTab, renderedPatternUrl, renderedResultUrl, originalUrl, currentPreviewUrl, mirrorOn, mirroredOriginalUrl } = this.data;
    if (this.data.isExperiencePattern && activeTab !== 'original') {
      return this._savePreviewExport(activeTab === 'pattern' ? 'codes' : 'effect');
    }
    if (activeTab === 'pattern') { if (renderedPatternUrl) { this.setData({ savingToAlbum: true }); this._saveToAlbum(renderedPatternUrl); } else this._exportPatternWith2d(); return; }
    if (activeTab === 'result') { if (renderedResultUrl) { this.setData({ savingToAlbum: true }); this._saveToAlbum(renderedResultUrl); } else this._exportResultWith2d(); return; }
    const url = (mirrorOn && mirroredOriginalUrl) || currentPreviewUrl || originalUrl;
    if (!url) { wx.showToast({ title: '暂无图片', icon: 'none' }); return; }
    this.setData({ savingToAlbum: true });
    return this._saveToAlbum(url);
  },

  _exportResultWith2d() { return this._savePreviewExport('effect'); },
  _exportPatternWith2d() { return this._savePreviewExport('codes'); },
  _savePreviewExport(kind) {
    if (this._previewAlbumFlight) return;
    const document = this._previewDocument(), flight = this._previewAlbumFlight = {};
    this.setData({ savingToAlbum: true });
    return this.exportFlowImage(kind).then(file => {
      if (!this._previewDocumentCurrent(document)) return;
      this._setPreviewRaster(kind === 'effect' ? 'result' : 'pattern', file);
      return this._saveToAlbum(file, this.data.isExperiencePattern === true);
    }).catch(error => {
      if (this._previewDocumentCurrent(document)) wx.showToast({ title: error && error.code === 'PATTERN_CANVAS_LAYOUT_LIMIT'
        ? '图纸过大，请减小尺寸后重试' : '保存失败，请重试', icon: 'none' });
    }).finally(() => {
      if (this._previewAlbumFlight === flight) this._previewAlbumFlight = null;
      if (patternOp.current(this)) this.setData({ savingToAlbum: false });
    });
  },

  _saveToAlbum(filePath, aiGenerated = false) {
    return patternOp.saveAlbum(this, filePath, aiGenerated);
  },

  noop() {},

  _deriveLegacyFromMapped(mappedPixelData) {
    return indexSavedMaterials(mappedPixelData);
  },
}));
