const { indexSavedMaterials } = require('../../utils/material-color');
const { readableMappedGrid } = require('../../utils/flow-library');
const { wireId } = require('../../utils/save-protocol');
const patternOp = require('../../utils/pattern-operation');
const flow = require('../../utils/flow-pattern-actions');
const flowNavigation = require('../../utils/flow-navigation');
// Image URLs, user content and native paths are excluded from production logs.
const diagnostics = { log() {}, warn() {}, error() {} };
const request = require('../../utils/request');
const { ensureProfileComplete } = require('../../utils/profile-guard');
const { getSafeAreaLayout } = require('../../utils/safe-area');
const storage = require('../../utils/storage');
const { drawPatternWithAxes } = require('../../utils/pattern-canvas');
const colorMatcher = require('../../utils/color-matcher');
const { renderResult } = require('../../utils/canvas2d/renderers/resultRenderer');
const { waitCanvas2dReady } = require('../../utils/canvas2d/controller');
const { init2dCanvas, resize2dCanvas } = require('../../utils/canvas2d/core');
const { exportCanvasToTempFilePath } = require('../../utils/canvas2d/export');
const { previewSize, patternBoardSize, resultExportSize, previewExportSize } = require('../../utils/canvas2d/size-strategies');
const { isTempPath, getPathType } = require('../../utils/path-helper');
const { generatePatternName } = require('../../utils/name-helper');
const { getWatermarkConfig } = require('../../utils/watermark-helper');
const { showCapacityFullIfNeeded, showRequestErrorToast } = require('../../utils/capacity-toast');
const analytics = require('../../utils/analytics');
const appConfig = require('../../utils/config');

const PATTERN_EXPORT_MODE = '2d'; // 可选: 'legacy' | '2d'

// Canvas 2D 缓存
const canvasCache = {};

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

// 获取 Canvas 2D 实例的辅助函数
async function getCanvas2d(pageInstance, canvasId, width, height) {
  const targetWidth = Math.max(1, Math.floor(Number(width) || 1));
  const targetHeight = Math.max(1, Math.floor(Number(height) || 1));
  if (canvasCache[canvasId]) {
    const cached = canvasCache[canvasId];
    if (cached.width !== targetWidth || cached.height !== targetHeight) {
      resize2dCanvas({ canvas: cached.canvas, ctx: cached.ctx, width: targetWidth, height: targetHeight, dpr: cached.dpr });
      cached.width = targetWidth;
      cached.height = targetHeight;
    }
    return canvasCache[canvasId];
  }

  const { canvas, ctx, dpr } = await init2dCanvas(pageInstance, '#' + canvasId);
  resize2dCanvas({ canvas, ctx, width: targetWidth, height: targetHeight, dpr });

  const result = { canvas, ctx, dpr, width: targetWidth, height: targetHeight };
  canvasCache[canvasId] = result;
  return result;
}

Page(patternOp.withOwner({
  data: {
    // 旧参数（兼容）
    taskId: null,
    originalUrl: '',
    originalPreviewError: false,
    originalPreviewVersion: 0,
    originalPreviewRetrying: false,
    resultUrl: '',
    patternUrl: '',
    colorStats: [],
    // 新参数
    boxId: null,
    historyId: null,
    sourceType: '', // BOX, HISTORY, LOCAL, AI, DRAW, EDIT
    // 核心数据
    gridSize: 64,
    mappedPixelData: [],
    gridData: [],
    colorPalette: [],
    totalBeads: 0,
    // 效果图数据
    rgbData: [],
    rgbWidth: 0,
    rgbHeight: 0,
    // UI状态
    activeTab: 'original',
    mirrorOn: false,
    mirroredOriginalUrl: '',
    warmedOriginalUrl: '',
    saving: false,
    isSaved: false,
    currentPreviewUrl: '',
    savingToAlbum: false, // 保存至相册按钮加载状态
    savingToBox: false,
    currentSize: 64,
    brandName: 'MARD',
    colorCount: 0,
    navTop: 88,
    showNameModal: false,
    patternNameInput: '',
    hasPatternData: false,
    // 水印配置
    watermarkConfig: null,
    appName: '', // 小程序名称（显示在色号图顶部）
    isVip: false, // 是否VIP
    canCustomizeWatermark: false, // 是否可以自定义水印
    renderedPatternUrl: '', // 预渲染的色号图URL
    renderedResultUrl: '', // 预渲染的效果图URL
    // 加载状态
    isHydrated: false, // 页面核心数据是否已就绪（就绪前不渲染内容区，避免空态闪烁）
    hasRgbData: false,
    resultRendered: false, // 效果图是否已渲染
    patternRendered: false, // 色号图是否已渲染

    // 2D Canvas
    canvas2dReadyMap: {},
    resultRasterDocument: 0,
    rasterState: { result: '', pattern: '' },
    rasterVersions: { result: 0, pattern: 0 },

    // 结果页内置生成遮罩
    showGeneratingOverlay: false,
    generatingLoadingText: '正在处理...',
    generatingTimeout: false,
    generatingMode: '',
    resultInitialLoading: false,
  },

  onLoad(options) {
    this._resultSaveProtocolIdentity = null;
    this._resultSaveRouteIdentity = options && (options.resultToken || options.storageKey) || '';
    diagnostics.log('=== result.js onLoad ===');
    diagnostics.log('options:', options);
    diagnostics.log('[result] onLoad route flags', {
      fromGlobal: options && options.fromGlobal,
      fromPatternBox: options && options.fromPatternBox,
      boxId: options && options.boxId,
      historyId: options && options.historyId,
      draftId: options && options.draftId,
      hasRenderedPatternParam: !!(options && options.renderedPatternUrl),
      hasRenderedResultParam: !!(options && options.renderedResultUrl)
    });
    this._resultRenderInFlight = false;
    this.loadWatermarkConfig();
    
    const layout = getSafeAreaLayout();
    this.setData({ navTop: layout.navTop });

    const generateNow = String((options && options.generateNow) || '0') === '1';
    const fromPatternBox = String((options && options.fromPatternBox) || '0') === '1';
    if (fromPatternBox) {
      this.setData({
        resultInitialLoading: true,
        generatingLoadingText: '正在打开图纸...',
        isHydrated: false,
      });
    }
    const mode = String((options && options.mode) || '').toLowerCase();
    if (appConfig.USE_STABLE_PATTERN_V1 && generateNow && mode === 'ai') {
      this.setData({ isHydrated: true, resultInitialLoading: false, stableConversionError: '请从 AI 生成体验版入口查看自己的任务。' });
      return;
    }
    if (generateNow && (mode === 'ai' || mode === 'image')) {
      this.startGenerateFlow(options);
      return;
    }

    const {
      taskId, originalUrl, resultUrl, patternUrl, colorStats,
      gridSize, brand, colorCount,
      boxId, historyId, draftId, sourceType,
      gridData, colorPalette, rgbData,
      renderedPatternUrl, renderedResultUrl,  // 预渲染好的图片
      storageKey,  // 从本地存储读取的 key
      fromGlobal,
      resultToken,
      mirrorOn: mirrorOnOption
    } = options;

    // Stable V1 never consumes an unowned global cache or private image URLs
    // supplied by an old result link. Saved entries are re-authorized by ID.
    if (appConfig.USE_STABLE_PATTERN_V1) {
      if (boxId || historyId || draftId) {
        this.loadDataFromServer(boxId, historyId, draftId, options, '', '', '', '');
      } else {
        this.setData({ isHydrated: true, resultInitialLoading: false, stableConversionError: '图纸链接已失效，请从自己的记录重新打开。' });
      }
      return;
    }

    // 保存预渲染图片到 data
    const preRenderedPattern = renderedPatternUrl ? decodeURIComponent(renderedPatternUrl) : '';
    const preRenderedResult = renderedResultUrl ? decodeURIComponent(renderedResultUrl) : '';
    
    // 保存从 URL 传递的参数（用于沉浸模式）
    const urlOriginalUrl = originalUrl ? decodeURIComponent(originalUrl) : '';
    const urlColorStats = colorStats ? decodeURIComponent(colorStats) : '';
    const mirrorOn = String(mirrorOnOption || '0') === '1';
    const routeResultToken = resultToken ? decodeURIComponent(resultToken) : '';
    this._routeResultToken = routeResultToken;

    // 优先读取全局内存数据（generating 已经准备好的完整结果）
    const app = getApp();
    const globalMap = app && app.globalData ? (app.globalData.resultDataMap || {}) : {};
    const mapDataByToken = routeResultToken ? globalMap[routeResultToken] : null;
    let storedResult = null;
    if (routeResultToken && !mapDataByToken) {
      try {
        storedResult = storage.getJSON('resultData:' + routeResultToken, null);
      } catch (e) {
        storedResult = null;
      }
    }
    const pendingData = app && app.globalData ? app.globalData.pendingResultData : null;
    const pendingResultToken = pendingData && pendingData.resultToken ? String(pendingData.resultToken) : '';
    const pendingTokenMatched = !!(routeResultToken && pendingResultToken && pendingResultToken === routeResultToken);
    const globalData = mapDataByToken || storedResult || (pendingTokenMatched ? pendingData : null);
    const globalResultToken = globalData && globalData.resultToken ? String(globalData.resultToken) : '';
    const canUseGlobalData = !!globalData && patternOp.currentHandoff(routeResultToken || globalResultToken) && (
      (routeResultToken && globalResultToken && globalResultToken === routeResultToken) ||
      (!routeResultToken && !!fromGlobal) ||
      (!routeResultToken && historyId && globalData.historyId && String(globalData.historyId) === String(historyId)) ||
      (!routeResultToken && boxId && globalData.boxId && String(globalData.boxId) === String(boxId)) ||
      (!routeResultToken && draftId && globalData.draftId && String(globalData.draftId) === String(draftId))
    );

    // 从 generating 过来且内存数据可用：直接加载完整数据，不先进入任何过渡态
    if (canUseGlobalData) {
      if (globalData.mirrorOn === undefined) {
        globalData.mirrorOn = mirrorOn;
      }
      diagnostics.log('[result] load from global memory branch', {
        fromGlobal: !!fromGlobal,
        hasRoute: !!routeResultToken,
        hasGlobal: !!globalResultToken,
        routeHistoryId: historyId || null,
        globalHistoryId: globalData.historyId || null,
        hasRenderedPatternUrl: !!globalData.renderedPatternUrl,
        hasRenderedResultUrl: !!globalData.renderedResultUrl,
        hasMappedData: !!(globalData.mappedPixelData && globalData.mappedPixelData.length)
      });
      this.loadDataFromMemory(globalData);
      if (routeResultToken && app && app.globalData) {
        if (!app.globalData.resultDataMap) app.globalData.resultDataMap = {};
        app.globalData.resultDataMap[routeResultToken] = globalData;
      }
      return;
    }

    // 带 resultToken 的请求必须命中同 token 的内存数据；未命中时轮询等待，减少跳转瞬间的竞态
    if (routeResultToken && !canUseGlobalData) {
      diagnostics.warn('[result] resultToken provided but no in-memory match, start waiting', {
        hasRoute: !!routeResultToken,
        fromGlobal: !!fromGlobal,
        historyId: historyId || null
      });
      this.setData({ mirrorOn, isHydrated: false });
      this._waitResultDataByToken(routeResultToken, 3200, 40)
        .then((retryData) => {
          if (retryData) {
            if (retryData.mirrorOn === undefined) retryData.mirrorOn = mirrorOn;
            this.loadDataFromMemory(retryData);
            return;
          }

          if (boxId || historyId || draftId) {
            this.loadDataFromServer(boxId, historyId, draftId, options, preRenderedPattern, preRenderedResult, urlOriginalUrl, urlColorStats);
          } else {
            this.loadDataFromUrl(options);
          }
        });
      return;
    }

    // 非 generating 直出路径才进入未就绪态
    this.setData({ mirrorOn, isHydrated: false });

    // 如果有 boxId, historyId 或 draftId，调用接口获取完整数据
    if (boxId || historyId || draftId) {
      diagnostics.log('[result] load from server branch', { boxId, historyId, draftId });
      this.loadDataFromServer(boxId, historyId, draftId, options, preRenderedPattern, preRenderedResult, urlOriginalUrl, urlColorStats);
      return;
    }

    // 否则使用 URL 参数中的数据（生成页面跳转过来的情况）
    diagnostics.log('[result] load from url branch');
    this.loadDataFromUrl(options);
  },

  onShow() {
    if (this.data.originalPreviewRetrying && !this._resultOriginalRetry?.current()) {
      this.setData({ originalPreviewRetrying: false });
    }
    if (this._pendingSavedResultRoute) this._openSavedResultRoute(this._pendingSavedResultRoute);
    if (this.data.isHydrated && this.data.activeTab === 'result'
        && !this.data.resultRendered && !this.data.renderedResultUrl) {
      this._ensureResultCanvasReady();
    }
  },

  _waitResultDataByToken(resultToken, maxWaitMs = 3200, stepMs = 40) {
    const isUsableResultData = (data) => {
      if (!data || typeof data !== 'object') return false;
      const hasMapped = Array.isArray(data.mappedPixelData) && data.mappedPixelData.length > 0;
      const hasLegacy = Array.isArray(data.gridData) && data.gridData.length > 0;
      const hasRendered = !!(data.renderedPatternUrl || data.renderedResultUrl);
      return hasMapped || hasLegacy || hasRendered;
    };

    const readByToken = () => {
      if (!patternOp.current(this) || !patternOp.currentHandoff(resultToken)) return null;
      const app = getApp();
      const map = app && app.globalData ? (app.globalData.resultDataMap || {}) : {};
      const mapData = map[resultToken];
      if (isUsableResultData(mapData)) return mapData;

      try {
        const storageData = storage.getJSON('resultData:' + resultToken, null);
        if (isUsableResultData(storageData)) return storageData;
      } catch (e) {}

      const pending = app && app.globalData ? app.globalData.pendingResultData : null;
      const pendingToken = pending && pending.resultToken ? String(pending.resultToken) : '';
      if (pendingToken === resultToken && isUsableResultData(pending)) {
        return pending;
      }

      return null;
    };

    return new Promise((resolve) => {
      const direct = readByToken();
      if (direct) {
        resolve(direct);
        return;
      }

      let elapsed = 0;
      const timer = setInterval(() => {
        elapsed += stepMs;
        const data = readByToken();
        if (data) {
          clearInterval(timer);
          resolve(data);
          return;
        }
        if (elapsed >= maxWaitMs) {
          clearInterval(timer);
          resolve(null);
        }
      }, stepMs);
    });
  },

  _applyResultData(payload) {
    const {
      meta = {},
      core = {},
      ui = {},
      render = {}
    } = payload || {};

    this._invalidateResultExports();
    this._cancelOriginalPrefetch();

    diagnostics.log('[result] _applyResultData 开始', {
      'ui.originalUrl': ui.originalUrl,
      'ui.originalUrl.length': ui.originalUrl ? ui.originalUrl.length : 0,
      'ui.currentPreviewUrl': ui.currentPreviewUrl,
      'ui.currentPreviewUrl.length': ui.currentPreviewUrl ? ui.currentPreviewUrl.length : 0
    });

    const hasPatternData = !!core.hasPatternData;
    const hasMappedData = !!core.hasMappedData;
    const hasRgbData = !!core.hasRgbData;
    const hasAnyPattern = hasPatternData || hasMappedData;

    const needsResultRender = hasRgbData && !ui.renderedResultUrl;
    const needsPatternRender = hasAnyPattern && !ui.renderedPatternUrl;
    const keepGeneratingOverlay = !!this._holdOverlayUntilRendered && (needsResultRender || needsPatternRender);
    this._overlayWaitForResult = keepGeneratingOverlay && needsResultRender;
    this._overlayWaitForPattern = keepGeneratingOverlay && needsPatternRender;
    if (!keepGeneratingOverlay) {
      this._holdOverlayUntilRendered = false;
    }

    const confirmedBoxId = wireId(meta.boxId);
    this.setData({
      resultRasterDocument: this._resultDocumentRevision,
      rasterState: { result: '', pattern: '' },
      rasterVersions: { result: 0, pattern: 0 },
      boxId: confirmedBoxId,
      historyId: wireId(meta.historyId),
      privateOriginal: meta.privateOriginal === true,
      sourceHistoryId: wireId(meta.sourceHistoryId),
      originalPreviewError: !!meta.privateOriginal && !ui.originalUrl,
      originalPreviewVersion: 0, originalPreviewRetrying: false, mirroredOriginalUrl: '',
      draftId: wireId(meta.draftId),
      sourceType: meta.sourceType || 'LOCAL',
      isSaved: !!confirmedBoxId,
      mirrorOn: !!meta.mirrorOn,

      gridSize: core.gridSize,
      mappedPixelData: core.mappedPixelData,
      gridData: core.gridData,
      colorPalette: core.colorPalette,
      colorStats: core.colorStats,
      rgbData: core.rgbData,
      colorCount: core.colorCount,
      totalBeads: core.totalBeads,
      hasPatternData: hasAnyPattern,
      hasRgbData,

      originalUrl: ui.originalUrl || '',
      warmedOriginalUrl: '',
      currentPreviewUrl: ui.currentPreviewUrl || '',
      activeTab: ui.activeTab || 'original',
      currentSize: ui.currentSize || core.gridSize,
      brandName: ui.brandName || 'MARD',
      renderedPatternUrl: ui.renderedPatternUrl || '',
      renderedResultUrl: ui.renderedResultUrl || '',
      resultRendered: !!ui.resultRendered,
      patternRendered: !!ui.patternRendered,

      isHydrated: true,
      resultInitialLoading: false,
      showGeneratingOverlay: keepGeneratingOverlay,
      generatingTimeout: keepGeneratingOverlay ? this.data.generatingTimeout : false,
    });

    // 验证 setData 后 this.data.originalUrl 是否被正确设置
    diagnostics.log('[result] _applyResultData - 验证 setData 后的 originalUrl:', {
      'this.data.originalUrl': this.data.originalUrl,
      'this.data.originalUrl.length': this.data.originalUrl ? this.data.originalUrl.length : 0,
      'ui.originalUrl': ui.originalUrl,
      'ui.originalUrl.length': ui.originalUrl ? ui.originalUrl.length : 0,
      '是否一致': this.data.originalUrl === ui.originalUrl
    });

    if (keepGeneratingOverlay) {
      this._holdOverlayUntilRendered = false;
      setTimeout(() => {
        if (this.data.showGeneratingOverlay) {
          this._finishGeneratingOverlay();
        }
      }, 120);
    }

    if (render.autoRender) {
      this._pendingRenderCount = (hasRgbData ? 1 : 0) + (hasAnyPattern ? 1 : 0);
      diagnostics.log('[result][overlay] autoRender pending init', {
        pending: this._pendingRenderCount,
        hasRgbData,
        hasAnyPattern,
        keepOverlay: keepGeneratingOverlay
      });
      setTimeout(() => {
        if (hasRgbData) this._ensureResultCanvasReady(!!render.forceRender);
      }, render.delay || 80);
    } else {
      this._pendingRenderCount = 0;
      diagnostics.log('[result][overlay] no autoRender, pending reset to 0');
    }

    this._warmOriginalImage(ui.originalUrl || '');
    if (meta.mirrorOn && ui.originalUrl && !meta.privateOriginal) {
      // ui.originalUrl 已经是上传到 COS 的镜像后图片（干净 URL，无 imageMogr2 参数）
      const update = { mirroredOriginalUrl: ui.originalUrl };
      if (this.data.activeTab === 'original') {
        update.currentPreviewUrl = ui.originalUrl;
      }
      this.setData(update);
    }
    if (render.generatePatternPreview && hasAnyPattern) {
      setTimeout(() => this.generatePatternPreviewImage(true), render.previewDelay || 80);
    }
  },

  _cancelOriginalPrefetch() {
    const previous = this._originalPrefetch;
    // Invalidate before abort: native abort may synchronously call complete.
    this._originalPrefetch = null;
    if (previous && previous.task && previous.task.abort) {
      try { previous.task.abort(); } catch (_) {}
    }
  },

  _warmOriginalImage(url) {
    if (!url || typeof url !== 'string' || url !== this.data.originalUrl || !patternOp.current(this)) return;
    if (this.data.warmedOriginalUrl || this._originalPrefetch) return;

    if (!/^https?:\/\//i.test(url)) {
      this.setData({ warmedOriginalUrl: url });
      return;
    }

    const pending = { task: null };
    this._originalPrefetch = pending;
    const current = () => this._originalPrefetch === pending
      && patternOp.current(this) && this.data.originalUrl === url;
    const finish = () => { if (this._originalPrefetch === pending) this._originalPrefetch = null; };
    try {
      pending.task = wx.downloadFile({
        url,
        timeout: 15000,
        success: (res) => {
          if (current() && res && res.statusCode === 200 && res.tempFilePath) {
            this.setData({ warmedOriginalUrl: res.tempFilePath });
          }
        },
        complete: finish
      });
    } catch (_) {
      // Prefetch is optional; the remote original remains available to preview.
      finish();
    }
  },

  loadDataFromMemory(data) {
    this._savedResultLoad = null;
    this._pendingSavedResultRoute = null;
    this._traceFlow('loadDataFromMemory:start', {
      hasData: !!data,
      hasMapped: !!(data && data.mappedPixelData && data.mappedPixelData.length),
      hasGrid: !!(data && data.gridData && data.gridData.length),
      hasPalette: !!(data && data.colorPalette && data.colorPalette.length),
      hasRgb: !!(data && data.rgbData && data.rgbData.length)
    });
    diagnostics.log('[result] loadDataFromMemory 开始', {
      hasData: !!data,
      'originalUrl': data && data.originalUrl,
      'originalUrl.length': data && data.originalUrl ? data.originalUrl.length : 0,
      'sourceUrl': data && data.sourceUrl,
      'sourceUrl.length': data && data.sourceUrl ? data.sourceUrl.length : 0
    });

    if (!data) {
      this.setData({ isHydrated: true });
      wx.showToast({ title: '数据加载失败', icon: 'none' });
      return;
    }

    const parsedMappedPixelData = data.mappedPixelData || [];
    let parsedGridData = data.gridData || [];
    let parsedColorPalette = data.colorPalette || [];
    let parsedRgbData = data.rgbData || [];

    if (parsedMappedPixelData.length && (!parsedGridData.length || !parsedColorPalette.length)) {
      const derived = this._deriveLegacyFromMapped(parsedMappedPixelData);
      parsedGridData = derived.gridData;
      parsedColorPalette = derived.colorPalette;
      parsedRgbData = derived.rgbData;
    }

    const gridSize = data.gridSize || 64;
    const hasPatternData = parsedGridData.length > 0 && parsedColorPalette.length > 0;
    const hasMappedData = parsedMappedPixelData.length > 0;
    const hasRgbData = parsedRgbData.length > 0;
    const totalBeads = parsedColorPalette.reduce((a, c) => a + (c.count || 0), 0);

    let activeTab = 'original';
    if (hasRgbData) activeTab = 'result';
    else if (hasPatternData || hasMappedData) activeTab = 'pattern';

    const memSourceType = data.sourceType || 'LOCAL';

    this._applyResultData({
      meta: {
        boxId: data.boxId || null,
        historyId: data.historyId || null,
        draftId: data.draftId || null,
        sourceType: memSourceType,
        mirrorOn: !!data.mirrorOn
      },
      core: {
        gridSize,
        mappedPixelData: parsedMappedPixelData,
        gridData: parsedGridData,
        colorPalette: parsedColorPalette,
        colorStats: data.colorStats || parsedColorPalette,
        rgbData: parsedRgbData,
        colorCount: data.colorCount || parsedColorPalette.length,
        totalBeads,
        hasPatternData,
        hasMappedData,
        hasRgbData
      },
      ui: {
        originalUrl: data.originalUrl || data.sourceUrl || '',
        currentPreviewUrl: data.originalUrl || data.sourceUrl || '',
        activeTab,
        currentSize: gridSize,
        brandName: (data.brand || 'MARD').toUpperCase(),
        renderedPatternUrl: data.renderedPatternUrl || '',
        renderedResultUrl: data.renderedResultUrl || '',
        resultRendered: !!(data.renderedResultUrl || !hasRgbData),
        patternRendered: !!(data.renderedPatternUrl || !(hasPatternData || hasMappedData))
      },
      render: {
        autoRender: hasRgbData || hasPatternData || hasMappedData,
        generatePatternPreview: hasPatternData || hasMappedData
      }
    });
  },

  _showSavedResultError(load, message = '图纸暂时未能加载，请返回后重试。') {
    if (this._savedResultLoad !== load || !patternOp.current(this)) return;
    this.setData({ isHydrated: true, resultInitialLoading: false, stableConversionError: message });
    if (this._patternVisible !== false) wx.showToast({ title: '加载失败', icon: 'none' });
  },

  _openSavedResultRoute(pending) {
    if (this._pendingSavedResultRoute !== pending || this._savedResultLoad !== pending.load
        || !patternOp.current(this) || this._patternVisible === false) return;
    this._pendingSavedResultRoute = null;
    const fail = () => this._showSavedResultError(pending.load);
    try {
      if (!flowNavigation.open(pending.route, { replace: true, fail })) fail();
    } catch (_) { fail(); }
  },

  // 从接口加载数据
  loadDataFromServer(boxId, historyId, draftId, options, preRenderedPattern, preRenderedResult, urlOriginalUrl, urlColorStats) {
    if (!patternOp.current(this)) return Promise.resolve();
    const load = {};
    this._savedResultLoad = load;
    this._trustedDraftToken = null;
    this._pendingSavedResultRoute = null;
    const isCurrentLoad = () => this._savedResultLoad === load && patternOp.current(this);
    patternOp.invalidate(this);
    this._stableDocument = null;
    this._invalidateResultExports();
    this._cancelOriginalPrefetch();
    this.setData({ isHydrated: false, stableConversionError: '', stableSavePending: false, stableSaveError: '',
      flowSaveError: '', showFlowRename: false, showSaveImages: false,
      boxId: null, draftId: null, historyId: null, isSaved: false, hasPatternData: false, hasMappedData: false, hasRgbData: false,
      mappedPixelData: [], gridData: [], colorPalette: [], rgbData: [], colorStats: [], totalBeads: 0,
      sourceUrl: '', originalUrl: '', warmedOriginalUrl: '', mirroredOriginalUrl: '', currentPreviewUrl: '',
      renderedResultUrl: '', renderedPatternUrl: '', resultUrl: '', patternUrl: '', name: '' });
    const protocol = require('../../utils/save-protocol');
    const ids = { BOX: boxId, HISTORY: historyId, DRAFT: draftId };
    const declared = String(options.sourceType || '').toUpperCase();
    const sourceType = Object.prototype.hasOwnProperty.call(ids, declared) ? declared : (boxId ? 'BOX' : historyId ? 'HISTORY' : 'DRAFT');
    const id = protocol.wireId(ids[sourceType]);
    if (!id) { this._showSavedResultError(load, '图纸链接缺少有效编号，请从我的图纸重新打开。'); return Promise.resolve(); }
    boxId = sourceType === 'BOX' ? id : null;
    historyId = sourceType === 'HISTORY' ? id : null;
    draftId = sourceType === 'DRAFT' ? id : null;
    // The draft preview owns version confirmation, linked-box checks and recovery from compact-only records.
    if (appConfig.USE_STABLE_PATTERN_V1 && draftId) {
      this._pendingSavedResultRoute = { route: '/pages/preview/preview?sourceType=DRAFT&draftId=' + id, load };
      this._openSavedResultRoute(this._pendingSavedResultRoute);
      return Promise.resolve();
    }
    const apiUrl = '/' + sourceType.toLowerCase() + '/detail/' + id;
    
    diagnostics.log('=== 从接口加载数据 ===', apiUrl);
    diagnostics.log('预渲染图片:', preRenderedPattern, preRenderedResult);
    
    return this._ownedRequest.get(apiUrl)
      .then((data) => {
        if (!isCurrentLoad()) return;
        diagnostics.log('接口返回数据:', data);
        if (!data || protocol.wireId(data.id) !== id) {
          this._showSavedResultError(load, '图纸不存在或编号不匹配，请从我的图纸重新打开。');
          return;
        }
        if (draftId) this._trustedDraftToken = require('../../utils/save-protocol').writeToken(data.draftWriteToken);
        
        if (data.resultKind === 'AI_DESIGN_PREVIEW' || data.aiStyle === 'AI_DESIGN_PREVIEW') {
          const route = boxId ? '/pages/preview/preview?sourceType=BOX&boxId=' + encodeURIComponent(boxId)
            : draftId ? '/pages/preview/preview?sourceType=DRAFT&draftId=' + encodeURIComponent(draftId)
              : data.taskId ? '/pages/ai-result/ai-result?taskId=' + encodeURIComponent(data.taskId) : '/pages/my-patterns/my-patterns';
          this._pendingSavedResultRoute = { route, load };
          this._openSavedResultRoute(this._pendingSavedResultRoute); return;
        }

        let parsedMappedPixelData = [];
        let parsedGridData = [], parsedColorPalette = [], parsedRgbData = [];
        const parse = value => typeof value === 'string' ? JSON.parse(value) : value;
        try {
          parsedMappedPixelData = parse(data.mappedPixelData || []);
          if (!Array.isArray(parsedMappedPixelData)) throw new Error('INVALID_GRID');
          if (parsedMappedPixelData.length) {
            if (!require('../../utils/pattern-edit-guard').dimensions(parsedMappedPixelData) || !readableMappedGrid(parsedMappedPixelData)) {
              throw new Error('INVALID_GRID');
            }
            // The same material cells supply both the displayed grid and the editor.
            const derived = this._deriveLegacyFromMapped(parsedMappedPixelData);
            if (!derived.colorPalette.length) throw new Error('EMPTY_MATERIALS');
            parsedGridData = derived.gridData;
            parsedColorPalette = derived.colorPalette;
            parsedRgbData = derived.rgbData;
          } else {
            parsedGridData = parse(data.gridData || []);
            parsedColorPalette = parse(data.colorPalette || []);
            parsedRgbData = parse(data.rgbData || []);
          }
        } catch (_) {
          this._showSavedResultError(load, '这张图纸的材料数据不完整，请从我的图纸重新打开。');
          return;
        }

        // 同时设置 colorStats（兼容沉浸模式）
        let parsedColorStats = parsedColorPalette;
        
        const gridSize = parsedMappedPixelData.length
          ? Math.max(parsedMappedPixelData.length, parsedMappedPixelData[0].length) : data.gridSize || 64;
        const hasPatternData = parsedGridData.length > 0 && parsedColorPalette.length > 0;
        const hasMappedData = parsedMappedPixelData.length > 0;
        const hasRgbData = parsedRgbData.length > 0;
        
        // 计算 rgb 尺寸
        let rgbWidth = 0, rgbHeight = 0;
        if (hasRgbData && parsedRgbData.length > 0) {
          if (Array.isArray(parsedRgbData[0]) && Array.isArray(parsedRgbData[0][0])) {
            rgbHeight = parsedRgbData.length;
            rgbWidth = parsedRgbData[0].length;
          }
        }
        
        // 计算总豆数
        const totalBeads = parsedColorPalette.reduce((a, c) => a + (c.count || 0), 0);
        
        // 确定默认显示的 tab
        let activeTab = 'original';
        if (hasRgbData) {
          activeTab = 'result';
        } else if (hasPatternData) {
          activeTab = 'pattern';
        }
        
        // 是否有预渲染图片
        const hasPreRendered = preRenderedPattern || preRenderedResult;
        diagnostics.log('[result] server data parsed', {
          hasPatternData,
          hasMappedData,
          hasRgbData,
          hasPreRendered: !!hasPreRendered,
          preRenderedPatternLen: preRenderedPattern ? preRenderedPattern.length : 0,
          preRenderedResultLen: preRenderedResult ? preRenderedResult.length : 0,
          gridSize,
          parsedGridRows: parsedGridData.length,
          parsedPaletteLen: parsedColorPalette.length,
          parsedRgbRows: parsedRgbData.length
        });

        const resolvedColorStats = urlColorStats ? JSON.parse(urlColorStats) : parsedColorPalette;
        // For a private record the detail response is the only trusted origin.
        const authorizedOriginal = data.privateOriginal ? (data.sourceUrl || '') : (urlOriginalUrl || data.sourceUrl || '');
        this._applyResultData({
          meta: {
            boxId: boxId || null,
            historyId: historyId || null,
            draftId: draftId || null,
            privateOriginal: data.privateOriginal === true,
            sourceHistoryId: data.sourceHistoryId || (boxId ? data.historyId : null),
            sourceType,
            mirrorOn: this.data.mirrorOn
          },
          core: {
            gridSize,
            mappedPixelData: parsedMappedPixelData,
            gridData: parsedGridData,
            colorPalette: parsedColorPalette,
            colorStats: resolvedColorStats,
            rgbData: parsedRgbData,
            colorCount: hasMappedData ? parsedColorPalette.length : data.colorCount || parsedColorPalette.length,
            totalBeads,
            hasPatternData,
            hasMappedData,
            hasRgbData
          },
          ui: {
            originalUrl: authorizedOriginal,
            currentPreviewUrl: authorizedOriginal,
            activeTab,
            currentSize: gridSize,
            brandName: (data.brand || 'MARD').toUpperCase(),
            renderedPatternUrl: preRenderedPattern,
            renderedResultUrl: preRenderedResult,
            resultRendered: !hasRgbData || !!preRenderedResult,
            patternRendered: !(hasPatternData || hasMappedData) || !!preRenderedPattern
          },
          render: {
            autoRender: !hasPreRendered && (hasRgbData || hasPatternData || hasMappedData),
            delay: 100,
            generatePatternPreview: hasPatternData || hasMappedData
          }
        });

        this.setData({
          name: data.name,
          resultUrl: preRenderedResult || (data.resultUrl || ''),
          patternUrl: preRenderedPattern || (data.patternUrl || '')
        });
      })
      .catch((err) => {
        if (!isCurrentLoad()) return;
        diagnostics.error('加载数据失败:', err);
        this._showSavedResultError(load);
      });
  },

  // 从 URL 参数加载数据（生成页面跳转过来的情况）
  loadDataFromUrl(options) {
    const {
      taskId, originalUrl, resultUrl, patternUrl, colorStats,
      gridSize, brand, colorCount,
      boxId, historyId, sourceType,
      gridData, colorPalette, rgbData,
      renderedPatternUrl, renderedResultUrl,
      storageKey
    } = options;

    diagnostics.log('原始参数:');
    diagnostics.log('  gridData:', gridData ? '存在' : '空');
    diagnostics.log('  colorPalette:', colorPalette ? '存在' : '空');
    diagnostics.log('  storageKey:', storageKey);

    // 优先从本地存储读取数据
    let parsedGridData = [];
    let parsedColorPalette = [];
    let parsedRgbData = [];
    let parsedMappedPixelData = [];
    let storedOriginalUrl = '';
    let storedBrand = '';
    let storedHistoryId = null;
    let storedRenderedPatternUrl = '';
    let storedRenderedResultUrl = '';
    
    if (storageKey) {
      try {
        const storedData = storage.getJSON(storageKey, null);
        if (storedData) {
          diagnostics.log('=== 从本地存储读取数据 ===');
          parsedMappedPixelData = storedData.mappedPixelData || [];
          parsedGridData = storedData.gridData || [];
          parsedColorPalette = storedData.colorPalette || [];
          parsedRgbData = storedData.rgbData || [];
          storedOriginalUrl = storedData.originalUrl || '';
          storedBrand = storedData.brand || '';
          storedHistoryId = storedData.historyId;
          storedRenderedPatternUrl = storedData.renderedPatternUrl || '';
          storedRenderedResultUrl = storedData.renderedResultUrl || '';
          diagnostics.log('storedRenderedPatternUrl:', storedRenderedPatternUrl);
          diagnostics.log('storedRenderedResultUrl:', storedRenderedResultUrl);
          // 清理存储
          storage.remove(storageKey);
        }
      } catch (e) {
        diagnostics.error('读取存储数据失败:', e);
      }
    }

    if (parsedMappedPixelData.length && (!parsedGridData.length || !parsedColorPalette.length)) {
      const derived = this._deriveLegacyFromMapped(parsedMappedPixelData);
      parsedGridData = derived.gridData;
      parsedColorPalette = derived.colorPalette;
      parsedRgbData = derived.rgbData;
    }
    
    // 如果本地存储没有数据，解析 URL 参数
    if (parsedMappedPixelData.length === 0 && parsedGridData.length === 0 && gridData) {
      try {
        diagnostics.log('=== 从 URL 参数解析数据 ===');
        diagnostics.log('gridData 原值:', gridData ? gridData.substring(0, 200) + '...' : '空');
        if (gridData) parsedGridData = JSON.parse(decodeURIComponent(gridData));
        diagnostics.log('parsedGridData 长度:', parsedGridData.length);
        if (colorPalette) parsedColorPalette = JSON.parse(decodeURIComponent(colorPalette));
        diagnostics.log('parsedColorPalette 长度:', parsedColorPalette.length);
        if (rgbData) {
          parsedRgbData = JSON.parse(decodeURIComponent(rgbData));
          diagnostics.log('parsedRgbData 长度:', parsedRgbData.length);
        }
      } catch (e) { diagnostics.error('解析错误:', e); }
    }
    
    
    if (parsedMappedPixelData.length === 0 && parsedGridData.length && parsedColorPalette.length) {
      parsedMappedPixelData = this._buildMappedFromLegacy(parsedGridData, parsedColorPalette);
    }

    diagnostics.log('parsedGridData:', parsedGridData.length, 'parsedColorPalette:', parsedColorPalette.length);

    // 兼容旧格式
    let stats = [];
    try {
      if (colorStats) stats = JSON.parse(decodeURIComponent(colorStats));
    } catch (e) {}

    // 计算总豆数
    const totalBeads = parsedColorPalette.reduce((a, c) => a + (c.count || 0), 0) ||
                       stats.reduce((a, c) => a + (c.count || 0), 0);

    const size = gridSize ? parseInt(gridSize) : (parsedMappedPixelData.length || parsedGridData.length || 64);
    const brandName = (storedBrand || (brand ? decodeURIComponent(brand) : 'MARD')).toUpperCase();
    const cnt = colorCount ? parseInt(colorCount) : (parsedColorPalette.length || stats.length || 0);
    let hasPatternData = parsedGridData.length > 0 && parsedColorPalette.length > 0;
    const hasMappedData = parsedMappedPixelData.length > 0;
    if (!hasPatternData && hasMappedData) {
      const derived = this._deriveLegacyFromMapped(parsedMappedPixelData);
      parsedGridData = derived.gridData;
      parsedColorPalette = derived.colorPalette;
      parsedRgbData = derived.rgbData;
      hasPatternData = parsedGridData.length > 0 && parsedColorPalette.length > 0;
    }
    const effectiveHistoryId = wireId(storedHistoryId || historyId);
    const effectiveOriginalUrl = storedOriginalUrl || decodeURIComponent(originalUrl || '');
    const effectiveRenderedPatternUrl = storedRenderedPatternUrl || decodeURIComponent(renderedPatternUrl || '');
    const effectiveRenderedResultUrl = storedRenderedResultUrl || decodeURIComponent(renderedResultUrl || '');
    const effectiveSourceUrl = decodeURIComponent(options.sourceUrl || storedOriginalUrl || '');

    const effectiveSourceType = effectiveHistoryId ? 'HISTORY' : (sourceType || 'LOCAL');

    // 确定默认显示的tab
    let activeTab = 'original';
    let currentPreviewUrl = effectiveOriginalUrl;
    const hasRgbData = parsedRgbData.length > 0;
    if (hasRgbData) {
      // 有效果图数据，优先显示效果图
      activeTab = 'result';
      currentPreviewUrl = '';
    } else if (hasPatternData) {
      // 有色号图数据，显示色号图
      activeTab = 'pattern';
      currentPreviewUrl = '';
    } else if (resultUrl) {
      activeTab = 'result';
      currentPreviewUrl = decodeURIComponent(resultUrl);
    }

    this._applyResultData({
      meta: {
        boxId: wireId(boxId),
        historyId: effectiveHistoryId,
        sourceType: effectiveSourceType,
        mirrorOn: this.data.mirrorOn
      },
      core: {
        gridSize: size,
        mappedPixelData: parsedMappedPixelData,
        gridData: parsedGridData,
        colorPalette: parsedColorPalette,
        colorStats: stats,
        rgbData: parsedRgbData,
        colorCount: cnt,
        totalBeads,
        hasPatternData,
        hasMappedData,
        hasRgbData
      },
      ui: {
        originalUrl: effectiveOriginalUrl,
        currentPreviewUrl,
        activeTab,
        currentSize: size,
        brandName,
        renderedPatternUrl: effectiveRenderedPatternUrl,
        renderedResultUrl: effectiveRenderedResultUrl,
        resultRendered: !!(effectiveRenderedResultUrl || !hasRgbData),
        patternRendered: !!(effectiveRenderedPatternUrl || !(hasPatternData || hasMappedData))
      },
      render: {
        autoRender: !(effectiveRenderedPatternUrl || effectiveRenderedResultUrl) && (hasPatternData || hasRgbData || hasMappedData),
        delay: 100,
        generatePatternPreview: hasPatternData || hasMappedData
      }
    });

    this.setData({
      taskId: taskId || null,
      resultUrl: effectiveRenderedResultUrl || decodeURIComponent(resultUrl || ''),
      patternUrl: effectiveRenderedPatternUrl || decodeURIComponent(patternUrl || '')
    });

    if (boxId) {
      this.setData({ isSaved: true });
    }

    this.loadWatermarkConfig();
  },

  // 加载水印配置
  _buildMappedFromLegacy(gridData, colorPalette) {
    return (gridData || []).map((row) => (row || []).map((idx) => {
      if (idx === -1 || idx === null || idx === undefined) {
        return { id: 'ERASE', name: 'Transparent', r: 255, g: 255, b: 255, hex: '#FFFFFF', isExternal: true };
      }
      const c = (colorPalette || [])[idx] || {};
      const r = Number(c.r ?? 255);
      const g = Number(c.g ?? 255);
      const b = Number(c.b ?? 255);
      const hex = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
      return { id: c.id || '', name: c.name || c.id || '', r, g, b, hex, isExternal: false };
    }));
  },

  _deriveLegacyFromMapped(mappedPixelData) {
    const { gridData, colorPalette } = indexSavedMaterials(mappedPixelData);
    const rgbData = gridData.map(row => row.map(index => {
      if (index < 0) return [255, 255, 255];
      const color = colorPalette[index];
      return [color.r, color.g, color.b];
    }));
    return { gridData, colorPalette, rgbData };
  },

  _getRenderableLegacyData() {
    let { gridData, colorPalette, rgbData, mappedPixelData } = this.data;
    if ((!gridData || !gridData.length || !colorPalette || !colorPalette.length) && mappedPixelData && mappedPixelData.length) {
      const derived = this._deriveLegacyFromMapped(mappedPixelData);
      gridData = derived.gridData || [];
      colorPalette = derived.colorPalette || [];
      rgbData = derived.rgbData || [];
      const totalBeads = colorPalette.reduce((sum, c) => sum + (c.count || 0), 0);
      this.setData({
        gridData,
        colorPalette,
        rgbData,
        totalBeads,
        colorCount: colorPalette.length,
        hasPatternData: gridData.length > 0
      });
    }
    return { gridData, colorPalette, rgbData };
  },

  _getMappedForPersistence() {
    let mapped = this.data.mappedPixelData || [];
    if ((!mapped || !mapped.length) && this.data.gridData && this.data.gridData.length && this.data.colorPalette && this.data.colorPalette.length) {
      mapped = this._buildMappedFromLegacy(this.data.gridData, this.data.colorPalette);
      this.setData({ mappedPixelData: mapped });
    }
    return mapped || [];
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

      diagnostics.log('[result] 水印和小程序名称配置加载成功', {
        watermarkEnabled: watermarkConfig.enabled,
        watermarkText: watermarkConfig.text,
        watermarkColor: watermarkConfig.color,
        appName: appName
      });
    } catch (e) {
      diagnostics.error('[result] 加载水印配置失败', e);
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

  onTabChange(e) {
    if (this.data.showGeneratingOverlay) {
      diagnostics.log('[result][tab] blocked while generating overlay visible');
      return;
    }

    const tab = e && e.currentTarget && e.currentTarget.dataset ? e.currentTarget.dataset.tab : '';
    if (!tab) {
      diagnostics.warn('[result][tab] invalid tab event', e);
      return;
    }

    const prevTab = this.data.activeTab;
    if (tab === prevTab) {
      diagnostics.log('[result][tab] ignored same tab', { tab });
      return;
    }

    const { renderedResultUrl, renderedPatternUrl } = this.data;

    let nextUrl = '';
    if (tab === 'original') {
      nextUrl = (this.data.mirrorOn && this.data.mirroredOriginalUrl) || this.data.originalUrl || this.data.warmedOriginalUrl || '';
    }

    diagnostics.log('[result][tab] change request', {
      from: prevTab,
      to: tab,
      renderedResultUrl: !!renderedResultUrl,
      renderedPatternUrl: !!renderedPatternUrl,
      rgbRows: Array.isArray(this.data.rgbData) ? this.data.rgbData.length : -1,
      hasPatternData: !!this.data.hasPatternData,
    });

    this.setData({
      activeTab: tab,
      currentPreviewUrl: nextUrl
    }, () => {
      if (tab === 'result') {
        if (!this.data.renderedResultUrl) {
          this.generateResultPreviewImage(true);
          this._ensureResultCanvasReady(true);
        }
      } else if (tab === 'pattern') {
        if (this.data.renderedPatternUrl) {
          diagnostics.log('[result][tab] pattern already rendered, skip re-render');
          return;
        }
        this.generatePatternPreviewImage(true);
      }

      diagnostics.log('[result][tab] change applied', {
        activeTab: this.data.activeTab,
        currentPreviewUrl: this.data.currentPreviewUrl,
        resultRendered: !!this.data.resultRendered,
        patternRendered: !!this.data.patternRendered
      });
    });
  },

  _ensureResultCanvasReady(force = false) {
    if (this.data.rasterState.result || (!force && this.data.resultRendered)) return;
    if (!this.data.rgbData || !this.data.rgbData.length) return;
    setTimeout(() => this._renderResultCanvas2d(force), 40);
  },

  // 渲染效果图（2D）
  renderResultCanvas(forceRender = false) {
    this._renderResultCanvas2d(forceRender);
  },

  // canvas 渲染完成回调
  onCanvasRendered(type) {
    diagnostics.log('Canvas 渲染完成:', type, {
      activeTab: this.data.activeTab,
      pendingBefore: this._pendingRenderCount,
      resultRenderedBefore: this.data.resultRendered,
      patternRenderedBefore: this.data.patternRendered
    });

    if (type === 'result') {
      this._resultRenderInFlight = false;
    }
    
    // 设置对应的渲染标记
    const update = {};
    if (type === 'result' && !this.data.resultRendered) {
      update.resultRendered = true;
    } else if (type === 'pattern' && !this.data.patternRendered) {
      update.patternRendered = true;
    }
    
    // 减少待完成的渲染数量
    if (this._pendingRenderCount > 0) {
      this._pendingRenderCount--;
    }
    
    if (Object.keys(update).length) {
      this.setData(update, () => {
        diagnostics.log('[result] Canvas 渲染标记已更新，移除 canvas-rendering 类', {
          type,
          resultRendered: this.data.resultRendered,
          patternRendered: this.data.patternRendered
        });
      });
    }
    diagnostics.log('[result] onCanvasRendered update', {
      type,
      pendingAfter: this._pendingRenderCount,
      update
    });

    if (type === 'pattern' && !this.data.renderedPatternUrl) {
      this.generatePatternPreviewImage();
    }
    if (type === 'result' && !this.data.renderedResultUrl) {
      this.generateResultPreviewImage();
    }
    
    // 所有渲染都完成（或超时），清除超时定时器
    if (this._pendingRenderCount <= 0 && this._renderTimeout) {
      clearTimeout(this._renderTimeout);
      this._renderTimeout = null;
    }

    if (this._holdOverlayUntilRendered) {
      if (type === 'result') this._overlayWaitForResult = false;
      if (type === 'pattern') this._overlayWaitForPattern = false;
      if (!this._overlayWaitForResult && !this._overlayWaitForPattern) {
        this._finishGeneratingOverlay();
      }
    }
  },

  onResultOriginalError(e) {
    const d = this.data, attempt = (e && e.currentTarget && e.currentTarget.dataset) || {};
    if (!d.isHydrated || d.activeTab !== 'original' || !d.currentPreviewUrl
        || attempt.src !== d.currentPreviewUrl || Number(attempt.version) !== d.originalPreviewVersion
        || Number(attempt.document) !== this._resultDocumentRevision || this._patternVisible === false) return;
    this.setData({ originalPreviewError: true, currentPreviewUrl: '' });
  },

  async onRetryResultOriginal() {
    const originalImage = require('../../utils/original-image');
    const source = originalImage.savedSource(this.data);
    if (!source || !this.data.privateOriginal || !this.data.originalPreviewError
        || this.data.originalPreviewRetrying || this._patternVisible === false) return;
    const owned = this._resultImageActionCurrent();
    const job = { current: () => owned() && this._resultOriginalRetry === job };
    this._resultOriginalRetry = job;
    this.setData({ originalPreviewRetrying: true });
    try {
      const url = await originalImage.renew(this, source);
      if (!job.current() || this.data.originalUrl !== source.original) return;
      this.setData({ originalUrl: url, currentPreviewUrl: this.data.activeTab === 'original' ? url : '',
        mirroredOriginalUrl: '', warmedOriginalUrl: '', originalPreviewError: false,
        originalPreviewVersion: this.data.originalPreviewVersion + 1 });
    } catch (error) {
      if (job.current()) wx.showToast({ title: error && error.message === 'ORIGINAL_SOURCE_CHANGED'
        ? '原图信息已变化，请重新打开图纸' : '原图暂不可用，请稍后重试', icon: 'none' });
    } finally {
      if (job.current()) this.setData({ originalPreviewRetrying: false });
      if (this._resultOriginalRetry === job) this._resultOriginalRetry = null;
    }
  },

  _currentRasterEvent(e) {
    const data = e && e.currentTarget && e.currentTarget.dataset;
    if (!data || !this.data.isHydrated || this.data.showGeneratingOverlay
        || !patternOp.current(this) || this._patternVisible === false
        || (data.kind !== 'result' && data.kind !== 'pattern') || data.kind !== this.data.activeTab
        || Number(data.document) !== this._resultDocumentRevision
        || Number(data.version) !== this.data.rasterVersions[data.kind]) return null;
    return data;
  },

  _failResultRaster(kind) {
    const effect = kind === 'result';
    const state = { ...this.data.rasterState, [kind]: 'failed' };
    const versions = { ...this.data.rasterVersions, [kind]: this.data.rasterVersions[kind] + 1 };
    if (effect) {
      this._resultPreviewJob = null;
      this._resultPreviewGenerating = false;
      this._resultRenderJob = null;
      this._resultRenderInFlight = false;
    } else {
      this._patternPreviewJob = null;
      this._patternPreviewGenerating = false;
    }
    this.setData({ rasterState: state, rasterVersions: versions, currentPreviewUrl: '',
      [effect ? 'renderedResultUrl' : 'renderedPatternUrl']: '',
      [effect ? 'resultRendered' : 'patternRendered']: false });
  },

  onResultRasterError(e) {
    const data = this._currentRasterEvent(e);
    if (!data) return;
    const path = data.kind === 'result' ? this.data.renderedResultUrl : this.data.renderedPatternUrl;
    if (path && data.src === path) this._failResultRaster(data.kind);
  },

  onCanvas2dError(e) {
    const data = this._currentRasterEvent(e);
    if (data && data.kind === 'result' && e.currentTarget.id === 'resultCanvas2dComp'
        && !this.data.renderedResultUrl && !this.data.rasterState.result) this._failResultRaster('result');
  },

  async onRetryResultRaster(e) {
    const data = this._currentRasterEvent(e);
    if (!data || this.data.rasterState[data.kind] !== 'failed') return;
    const kind = data.kind, effect = kind === 'result';
    if (!this.data.hasPatternData && !(effect && this.data.hasRgbData)) return;
    const revision = this._resultDocumentRevision, version = this.data.rasterVersions[kind] + 1;
    const stillOwnsRetry = () => patternOp.current(this) && this._resultDocumentRevision === revision
      && this.data.rasterVersions[kind] === version && this.data.rasterState[kind] === 'retrying';
    this.setData({ rasterVersions: { ...this.data.rasterVersions, [kind]: version },
      rasterState: { ...this.data.rasterState, [kind]: 'retrying' } });
    try {
      const path = effect ? await this._exportResultTempImage() : await this._exportPatternWith2d({ withWatermark: true });
      if (!stillOwnsRetry()) return;
      if (!path) throw new Error('EMPTY_PREVIEW_PATH');
      const update = { [effect ? 'renderedResultUrl' : 'renderedPatternUrl']: path,
        rasterState: { ...this.data.rasterState, [kind]: '' } };
      if (this.data.activeTab === kind) update.currentPreviewUrl = path;
      this.setData(update);
    } catch (error) {
      if (stillOwnsRetry()) this.setData({ rasterState: { ...this.data.rasterState, [kind]: 'failed' } });
    }
  },

  _renderResultCanvas2d(forceRender = false) {
    const ownsDocument = this._resultImageActionCurrent();
    const version = this.data.rasterVersions.result;
    const isCurrent = () => ownsDocument() && version === this.data.rasterVersions.result && !this.data.rasterState.result;
    if (!isCurrent()) return;
    const { gridData, colorPalette, rgbData } = this._getRenderableLegacyData();

    if (this._resultRenderJob && this._resultRenderJob.isCurrent()) return;
    if (!forceRender && this.data.resultRendered) return;
    if ((!gridData || !gridData.length || !colorPalette || !colorPalette.length) && (!rgbData || !rgbData.length)) return;

    // Waiting for an old component/rect must not block a replacement document,
    // paint its stale cells, or release the replacement's pending render.
    const job = { isCurrent };
    this._resultRenderJob = job;
    this._resultRenderInFlight = true;
    const finish = () => {
      if (this._resultRenderJob !== job) return;
      this._resultRenderJob = null;
      this._resultRenderInFlight = false;
    };

    const fail = () => {
      if (this._resultRenderJob === job && isCurrent() && this.data.isHydrated
          && this.data.activeTab === 'result' && !this.data.showGeneratingOverlay
          && !this.data.renderedResultUrl) this._failResultRaster('result');
      finish();
    };

    waitCanvas2dReady(this, 'resultCanvas2dComp', { label: 'result-render' })
      .then(({ comp, ctx }) => {
        if (!isCurrent()) { finish(); return; }
        const query = wx.createSelectorQuery();
        if (typeof query.in === 'function') query.in(this);
        query.select('.preview-wrap').boundingClientRect((rect) => {
          if (!isCurrent()) { finish(); return; }
          if (!rect || !rect.width) {
            diagnostics.warn('[result][canvas2d][result] invalid preview rect', { rect });
            finish();
            return;
          }

          const canvasSize = previewSize(rect.width);
          try {
            if (typeof comp.resizeSync === 'function') {
              comp.resizeSync(canvasSize, canvasSize);
            }

            const layout = renderResult(ctx, {
              rgbData,
              gridData,
              colorPalette,
              gridSize: gridData.length
            }, {
              width: canvasSize,
              height: canvasSize
            });

            if (!layout || layout.empty) {
              diagnostics.warn('[result][canvas2d][result] layout empty');
              fail();
              return;
            }

            this._resultLayout2d = layout || null;
            this.onCanvasRendered('result');
          } catch (error) {
            diagnostics.warn('[result][canvas2d] result render failed', error);
            fail();
          } finally {
            finish();
          }
        }).exec();
      })
      .catch(fail);
  },

  // 应用水印（兼容传统 Canvas API）
  getCurrentUrl() {
    return this.data.currentPreviewUrl || '';
  },

  onPreviewImage() {
    const { activeTab } = this.data;
    const canOpen = this._resultImageActionCurrent();

    diagnostics.log('[result][preview][tap]', {
      activeTab,
      renderedResultUrl: this.data.renderedResultUrl || '',
      renderedResultLen: this.data.renderedResultUrl ? this.data.renderedResultUrl.length : 0,
      renderedPatternUrl: this.data.renderedPatternUrl || '',
      renderedPatternLen: this.data.renderedPatternUrl ? this.data.renderedPatternUrl.length : 0,
      originalUrl: this.data.originalUrl || '',
      originalLen: this.data.originalUrl ? this.data.originalUrl.length : 0,
      resultUrl: this.data.resultUrl || '',
      resultLen: this.data.resultUrl ? this.data.resultUrl.length : 0,
      patternUrl: this.data.patternUrl || '',
      patternLen: this.data.patternUrl ? this.data.patternUrl.length : 0,
      showGeneratingOverlay: !!this.data.showGeneratingOverlay
    });

    const openPreview = (mirroredOriginal) => {
      if (!canOpen()) return;
      const originalUrl = this.data.mirrorOn
        ? (mirroredOriginal || this.data.mirroredOriginalUrl || this.data.warmedOriginalUrl || this.data.originalUrl)
        : (this.data.warmedOriginalUrl || this.data.originalUrl);
      const resultUrl = this.data.renderedResultUrl || this.data.resultUrl || '';
      const patternUrl = this.data.renderedPatternUrl || this.data.patternUrl || '';

      const urls = [originalUrl, resultUrl, patternUrl].filter(Boolean);
      const uniqueUrls = Array.from(new Set(urls));

      diagnostics.log('[result][preview] prepare', {
        activeTab,
        mirrorOn: this.data.mirrorOn,
        mirroredPassed: mirroredOriginal,
        dataMirrored: this.data.mirroredOriginalUrl,
        originalUrl,
        resultUrl,
        patternUrl,
        uniqueCount: uniqueUrls.length,
        uniqueUrls
      });

      let current = '';
      if (activeTab === 'original') current = originalUrl;
      if (activeTab === 'result') current = resultUrl;
      if (activeTab === 'pattern') current = patternUrl;

      if (!current) {
        if (activeTab === 'result') {
          diagnostics.log('[result][preview][route] result -> previewFromCanvas', {
            mode: 'resultCanvas2d',
            reason: 'current empty'
          });
          this.previewFromCanvas('resultCanvas2d');
          return;
        }
        if (activeTab === 'pattern') {
          diagnostics.log('[result][preview][route] pattern -> previewFromCanvas', {
            mode: 'patternCanvas2d',
            reason: 'current empty'
          });
          this.previewFromCanvas('patternCanvas2d');
          return;
        }
        current = this.getCurrentUrl();
      }

      diagnostics.log('[result][preview] current resolved', { activeTab, current });

      if (!current) {
        wx.showToast({ title: '暂无可预览图片', icon: 'none' });
        return;
      }

      wx.previewImage({
        urls: uniqueUrls.length ? uniqueUrls : [current],
        current,
        fail: (err) => {
          diagnostics.error('[result][preview] wx.previewImage fail', err);
        }
      });
    };

    if (this.data.mirrorOn) {
      if (this.data.mirroredOriginalUrl) {
        openPreview(this.data.mirroredOriginalUrl);
        return;
      }
      this.ensureMirroredOriginalUrl(this.data.originalUrl, (mirrored) => {
        openPreview(mirrored || '');
      });
      return;
    }

    openPreview('');
  },

  previewFromCanvas(canvasId) {
    const canOpen = this._resultImageActionCurrent();
    if (!canOpen()) return;
    diagnostics.log('[result][preview][canvas] start', {
      canvasId,
      activeTab: this.data.activeTab
    });

    const compId = canvasId === 'patternCanvas2d' ? '#patternCanvas2dComp' : '#resultCanvas2dComp';
    const comp = this.selectComponent(compId);
    if (!comp || typeof comp.exportTempFilePath !== 'function') {
      diagnostics.warn('[result][preview][canvas] 2d component export unavailable', {
        canvasId,
        compId,
        hasComp: !!comp,
        hasExport: !!(comp && comp.exportTempFilePath)
      });
      wx.showToast({ title: '预览失败', icon: 'none' });
      return;
    }

    const query = wx.createSelectorQuery();
    if (typeof query.in === 'function') query.in(this);
    query.select('.preview-wrap').boundingClientRect((rect) => {
      if (!canOpen()) return;
      const size = previewExportSize((rect && rect.width) || 0);
      diagnostics.log('[result][preview][canvas] 2d export begin', { canvasId, size });
      comp.exportTempFilePath({ width: size, height: size })
        .then((path) => {
          if (!canOpen()) return;
          diagnostics.log('[result][preview][canvas] 2d export success', {
            canvasId,
            path: path || '',
            pathLen: path ? path.length : 0
          });
          if (!path) {
            wx.showToast({ title: '预览失败', icon: 'none' });
            return;
          }
          wx.previewImage({ urls: [path], current: path });
        })
        .catch((err) => {
          if (!canOpen()) return;
          diagnostics.error('[result][preview][canvas] 2d export fail', { canvasId, err });
          wx.showToast({ title: '预览失败', icon: 'none' });
        });
    }).exec();
  },

  ensureMirroredOriginalUrl(url, done) {
    if (!url) {
      if (typeof done === 'function') done('');
      return;
    }
    if (this.data.mirroredOriginalUrl) {
      if (typeof done === 'function') done(this.data.mirroredOriginalUrl);
      return;
    }
    if (this._mirroredOriginalGenerating) {
      if (typeof done === 'function') {
        const timer = setInterval(() => {
          if (!this._mirroredOriginalGenerating) {
            clearInterval(timer);
            done(this.data.mirroredOriginalUrl || '');
          }
        }, 80);
      }
      return;
    }

    this._mirroredOriginalGenerating = true;

    // 走 canvas 本地翻转，COS imageMogr2 URL 在微信 <image> 组件中可能渲染异常
    if (/^https?:\/\//i.test(url) && !/^https:\/\/tmp\//i.test(url) && !/^wxfile:\/\//i.test(url)) {
      this._ensureMirroredOriginalByCanvas(url, (result) => {
        if (result) {
          if (typeof done === 'function') done(result);
          return;
        }
        if (this.data.privateOriginal || /[?#]/.test(url)) {
          this._mirroredOriginalGenerating = false;
          if (typeof done === 'function') done('');
          return;
        }
        // canvas 失败回退到 COS
        const mirroredByCos = url + (url.includes('?') ? '&' : '?') + 'imageMogr2/flip/horizontal';
        diagnostics.log('[result][mirror-preview] canvas failed, fallback to cos', { mirroredByCos });
        this.setData({ mirroredOriginalUrl: mirroredByCos });
        this._mirroredOriginalGenerating = false;
        if (typeof done === 'function') done(mirroredByCos);
      });
      return;
    }

    this._ensureMirroredOriginalByCanvas(url, done);
  },

  _ensureMirroredOriginalByCanvas(url, done) {

    wx.getImageInfo({
      src: url,
      success: (info) => {
        const width = info.width || 0;
        const height = info.height || 0;
        diagnostics.log('[result][mirror-preview] getImageInfo success', {
          width,
          height,
          path: info.path,
          type: info.type,
          orientation: info.orientation
        });

        if (!width || !height) {
          this._mirroredOriginalGenerating = false;
          diagnostics.warn('[result][mirror-preview] invalid image size');
          if (typeof done === 'function') done('');
          return;
        }

        const maxSide = 2048;
        const scale = Math.min(1, maxSide / Math.max(width, height));
        const targetW = Math.max(1, Math.floor(width * scale));
        const targetH = Math.max(1, Math.floor(height * scale));
        diagnostics.log('[result][mirror-preview] draw target', { targetW, targetH, scale });

        // 使用 Canvas 2D
        getCanvas2d(this, 'mirrorPreviewCanvas', targetW, targetH).then(({ canvas, ctx }) => {
          // 加载并绘制镜像图片
          const img = canvas.createImage();
          img.onload = () => {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, targetW, targetH);
            ctx.save();
            ctx.translate(targetW, 0);
            ctx.scale(-1, 1);
            ctx.drawImage(img, 0, 0, targetW, targetH);
            ctx.restore();

            // 导出
            exportCanvasToTempFilePath(canvas, {
              width: targetW,
              height: targetH,
              sourceWidth: canvas.width,
              sourceHeight: canvas.height,
              fileType: 'png',
              quality: 1
            }, this).then((tempFilePath) => {
              diagnostics.log('[result][mirror-preview] canvasToTempFilePath success', {
                tempFilePath: tempFilePath
              });
              const mirrored = tempFilePath || '';
              this._mirroredOriginalGenerating = false;
              if (mirrored) {
                this.setData({ mirroredOriginalUrl: mirrored });
                wx.getFileInfo({
                  filePath: mirrored,
                  success: (infoRes) => {
                    diagnostics.log('[result][mirror-preview] mirrored file info', {
                      size: infoRes.size,
                      digest: infoRes.digest
                    });
                  },
                  fail: (fileErr) => {
                    diagnostics.error('[result][mirror-preview] getFileInfo fail', fileErr);
                  }
                });
              }
              if (typeof done === 'function') done(mirrored);
            }).catch((err) => {
              diagnostics.error('[result][mirror-preview] canvasToTempFilePath fail', err);
              this._mirroredOriginalGenerating = false;
              if (typeof done === 'function') done('');
            });
          };
          img.onerror = (err) => {
            diagnostics.error('[result][mirror-preview] image load fail', err);
            this._mirroredOriginalGenerating = false;
            if (typeof done === 'function') done('');
          };
          img.src = info.path || url;
        }).catch((err) => {
          diagnostics.error('[result][mirror-preview] canvas init fail', err);
          this._mirroredOriginalGenerating = false;
          if (typeof done === 'function') done('');
        });
      },
      fail: (err) => {
        diagnostics.error('[result][mirror-preview] getImageInfo fail', err);
        this._mirroredOriginalGenerating = false;
        if (typeof done === 'function') done('');
      }
    });
  },

  onSaveImage() {
    if (this.data.savingToAlbum) return;
    this._patternAlbumEpoch = this._patternEpoch;
    const { activeTab, rgbData } = this.data;
    const { gridData, colorPalette } = this._getRenderableLegacyData();
    let url = '';

    if (activeTab === 'pattern') {
      // 保存渲染的色号图
      this.savePatternCanvas();
      return;
    }

    if (activeTab === 'result' && rgbData && rgbData.length > 0) {
      // 保存渲染的效果图
      this.saveResultCanvas();
      return;
    }

    url = this.getCurrentUrl();
    if (!url) { wx.showToast({ title: '暂无图片', icon: 'none' }); return; }
    this.setData({ saving: true, savingToAlbum: true });
    return this.saveToAlbum(url);
  },

  _exportResultTempImage() {
    return this._queueResultExport('result', '', check => this._renderResultTempImage(check));
  },

  _invalidateResultExports() {
    this._resultDocumentRevision = (this._resultDocumentRevision || 0) + 1;
    this._resultPreviewJob = null;
    this._patternPreviewJob = null;
    this._resultPreviewGenerating = false;
    this._patternPreviewGenerating = false;
    this._resultAlbumExport = null;
    this.setData({ saving: false, savingToAlbum: false });
  },

  _resultImageActionCurrent() {
    const revision = this._resultDocumentRevision || 0;
    const epoch = this._patternEpoch;
    return () => patternOp.current(this) && this._patternVisible !== false
      && this._patternEpoch === epoch && (this._resultDocumentRevision || 0) === revision;
  },

  // A hidden export canvas belongs to one document at a time. Preview and save
  // share an in-flight export; a later document waits for that canvas to release.
  _queueResultExport(kind, mode, render) {
    const jobs = this._resultExportJobs || (this._resultExportJobs = {});
    const previous = jobs[kind];
    const revision = this._resultDocumentRevision || 0;
    if (previous && previous.revision === revision && previous.mode === mode) return previous.promise;
    const job = { revision, mode };
    const check = () => {
      if (!patternOp.current(this) || (this._resultDocumentRevision || 0) !== revision) {
        throw new Error('OPERATION_CANCELLED');
      }
    };
    const start = () => { check(); return render(check); };
    job.promise = (previous ? previous.promise.then(start, start) : Promise.resolve().then(start))
      .then(path => { check(); return path; })
      .finally(() => { if (jobs[kind] === job) delete jobs[kind]; });
    jobs[kind] = job;
    return job.promise;
  },

  _renderResultTempImage(check) {
    this._traceFlow('resultTemp:export:start');
    let exportComp;
    return waitCanvas2dReady(this, 'resultExport2dComp', {
      label: 'result-export',
      maxCompRetry: 15,
      maxCtxRetry: 20
    }).then(({ comp, ctx }) => {
      exportComp = comp;
      check();
      const query = wx.createSelectorQuery();
      if (typeof query.in === 'function') query.in(this);
      return new Promise((resolve, reject) => {
        query.select('.preview-wrap').boundingClientRect((rect) => {
          try {
            check();
            const exportSize = resultExportSize((rect && rect.width) || 0);

            if (typeof comp.resizeWithDpr === 'function') {
              comp.resizeWithDpr(exportSize, exportSize, 1);
            } else if (typeof comp.resizeSync === 'function') {
              comp.resizeSync(exportSize, exportSize);
            }

            renderResult(ctx, {
              rgbData: this.data.rgbData || [],
              gridData: this.data.gridData || [],
              colorPalette: this.data.colorPalette || [],
              rgbWidth: this.data.rgbWidth,
              rgbHeight: this.data.rgbHeight
            }, { width: exportSize, height: exportSize });

            Promise.resolve(comp.exportTempFilePath({ width: exportSize, height: exportSize }))
              .then((path) => {
                this._traceFlow('resultTemp:export:success', {
                  exportSize,
                  hasPath: !!path,
                  via: 'hidden-export-comp'
                });
                resolve(path);
              })
              .catch((err) => {
                this._traceFlow('resultTemp:export:failed', {
                  exportSize,
                  errMsg: err && err.message ? err.message : String(err || ''),
                  via: 'hidden-export-comp'
                });
                reject(err || new Error('result export failed'));
              });
          } catch (error) { reject(error); }
        }).exec();
      });
    }).finally(() => releaseCanvas2dComp(exportComp));
  },

  generateResultPreviewImage(force = false) {
    if (this.data.rasterState.result || this._resultPreviewGenerating || (this.data.renderedResultUrl && !force)) {
      return;
    }

    this._resultPreviewGenerating = true;
    const pending = this._exportResultTempImage();
    this._resultPreviewJob = pending;
    return pending
      .then((path) => {
        if (this._resultPreviewJob !== pending || !patternOp.current(this)) return;
        if (path) {
          const update = { renderedResultUrl: path };
          if (this.data.activeTab === 'result') {
            update.currentPreviewUrl = path;
          }
          this.setData(update);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (this._resultPreviewJob !== pending) return;
        this._resultPreviewJob = null;
        this._resultPreviewGenerating = false;
      });
  },

  _exportPatternWith2d(options = {}) {
    return this._queueResultExport('pattern', !!options.withWatermark,
      check => this._renderPatternWith2d(options, check));
  },

  _renderPatternWith2d(options, check) {
    const { withWatermark = false } = options;
    this._traceFlow('patternTemp:export:start', { withWatermark });
    const { gridData, colorPalette } = this._getRenderableLegacyData();

    if (!gridData || !gridData.length || !colorPalette || !colorPalette.length) {
      return Promise.reject(new Error('no pattern data'));
    }

    const gridRows = gridData.length;
    const gridCols = (gridData[0] && gridData[0].length) || gridRows;

    let exportComp;
    return waitCanvas2dReady(this, 'patternExport2dComp', {
      label: 'pattern-export',
      maxCompRetry: 15,
      maxCtxRetry: 20
    }).then(async ({ comp, ctx }) => {
      exportComp = comp;
      check();
      const boardSize = patternBoardSize(gridRows, gridCols);
      const latestWatermark = await getWatermarkConfig();
      check();
      const latestAppName = latestWatermark.appName || this.data.appName || '';
      const latestWatermarkConfig = latestWatermark.watermarkConfig || this.data.watermarkConfig || null;
      this.setData({
        appName: latestAppName,
        watermarkConfig: latestWatermarkConfig
      });
      
      // 准备绘制选项（包含小程序名称和水印配置）
      const drawOptions = {
        maxCanvasSize: 4096,
        appName: latestAppName,
        watermark: withWatermark ? (latestWatermarkConfig || {
          enabled: 1,
          text: '',
          fontSize: 24,
          color: 'rgba(100,100,100,0.25)',
          position: '平铺'
        }) : null
      };
      
      // 第一步：先绘制一次获取实际尺寸
      const layoutPreview = drawPatternWithAxes(ctx, gridData, colorPalette, gridRows, boardSize, drawOptions);

      // 第二步：根据实际尺寸 resize Canvas（长方形）
      if (typeof comp.resizeWithDpr === 'function') {
        comp.resizeWithDpr(layoutPreview.totalWidth, layoutPreview.totalHeight, 1);
      } else if (typeof comp.resizeSync === 'function') {
        comp.resizeSync(layoutPreview.totalWidth, layoutPreview.totalHeight);
      }

      let layout;
      try {
        // 第三步：清空并重新绘制（resize 会清空内容）
        ctx.clearRect(0, 0, layoutPreview.totalWidth, layoutPreview.totalHeight);
        layout = drawPatternWithAxes(ctx, gridData, colorPalette, gridRows, boardSize, drawOptions);
        this._traceFlow('patternTemp:export:layout-ok', {
          totalWidth: layout.totalWidth,
          totalHeight: layout.totalHeight,
          headerHeight: layout.headerHeight
        });
      } catch (err) {
        this._traceFlow('patternTemp:export:layout-failed', {
          errMsg: err && err.message ? err.message : String(err || '')
        });
        throw err;
      }

      return comp.exportTempFilePath({
        width: layout.totalWidth,
        height: layout.totalHeight
      }).then((path) => {
        this._traceFlow('patternTemp:export:success', {
          hasPath: !!path,
          width: layout.totalWidth,
          height: layout.totalHeight,
          withWatermark
        });
        return path;
      }).catch((err) => {
        this._traceFlow('patternTemp:export:failed', {
          errMsg: err && (err.errMsg || err.message) ? (err.errMsg || err.message) : String(err || ''),
          width: layout.totalWidth,
          height: layout.totalHeight,
          withWatermark
        });
        throw err;
      });
    }).finally(() => releaseCanvas2dComp(exportComp));
  },
  // 保存渲染的色号图（使用高分辨率渲染）
  generatePatternPreviewImage(force = false) {
    if (this.data.rasterState.pattern || this._patternPreviewGenerating || (this.data.renderedPatternUrl && !force)) {
      return;
    }

    this._patternPreviewGenerating = true;
    this._traceFlow('patternTemp:generate:start', {
      force,
      activeTab: this.data.activeTab,
      hasPatternData: !!this.data.hasPatternData
    });

    const pending = this._exportPatternWith2d({ withWatermark: true });
    this._patternPreviewJob = pending;
    const onMissingChart = () => {
      if (this._patternPreviewJob === pending && patternOp.current(this)
          && this._patternVisible !== false && this.data.activeTab === 'pattern'
          && this.data.isHydrated && this.data.hasPatternData && !this.data.showGeneratingOverlay
          && !this.data.renderedPatternUrl) this._failResultRaster('pattern');
    };
    return pending
      .then((path) => {
        if (this._patternPreviewJob !== pending || !patternOp.current(this)) return;
        if (path) {
          const update = { renderedPatternUrl: path };
          if (this.data.activeTab === 'pattern') {
            update.currentPreviewUrl = path;
          }
          this.setData(update, () => {
            this._traceFlow('patternTemp:generate:setData-ok', {
              hasPath: !!path,
              pathLen: path ? String(path).length : 0,
              activeTab: this.data.activeTab,
              renderedPatternLen: this.data.renderedPatternUrl ? this.data.renderedPatternUrl.length : 0
            });
          });
        } else {
          onMissingChart();
          this._traceFlow('patternTemp:generate:failed', { errMsg: 'EMPTY_PREVIEW_PATH' });
          return;
        }
        this._traceFlow('patternTemp:generate:success', {
          hasPath: !!path,
          pathLen: path ? String(path).length : 0
        });
      })
      .catch((err) => {
        onMissingChart();
        this._traceFlow('patternTemp:generate:failed', {
          errMsg: err && (err.errMsg || err.message) ? (err.errMsg || err.message) : String(err || '')
        });
      })
      .finally(() => {
        if (this._patternPreviewJob !== pending) return;
        this._patternPreviewJob = null;
        this._patternPreviewGenerating = false;
      });
  },

  // 保存渲染的色号图（使用高分辨率渲染）
  savePatternCanvas() {
    return this._saveResultExport('pattern');
  },

  // 保存渲染的效果图（2D 导出）
  saveResultCanvas() {
    return this._saveResultExport('result');
  },

  _saveResultExport(kind) {
    const isCurrentAction = this._resultImageActionCurrent();
    if (!isCurrentAction()) return Promise.resolve();
    const job = {};
    this._resultAlbumExport = job;
    const current = () => this._resultAlbumExport === job && isCurrentAction();
    this.setData({ saving: true, savingToAlbum: true });
    const field = kind === 'pattern' ? 'renderedPatternUrl' : 'renderedResultUrl';
    const pending = kind === 'pattern' ? this._exportPatternWith2d({ withWatermark: true })
      : this.data.renderedResultUrl ? Promise.resolve(this.data.renderedResultUrl) : this._exportResultTempImage();
    return pending
      .then((path) => {
        if (!current()) return;
        if (!path) throw new Error('empty path');
        this.setData({ [field]: path });
        return this.saveToAlbum(path);
      })
      .catch(err => {
        if (current()) wx.showToast({ title: err && err.code === 'PATTERN_CANVAS_LAYOUT_LIMIT' ? '图纸过大，请减小尺寸后重试' : '保存失败，请重试', icon: 'none' });
      })
      .finally(() => {
        if (this._resultAlbumExport !== job) return;
        this._resultAlbumExport = null;
        if (patternOp.current(this)) this.setData({ saving: false, savingToAlbum: false });
      });
  },

  saveToAlbum(filePath) {
    return patternOp.saveAlbum(this, filePath);
  },

  handleToggleEditMode() {
    const { mappedPixelData, gridData, colorPalette, gridSize, brandName, colorCount, sourceType, draftId, boxId, historyId, taskId, sourceUrl, originalUrl, currentPreviewUrl, patternNameInput } = this.data;
    if (!mappedPixelData || !mappedPixelData.length) {
      wx.showToast({ title: '暂无可编辑图纸', icon: 'none' });
      return;
    }

    // 确保 gridData 和 colorPalette 存在
    if (!gridData || !gridData.length || !colorPalette || !colorPalette.length) {
      wx.showToast({ title: '图纸数据不完整', icon: 'none' });
      return;
    }
    const editGuard = require('../../utils/pattern-edit-guard');
    if (!editGuard.dimensions(gridData)) { wx.showToast({ title: editGuard.INVALID_GRID_TIP, icon: 'none' }); return; }

    analytics.track('preview_edit_click', {
      pattern_source: sourceType || (boxId ? 'box' : (historyId ? 'history' : (draftId ? 'draft' : 'free_convert'))),
      pattern_id: boxId || historyId || draftId || taskId || ''
    });
    if (this._stableDocument && !wireId(historyId)) {
      wx.showToast({ title: '原图尚未保存，请先重试保存', icon: 'none' });
      return;
    }
    const handoff = editGuard.revisionHandoff({
      gridSize,
      gridData,
      colorPalette,
      brand: brandName || 'MARD',
      colorCount: colorCount || 0,
      editSourceType: sourceType || (boxId ? 'BOX' : (historyId ? 'HISTORY' : (draftId ? 'DRAFT' : 'LOCAL'))),
      draftId: draftId || null,
      boxId: boxId || null,
      historyId: historyId || null,
      taskId: taskId || null,
      sourceUrl: sourceUrl || originalUrl || currentPreviewUrl || '',
      name: patternNameInput || ''
    });
    if (this.data.privateOriginal && (wireId(historyId) || wireId(boxId))) {
      Object.assign(handoff, {
        editSourceType: 'DIRECT_IMAGE', sourceUrl: '',
        historyId: wireId(historyId), sourceBoxId: wireId(historyId) ? null : wireId(boxId)
      });
    }
    const storageKey = patternOp.stageEditHandoff(handoff);
    if (!storageKey) { wx.showToast({ title: patternOp.EDIT_STORAGE_TIP, icon: 'none' }); return; }

    patternOp.openStagedEditor(storageKey, 'result');
  },

  ...flow.panelMethods(async (page, selected) => ({
    original: page.data.originalUrl,
    effect: selected.includes('effect') ? (page.data.renderedResultUrl || await page._exportResultTempImage()) : '',
    codes: selected.includes('codes') ? (page.data.renderedPatternUrl || await page._exportPatternWith2d({ withWatermark: true })) : ''
  }), (page, selected) => {
    const revision = page._resultDocumentRevision || 0, original = page.data.originalUrl;
    return () => (page._resultDocumentRevision || 0) === revision
      && (!selected.includes('original') || page.data.originalUrl === original);
  }),

  async saveFlowSnapshot(name, api, automaticName) {
    if (this._stableDocument && !this.data.historyId) {
      const document = this._stableDocument;
      const current = this._resultImageActionCurrent();
      const parent = patternOp.capture(this, () => current() && document === this._stableDocument);
      await require('../../utils/stable-pattern').retrySave(this, parent);
      parent.check();
      if (!this.data.historyId) throw new Error(this.data.stableSaveError || '历史尚未保存，请稍后重试。');
    }
    if (this.data.historyId || this.data.draftId) {
      const source = this.data.historyId ? { type: 'HISTORY', id: String(this.data.historyId), version: null }
        : { type: 'DRAFT', id: String(this.data.draftId), version: this._trustedDraftToken };
      const owner = this._patternOwner, epoch = this._patternEpoch;
      return require('../../utils/trusted-box-save').save(api, owner, source, name, wx,
        () => patternOp.current(this) && this._patternOwner === owner && this._patternEpoch === epoch, automaticName);
    }
    const mappedPixelData = this._getMappedForPersistence();
    if (!mappedPixelData || !mappedPixelData.length) throw new Error('PATTERN_NOT_READY');
    const payload = { name, sourceType: this.data.sourceType || 'LOCAL',
      brand: this.data.brandName, colorCount: this.data.colorCount, gridSize: this.data.gridSize,
      mappedPixelData: JSON.stringify(mappedPixelData), sourceUrl: this.data.sourceUrl || this.data.originalUrl || '' };
    // Preserve provenance. The isolated protocol explicitly rejects unsupported
    // nonempty source URLs instead of uploading or silently dropping the URL.
    const owner = this._patternOwner, epoch = this._patternEpoch;
    const ownerKey = await require('../../utils/pattern-recovery').resolveKey(api, owner);
    const current = () => patternOp.current(this) && this._patternOwner === owner && this._patternEpoch === epoch;
    if (!current()) throw new Error('OPERATION_CANCELLED');
    const protocol = require('../../utils/save-protocol');
    if (!this._resultSaveProtocolIdentity) this._resultSaveProtocolIdentity = this._resultSaveRouteIdentity
      ? protocol.sha256(String(this._resultSaveRouteIdentity)) : await protocol.randomRequestId(wx);
    if (!current()) throw new Error('OPERATION_CANCELLED');
    const result = await require('../../utils/save-protocol-storage').saveResult(api, ownerKey, payload, wx, current, this._resultSaveProtocolIdentity);
    const latest = this._getMappedForPersistence();
    result.protocolSnapshotMatches = result.protocolSnapshotMatches
      && payload.mappedPixelData === JSON.stringify(latest)
      && payload.brand === this.data.brandName && payload.gridSize === this.data.gridSize
      && payload.colorCount === this.data.colorCount;
    return result;
  },
  onEnterFocusMode() {
    return flow.saveAndAct(this, 'focus', (name, api, automaticName) => this.saveFlowSnapshot(name, api, automaticName), this._resultImageActionCurrent());
  },
  onPrimaryPatternAction() { return this.data.boxId ? this.onEnterFocusMode() : this.onSaveToMyPatterns(); },
  onSaveToMyPatterns() {
    return flow.saveAndAct(this, 'save', (name, api, automaticName) => this.saveFlowSnapshot(name, api, automaticName), this._resultImageActionCurrent());
  },
  onConfirmSavePattern() { return this.onSaveToMyPatterns(); },
  onNameInput(e) { this.setData({ patternNameInput: e.detail.value || '' }); },
  onCloseNameModal() { this.setData({ showNameModal: false }); },

  _showCapacityFullIfNeeded(result) {
    showCapacityFullIfNeeded(result, { type: 'box' });
  },

  onSaveToHistory() {
    if (this._stableDocument) {
      if (this.data.historyId) { wx.showToast({ title: '已保存到时光机', icon: 'none' }); return; }
      return this.onRetryStableSave();
    }
    ensureProfileComplete().then((ok) => {
      if (!ok) return;
      const mappedPixelData = this._getMappedForPersistence();
      const { gridSize, brandName, colorCount, isSaved, boxId } = this.data;
      
      // 判断是否在图纸箱
      if (!isSaved || !boxId) {
        wx.showModal({
          title: '提示',
          content: '请先保存到图纸箱，再保存到时光机',
          showCancel: false,
          confirmText: '我知道了'
        });
        return;
      }
      
      this._ownedRequest.post('/history/save', {
        sourceType: 'LOCAL',
        brand: brandName,
        colorCount: colorCount,
        gridSize: gridSize,
        mappedPixelData: JSON.stringify(mappedPixelData || []),
        boxId: boxId,
      })
        .then(() => {
          wx.showToast({ title: '已保存到时光机', icon: 'success' });
        })
        .catch(() => {
          wx.showToast({ title: '保存失败', icon: 'none' });
        });
    });
  },

  // ========== 结果页内置生成流程（替代 generating 页面） ==========
  startGenerateFlow(options) {
    const mode = String((options && options.mode) || '').toLowerCase() === 'ai' ? 'ai' : 'image';
    this._resultCanvas2dRetryCount = 0;
    this._patternCanvas2dRetryCount = 0;
    this.setData({
      generatingMode: mode,
      showGeneratingOverlay: true,
      generatingTimeout: false,
      generatingLoadingText: mode === 'ai' ? 'AI 正在生成…' : '正在采样图片...',
      isHydrated: false,
      renderedResultUrl: '',
      renderedPatternUrl: ''
    });
    this._holdOverlayUntilRendered = true;
    this._overlayWaitForResult = false;
    this._overlayWaitForPattern = false;

    this._armGeneratingWaitTimer();

    if (this._generateTimeoutTimer) {
      clearTimeout(this._generateTimeoutTimer);
      this._generateTimeoutTimer = null;
    }

    if (mode === 'ai') {
      const prompt = decodeURIComponent((options && options.prompt) || '');
      const style = decodeURIComponent((options && options.style) || '');
      const size = parseInt(options && options.size, 10) || 24;
      this.startAiGenerateInResult(prompt, style, size);
      return;
    }

    const imageUrl = decodeURIComponent((options && options.imageUrl) || '');

    diagnostics.log('[result] startGenerateFlow params', {
      mode,
      imageUrl: imageUrl ? imageUrl.slice(0, 100) : '',
      gridSize: parseInt(options && options.gridSize, 10) || 64,
      brand: decodeURIComponent((options && options.brand) || 'MARD')
    });

    if (!imageUrl) {
      diagnostics.error('[result] startGenerateFlow imageUrl is empty');
      this._finishGeneratingOverlay();
      wx.showModal({
        title: '图片丢失',
        content: '图片路径为空，请重新选择图片',
        showCancel: false,
        success: () => wx.navigateBack({ delta: 1 })
      });
      return;
    }

    const gridSize = parseInt(options && options.gridSize, 10) || 64;
    const brand = decodeURIComponent((options && options.brand) || 'MARD');
    const colorCount = parseInt(options && options.colorCount, 10) || 0;
    const pixelationMode = decodeURIComponent((options && options.pixelationMode) || 'dominant');
    const parsedThreshold = parseInt(options && options.similarityThreshold, 10);
    const similarityThreshold = Number.isNaN(parsedThreshold) ? 0 : parsedThreshold;
    const mirrorOn = String((options && options.mirrorOn) || '0') === '1';
    const flowId = decodeURIComponent((options && options.flowId) || '');

    this._beginFlowTrace({
      mode,
      routeImageType: getPathType(imageUrl),
      gridSize,
      brand,
      flowId: flowId || null
    });

    this._traceFlow('startGenerateFlow:init', {
      mode,
      hasImageUrl: !!imageUrl,
      gridSize,
      brand,
      colorCount,
      pixelationMode,
      similarityThreshold,
      mirrorOn,
      flowId: flowId || null
    });

    this.startImageGenerateInResult(imageUrl, gridSize, brand, colorCount, pixelationMode, similarityThreshold, mirrorOn, flowId);
  },

  _setGeneratingText(text) {
    this.setData({ generatingLoadingText: text || '正在处理...' });
  },

  _beginFlowTrace(meta = {}) {
    this._flowSessionId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    this._flowStep = 0;
    this._traceFlow('trace:begin', meta);
  },

  _traceFlow(stage, extra = {}) {
    if (!this._flowSessionId) {
      this._flowSessionId = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      this._flowStep = 0;
    }
    this._flowStep = (this._flowStep || 0) + 1;
    diagnostics.log('[result][flow]', {
      sid: this._flowSessionId,
      step: this._flowStep,
      stage,
      ts: Date.now(),
      activeTab: this.data.activeTab,
      isHydrated: this.data.isHydrated,
      overlay: this.data.showGeneratingOverlay,
      pending: this._pendingRenderCount,
      hasResultTemp: !!this.data.renderedResultUrl,
      hasPatternTemp: !!this.data.renderedPatternUrl,
      ...extra
    });
  },

  _finishGeneratingOverlay() {
    diagnostics.log('[result][overlay] finish requested', {
      hold: !!this._holdOverlayUntilRendered,
      waitResult: !!this._overlayWaitForResult,
      waitPattern: !!this._overlayWaitForPattern,
      pending: this._pendingRenderCount
    });

    if (this._overlaySafetyTimer) {
      clearTimeout(this._overlaySafetyTimer);
      this._overlaySafetyTimer = null;
    }
    if (this._generateTimeoutTimer) {
      clearTimeout(this._generateTimeoutTimer);
      this._generateTimeoutTimer = null;
    }
    this.setData({
      showGeneratingOverlay: false,
      generatingTimeout: false,
      generatingLoadingText: '正在处理...'
    });
    this._holdOverlayUntilRendered = false;
    this._overlayWaitForResult = false;
    this._overlayWaitForPattern = false;
  },

  onGoMyPatterns() {
    this._finishGeneratingOverlay();
    flowNavigation.open('/pages/my-patterns/my-patterns');
  },

  _armGeneratingWaitTimer() {
    if (this._overlaySafetyTimer) clearTimeout(this._overlaySafetyTimer);
    this._overlaySafetyTimer = null;
    if (!this.data.showGeneratingOverlay) return;
    this._overlaySafetyTimer = setTimeout(() => {
      this._overlaySafetyTimer = null;
      if (this.data.showGeneratingOverlay) this.setData({ generatingTimeout: true });
    }, 12000);
  },

  onKeepWaiting() {
    if (!this.data.showGeneratingOverlay) return;
    this.setData({ generatingTimeout: false });
    this._armGeneratingWaitTimer();
  },

  startAiGenerateInResult(prompt, style, size) {
    this._setGeneratingText('AI 正在生成…');

    this._generateTimeoutTimer = setTimeout(() => {
      this.setData({ generatingTimeout: true });
    }, 30000);

    this._ownedRequest.post('/bead/pattern-ai-text', { prompt, style, size })
      .then((data) => {
        const mapped = (data && data.mappedPixelData) ? data.mappedPixelData : [];

        const closeOverlayAndLoad = () => {
          this._finishGeneratingOverlay();
          this.loadDataFromUrl({
            taskId: '',
            originalUrl: encodeURIComponent((data && (data.originalUrl || data.sourceUrl || '')) || ''),
            resultUrl: encodeURIComponent((data && data.resultUrl) || ''),
            patternUrl: encodeURIComponent((data && data.patternUrl) || ''),
            colorStats: encodeURIComponent((data && data.colorStats) || ''),
            gridSize: String((data && data.gridSize) || size || 24),
            brand: encodeURIComponent((data && data.brand) || 'MARD'),
            colorCount: String((data && data.colorCount) || 0),
            sourceType: 'AI'
          });
        };

        if (!mapped.length) {
          closeOverlayAndLoad();
          return;
        }

        this._ownedRequest.post('/history/save', {
          sourceType: 'AI',
          brand: (data.brand || 'MARD'),
          colorCount: Number(data.colorCount || 0),
          name: 'AI记录#' + Date.now(),
          gridSize: Number(data.gridSize || size || 24),
          mappedPixelData: JSON.stringify(mapped),
          sourceUrl: data.originalUrl || data.sourceUrl || ''
        })
          .catch((err) => {
            diagnostics.warn('[result-ai] 自动保存时光机失败，不影响结果页', err);
          })
          .finally(closeOverlayAndLoad);
      })
      .catch((err) => {
        this._finishGeneratingOverlay();
        if (err && err.message === 'PROFILE_INCOMPLETE') {
          wx.navigateBack({ delta: 1, fail: () => flowNavigation.open('/pages/convert/convert') });
          return;
        }
        wx.showModal({
          title: 'AI生成失败',
          content: (err && err.message) ? err.message : '请稍后重试',
          showCancel: false,
          success: () => wx.navigateBack({ delta: 1 })
        });
      });
  },

  onRetryStableSave() { return require('../../utils/stable-pattern').retrySave(this); },
  startImageGenerateInResult(imageUrl, gridSize, brand, colorCount, pixelationMode, similarityThreshold, mirrorOn, flowId) {
    if (appConfig.USE_STABLE_PATTERN_V1) return require('../../utils/stable-pattern').convert(this, imageUrl, gridSize, brand, colorCount, pixelationMode, mirrorOn);
    this._flowId = flowId || this._flowId || '';
    const analyticsStartAt = Date.now();
    this._setGeneratingText('正在采样图片...');
    this._traceFlow('imageFlow:start', {
      imageUrlType: getPathType(imageUrl),
      gridSize,
      brand,
      colorCount,
      pixelationMode,
      similarityThreshold,
      mirrorOn,
      flowId: this._flowId || null
    });

    this._generateTimeoutTimer = setTimeout(() => {
      this._traceFlow('imageFlow:timeout-60s');
      this.setData({ generatingTimeout: true });
    }, 60000);

    const prepareImageForSampling = (imgUrl) => {
      if (!mirrorOn || !imgUrl) return Promise.resolve(imgUrl);
      return new Promise((resolve) => {
        this.ensureMirroredOriginalUrl(imgUrl, (mirroredUrl) => {
          resolve(mirroredUrl || imgUrl);
        });
      });
    };

    const runLegacyFlow = () => {
      let samplingImageUrl = imageUrl;
      prepareImageForSampling(imageUrl)
      .then((path) => {
        samplingImageUrl = path;
        this._traceFlow('imageFlow:sample-ready', {
          samplingImageUrlType: getPathType(path),
          samplingImageUrlLen: path ? String(path).length : 0
        });
        return this._sampleImage(path, gridSize, pixelationMode);
      })
      .then((rgbGrid) => {
        this._traceFlow('imageFlow:sample-grid-ok', {
          rows: Array.isArray(rgbGrid) ? rgbGrid.length : -1,
          cols: Array.isArray(rgbGrid) && rgbGrid[0] ? rgbGrid[0].length : -1
        });
        this._setGeneratingText('匹配颜色...');
        return this._matchColors(rgbGrid, brand, colorCount, pixelationMode);
      })
      .then((matchedGrid) => {
        this._traceFlow('imageFlow:match-colors-ok', {
          rows: Array.isArray(matchedGrid) ? matchedGrid.length : -1,
          cols: Array.isArray(matchedGrid) && matchedGrid[0] ? matchedGrid[0].length : -1
        });
        this._setGeneratingText('生成图案数据...');
        return this._convertToMappedPixelData(matchedGrid);
      })
      .then((mappedResult) => {
        this._setGeneratingText('合并相近色号...');
        return this._mergeSimilarMappedColors(mappedResult, similarityThreshold);
      })
      .then((mappedResult) => {
        const mappedPixelData = mappedResult.mappedPixelData || [];
        const colorStats = mappedResult.colorStats || [];
        this._traceFlow('imageFlow:merge-ok', {
          mappedLen: mappedPixelData.length,
          colorStatsLen: colorStats.length
        });
        const converted = this._deriveLegacyFromMapped(mappedPixelData);

        const buildResult = () => {
          this._traceFlow('imageFlow:buildResult', {
            mappedLen: mappedPixelData.length,
            colorStatsLen: colorStats.length
          });

          const displayOriginalUrl = sourceImageUrl || '';
          const resultData = {
            id: 'BP' + Date.now().toString(36) + Math.random().toString(36).substr(2, 6).toUpperCase(),
            resultToken: 'RT' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10),
            gridSize,
            brand,
            colorCount: colorStats.length,
            sourceType: 'LOCAL',
            mirrorOn: !!mirrorOn,
            originalUrl: displayOriginalUrl,
            sourceUrl: '',
            mappedPixelData,
            colorStats,
            gridData: converted.gridData || [],
            colorPalette: converted.colorPalette || [],
            rgbData: converted.rgbData || []
          };

          diagnostics.log('[result] buildResult resultData 创建完成', {
            'originalUrl': resultData.originalUrl,
            'originalUrl.length': resultData.originalUrl ? resultData.originalUrl.length : 0,
            'sourceUrl': resultData.sourceUrl,
            'sourceUrl.length': resultData.sourceUrl ? resultData.sourceUrl.length : 0
          });

          return this._ownedRequest.post('/history/save', {
            sourceType: 'LOCAL',
            brand,
            colorCount: colorStats.length,
            name: '记录#' + Date.now(),
            gridSize,
            mappedPixelData: JSON.stringify(mappedPixelData),
            sourceUrl: ''
          }).then((history) => {
            if (history && history.id) resultData.historyId = history.id;
            diagnostics.log('[result] 时光机保存成功，historyId:', history && history.id);
          }).catch((err) => {
            diagnostics.error('[result] 时光机保存失败', err);
          }).finally(() => {
            this._traceFlow('imageFlow:loadDataFromMemory:start', {
              hasResult: !!resultData.resultToken,
              historyId: resultData.historyId || null,
              hasRgbData: !!(resultData.rgbData && resultData.rgbData.length),
              hasGridData: !!(resultData.gridData && resultData.gridData.length),
              hasPalette: !!(resultData.colorPalette && resultData.colorPalette.length)
            });
            diagnostics.log('[result] 准备调用 loadDataFromMemory，originalUrl:', resultData.originalUrl ? resultData.originalUrl.slice(0, 100) : '(空)');
            this.loadDataFromMemory(resultData);
          });
        };

        analytics.track('convert_generate_result', {
          result: 'success',
          duration_ms: Date.now() - analyticsStartAt,
          pattern_source: 'free_convert',
          size: gridSize,
          bead_brand: brand,
          color_count: colorCount
        }, { immediate: true });
        return buildResult();
      })
      .catch((err) => {
        this._traceFlow('imageFlow:failed', {
          errMsg: err && err.message ? err.message : String(err || '')
        });
        this._finishGeneratingOverlay();
        analytics.track('convert_generate_result', {
          result: 'fail',
          fail_reason: 'generate_fail',
          duration_ms: Date.now() - analyticsStartAt,
          pattern_source: 'free_convert',
          size: gridSize,
          bead_brand: brand,
          color_count: colorCount
        }, { immediate: true });
        if (err && err.message === 'PROFILE_INCOMPLETE') {
          wx.navigateBack({ delta: 1, fail: () => flowNavigation.open('/pages/convert/convert') });
          return;
        }
        wx.showModal({
          title: '生成失败',
          content: (err && err.message) ? err.message : '请稍后重试',
          showCancel: false,
          success: () => wx.navigateBack({ delta: 1 })
        });
      });
    };

    if (appConfig && appConfig.USE_EXPERIMENTAL_PATTERN_PROCESSING) {
      let experimentalSourceImageUrl = imageUrl;
      this._setGeneratingText('正在生成优化图纸...');
      prepareImageForSampling(imageUrl)
        .then((path) => {
          experimentalSourceImageUrl = path;
          this._traceFlow('imageFlow:experimental-start', {
            imageUrlType: getPathType(path),
            gridSize,
            brand,
            colorCount,
            similarityThreshold,
            mirrorOn
          });
          return this._ownedRequest.postPatternExperiment(path, {
            brand,
            colorCount: Number(colorCount || 0),
            gridSize: Number(gridSize || 48),
            similarityThreshold: Number(similarityThreshold || 0),
            mirror: !!mirrorOn
          });
        })
        .then((processed) => {
          const mappedPixelData = processed && processed.mappedPixelData ? processed.mappedPixelData : [];
          const colorStats = processed && processed.colorList ? processed.colorList : [];
          const converted = this._deriveLegacyFromMapped(mappedPixelData);
          const finalGridSize = (processed && processed.metrics && processed.metrics.rows)
            ? Math.max(Number(processed.metrics.rows || 0), Number(processed.metrics.cols || 0))
            : gridSize;

          const buildExperimentalResult = () => {
            const resultData = {
              id: 'BP' + Date.now().toString(36) + Math.random().toString(36).substr(2, 6).toUpperCase(),
              resultToken: 'RT' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10),
              gridSize: finalGridSize,
              brand,
              colorCount: colorStats.length,
              sourceType: 'LOCAL',
              mirrorOn: !!mirrorOn,
              originalUrl: experimentalSourceImageUrl || '',
              sourceUrl: '',
              mappedPixelData,
              colorStats,
              gridData: (processed && processed.gridData) || converted.gridData || [],
              colorPalette: (processed && processed.colorPalette) || converted.colorPalette || [],
              rgbData: converted.rgbData || []
            };

            return this._ownedRequest.post('/history/save', {
              sourceType: 'LOCAL',
              brand,
              colorCount: colorStats.length,
              name: '记录#' + Date.now(),
              gridSize: finalGridSize,
              mappedPixelData: JSON.stringify(mappedPixelData),
              sourceUrl: ''
            }).then((history) => {
              if (history && history.id) resultData.historyId = history.id;
            }).catch((err) => {
              diagnostics.error('[result] experimental history save failed', err);
            }).finally(() => {
              analytics.track('convert_generate_result', {
                result: 'success',
                duration_ms: Date.now() - analyticsStartAt,
                pattern_source: 'free_convert_experimental',
                size: finalGridSize,
                bead_brand: brand,
                color_count: colorStats.length
              }, { immediate: true });
              this._traceFlow('imageFlow:experimental-load', {
                mappedLen: mappedPixelData.length,
                colorStatsLen: colorStats.length,
                gridSize: finalGridSize
              });
              this.loadDataFromMemory(resultData);
            });
          };

          return buildExperimentalResult();
        })
        .catch((err) => {
          diagnostics.warn('[result] experimental processing failed, fallback to legacy flow', err);
          this._traceFlow('imageFlow:experimental-fallback', {
            errMsg: err && err.message ? err.message : String(err || '')
          });
          runLegacyFlow();
        });
      return;
    }

    runLegacyFlow();
  },

  _rgbToHex(r, g, b) {
    return '#' + [r, g, b].map((x) => ('0' + Math.max(0, Math.min(255, x)).toString(16)).slice(-2)).join('').toUpperCase();
  },

  async _sampleImage(imagePath, gridSize, mode) {
    const ticket = patternOp.begin(this);
    const info = await patternOp.imageInfo(imagePath); ticket.check();
    if (info.orientation && info.orientation !== 'up') throw new Error('图片方向未归正，请重新选择');
    const ratio = info.width / info.height;
    const width = ratio >= 1 ? 512 : Math.max(1, Math.round(512 * ratio));
    const height = ratio >= 1 ? Math.max(1, Math.round(512 / ratio)) : 512;
    const { canvas, ctx } = await patternOp.bounded(init2dCanvas(this, '#beadSampleCanvas')); ticket.check();
    try {
      resize2dCanvas({ canvas, ctx, width, height, dpr: 1 });
      const image = await patternOp.loadImage(canvas, imagePath); ticket.check();
      ctx.clearRect(0, 0, width, height); ctx.drawImage(image, 0, 0, width, height);
      const pixels = ctx.getImageData(0, 0, width, height);
      return this._sampleGrid(pixels.data, width, height, gridSize, mode);
    } finally { resize2dCanvas({ canvas, ctx, width: 1, height: 1, dpr: 1 }); }
  },

  _sampleGrid(data, sw, sh, gridSize, mode) {
    return colorMatcher.sampleGrid(data, sw, sh, gridSize, mode);
  },

  _colorDistance(colorA, colorB) {
    return colorMatcher.colorDistance(colorA, colorB);
  },

  _calcColorStats(mappedPixelData) {
    return colorMatcher.calcColorStats(mappedPixelData);
  },

  _mergeSimilarMappedColors(mappedResult, threshold) {
    return colorMatcher.mergeSimilarColors(mappedResult, threshold);
  },

  _matchColors(rgbGrid, brand, colorCount, mode) {
    return colorMatcher.matchColors(rgbGrid, brand, colorCount, mode);
  },

  _convertToMappedPixelData(matchedGrid) {
    return colorMatcher.convertToMappedPixelData(matchedGrid);
  },

  onBack() {
    wx.navigateBack({ delta: 1, fail: () => flowNavigation.open('/pages/convert/convert') });
  },

  onUnload() {
    this._invalidateResultExports();
    this._savedResultLoad = null;
    this._pendingSavedResultRoute = null;
    this._cancelOriginalPrefetch();
    this._finishGeneratingOverlay();
    // 清除渲染超时定时器，防止内存泄漏
    if (this._renderTimeout) {
      clearTimeout(this._renderTimeout);
      this._renderTimeout = null;
    }
    if (this._resultRenderTimeout) {
      clearTimeout(this._resultRenderTimeout);
      this._resultRenderTimeout = null;
    }
    if (this._patternRenderTimeout) {
      clearTimeout(this._patternRenderTimeout);
      this._patternRenderTimeout = null;
    }

    ['#resultExport2dComp', '#patternExport2dComp', '#resultCanvas2dComp'].forEach((selector) => {
      releaseCanvas2dComp(this.selectComponent(selector));
    });

    Object.keys(canvasCache).forEach((key) => {
      const cached = canvasCache[key];
      if (cached && cached.ctx && cached.canvas) {
        try {
          cached.ctx.setTransform(1, 0, 0, 1, 0, 0);
          cached.ctx.clearRect(0, 0, cached.canvas.width || 1, cached.canvas.height || 1);
          cached.canvas.width = 1;
          cached.canvas.height = 1;
        } catch (_) {}
      }
      delete canvasCache[key];
    });

    const app = getApp();
    if (patternOp.current(this) && this._routeResultToken && patternOp.currentHandoff(this._routeResultToken)
        && app && app.globalData && app.globalData.resultDataMap) {
      delete app.globalData.resultDataMap[this._routeResultToken];
      try { storage.remove('resultData:' + this._routeResultToken); } catch (_) {}
    }
    if (patternOp.current(this) && app && app.globalData && app.globalData.pendingResultData
        && patternOp.currentHandoff(app.globalData.pendingResultData.resultToken)) {
      const pendingToken = app.globalData.pendingResultData.resultToken || '';
      if (!this._routeResultToken || pendingToken === this._routeResultToken) {
        app.globalData.pendingResultData = null;
      }
    }

    this.setData({
      mappedPixelData: [],
      gridData: [],
      rgbData: [],
      colorPalette: [],
      colorStats: [],
      canvas2dReadyMap: {},
      renderedPatternUrl: '',
      renderedResultUrl: '',
      currentPreviewUrl: '',
      warmedOriginalUrl: '',
      mirroredOriginalUrl: ''
    });
  },

  onCanvas2dReady(e) {
    const detail = (e && e.detail) || {};
    const canvasId = detail.canvasId || '';
    if (!canvasId) return;

    diagnostics.log('[result][canvas2d] onCanvas2dReady', {
      canvasId,
      width: detail.width,
      height: detail.height,
      dpr: detail.dpr,
      activeTab: this.data.activeTab
    });

    const readyMap = Object.assign({}, this.data.canvas2dReadyMap || {});
    readyMap[canvasId] = {
      ready: true,
      width: detail.width || 0,
      height: detail.height || 0,
      dpr: detail.dpr || 1
    };

    this.setData({ canvas2dReadyMap: readyMap });

    if (canvasId === 'patternExport2d' || canvasId === 'resultExport2d') {
      return;
    }

    if (canvasId === 'resultCanvas2d' && !this.data.renderedResultUrl) {
      setTimeout(() => this._ensureResultCanvasReady(true), 20);
    }
  },

  noop() {}
}));
