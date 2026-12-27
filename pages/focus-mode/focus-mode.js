// 沉浸式拼豆页面 - Canvas 2D 版本
const request = require('../../utils/request');
const { drawImmersiveBase, drawImmersiveText, drawImmersiveGridLines, getTextColor } = require('../../utils/canvas2d/renderers/immersiveRenderer');
const { getScheduler } = require('../../utils/canvas2d/renderScheduler');
const storage = require('../../utils/storage');
const { withMaterialRgb } = require('../../utils/material-color');
const analytics = require('../../utils/analytics');
const saveProtocol = require('../../utils/save-protocol');
const accountIdentity = require('../../utils/account-identity');
const progressRecovery = require('../../utils/focus-progress-recovery');

const CHANGED_FOCUS_DRAWING = '图纸已更新，请返回核对最新画稿后再开始拼豆';
const INVALID_FOCUS_COLOR = '图纸材料颜色不完整，请返回核对图纸';
const INCONSISTENT_FOCUS_GRID = '图纸尺寸与网格不一致，请返回重新打开图纸';

function focusRgb(cell) {
  const color = withMaterialRgb(cell);
  const channels = [color.r, color.g, color.b].map(value =>
    typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN);
  if (!channels.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) {
    throw new Error(INVALID_FOCUS_COLOR);
  }
  const [r, g, b] = channels;
  return { r, g, b };
}

const PINCH_PREVIEW_RENDER_INTERVAL_MS = 96;
const PINCH_PREVIEW_SCALE_DELTA = 0.08;
const EDGE_BACK_GESTURE_WIDTH = 24;
const READABLE_FOCUS_CELL_PX = 24;

Page({
  data: {
    gridSize: 32,
    gridWidth: 32,
    gridHeight: 32,
    canvasWidth: 320,
    canvasHeight: 320,
    boardCanvasWidth: 320,
    boardCanvasHeight: 320,
    canvasError: '',
    loadError: '',
    focusStartError: '',
    focusProgressError: '',
    progressSaving: false,
    canvasSize: 320,
    displayWidth: 320,
    displayHeight: 320,
    boardInset: 0,
    boardCanvasSize: 320,
    gridData: [],
    palette: [],
    tab: 'color',
    highlightId: '',
    contrast: 50,
    completedMap: {},
    rowList: [],
    colList: [],
    remainingByColor: {},
    canvasReady: false,
    textCanvasReady: false,
    gridCanvasReady: false,
    loading: true,
    panelExpanded: false,
    panelHeight: 360,
  },
  _canvas: null,
  _ctx: null,
  _dpr: 1,
  _textCanvas: null,
  _textCtx: null,
  _textDpr: 1,
  _gridCanvas: null,
  _gridCtx: null,
  _gridDpr: 1,
  _hRun: [],
  _vRun: [],
  
  // 视口
  _viewScale: 1,
  _viewOffsetX: 0,
  _viewOffsetY: 0,
  _maxScale: 3,
  _minScale: 1,
  _containerRect: null,

  // 触摸相关
  _isPinching: false,
  _isDragging: false,
  _touchStartDistance: 0,
  _touchStartScale: 1,
  _touchStartOffsetX: 0,
  _touchStartOffsetY: 0,
  _touchStartCenterX: 0,
  _touchStartCenterY: 0,
  _pinchContentX: 0,
  _pinchContentY: 0,
  _dragStartX: 0,
  _dragStartY: 0,
  _lastTapTime: 0,
  _lastTapX: 0,
  _lastTapY: 0,
  _rpxToPx: 1,
  _panelTouchStartY: null,
  _panelStartHeight: null,
  _panelMoved: false,
  _windowWidth: 375,
  _windowHeight: 667,
  _renderResizeTimer: null,
  _destroyed: false,
  _scheduler: null,
  _systemDpr: 1,
  _pinchPreviewRenderTimer: null,
  _pendingPinchPreviewScale: null,
  _lastPinchPreviewScale: 1,
  _lastPinchPreviewRenderAt: 0,
  _edgeBackGesture: false,

  onLoad(options) {
    this._destroyed = false;
    this._focusVisible = true;
    this._focusInteractionEpoch = 0;
    this._resetModalPending = false;
    this._verifiedFocusBoxId = null;
    this._displayedDrawingRevision = null;
    this._focusStartRecorded = false;
    this._focusStartInFlight = false;
    this._focusOwner = storage.get(storage.KEYS.SESSION_ID, '');
    this._focusRequest = request.forOwner(this._focusOwner, () => this._focusCurrent());
    // A queued save may finish after this page closes, but never under another account.
    this._progressRequest = request.forOwner(this._focusOwner, () => this._progressOwnerCurrent());
    this._pendingProgress = null;
    this._dispatchedProgress = null;
    this._progressWriteToken = null;
    this._progressSavePromise = null;
    this._acknowledgedProgress = '';
    this._backPending = false;
    const info = wx.getSystemInfoSync();
    this._rpxToPx = info.windowWidth / 750;
    this._windowWidth = info.windowWidth;
    this._windowHeight = info.windowHeight;
    this._scheduler = getScheduler();
    this._systemDpr = info.pixelRatio || 1;

    // 动态计算导航栏高度（与 page-nav-bar 组件逻辑完全一致）
    const statusBarHeight = info.statusBarHeight || 20;
    const menuButton = wx.getMenuButtonBoundingClientRect();
    let navBarHeight;
    if (menuButton) {
      const menuCenter = menuButton.top + menuButton.height / 2;
      const navTop = Math.max(statusBarHeight, menuCenter - 22);
      navBarHeight = navTop + 44 + 8;
    } else {
      navBarHeight = statusBarHeight + 8 + 44 + 8;
    }

    // 底部安全区（iPhone X+ 的 Home Indicator）
    let safeAreaBottom = 0;
    if (info.safeArea && typeof info.safeArea.bottom === 'number' && typeof info.screenHeight === 'number') {
      safeAreaBottom = Math.max(0, info.screenHeight - info.safeArea.bottom);
    }

    // 底部面板高度：紧凑态 rpx → px，并限制不超过屏幕 55%
    const maxPanelRpx = Math.floor(info.windowHeight * 0.55 / this._rpxToPx);
    const compactPanelRpx = Math.min(this._getCompactPanelHeight(), maxPanelRpx);
    this._compactPanelRpx = compactPanelRpx;
    this._navBarHeight = navBarHeight;
    this._safeAreaBottom = safeAreaBottom;

    // 可视区域 = 窗口高度 - 导航栏 - 底部面板（含安全区）
    const displayWidth = Math.floor(info.windowWidth - 32);
    const displayHeight = this._panelViewportHeight(compactPanelRpx);

    // 画布内容（网格）最大尺寸
    const maxSize = Math.max(1, Math.min(info.windowWidth - 48, displayHeight - 16, 600));
    const canvasSize = Math.floor(maxSize);

    this.setData({
      canvasSize,
      displayWidth,
      displayHeight,
      boardCanvasSize: canvasSize,
      panelHeight: compactPanelRpx
    });

    // 加载数据
    this._loadData(options);
  },

  onReady() { return this._ensureCanvasReady(); },
  onShow() {
    this._focusVisible = true;
    if (!this._focusCurrent()) {
      this._gridData = []; this._boxId = null; this._verifiedFocusBoxId = null;
      this._pendingProgress = null;
      this._dispatchedProgress = null;
      this.setData({ gridData: [], palette: [], completedMap: {}, rowList: [], colList: [], remainingByColor: {}, focusStartError: '', focusProgressError: '', progressSaving: false,
        loading: false, loadError: '登录状态已变化，请返回重新进入图纸', canvasError: '' });
      [this._ctx, this._textCtx, this._gridCtx].forEach(ctx => {
        if (!ctx) return;
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, 4096, 4096); ctx.restore();
      });
    } else {
      if (this._verifiedFocusBoxId) this._recordFocusStart();
      if (this._pendingProgress) this._flushProgress();
    }
  },
  onHide() {
    this._focusVisible = false;
    ++this._focusInteractionEpoch;
    this._resetModalPending = false;
    if (this._pendingProgress) this._flushProgress();
  },
  _focusCurrent() { return !this._destroyed && !!this._focusOwner && this._focusOwner === storage.get(storage.KEYS.SESSION_ID, ''); },
  _focusInteractive() { return this._focusCurrent() && this._focusVisible !== false; },
  _progressOwnerCurrent() { return !!this._focusOwner && this._focusOwner === storage.get(storage.KEYS.SESSION_ID, '')
    && progressRecovery.sameIdentity(this._progressIdentity, accountIdentity.current()); },
  async _ensureCanvasReady() {
    if (!this._focusCurrent() || this.data.loadError || this._focusCanvasInitializing) return false;
    this._focusCanvasInitializing = true;
    this.setData({ canvasError: '' });
    let timer;
    try {
      const init = Promise.all(['#immersiveCanvas', '#immersiveTextCanvas', '#immersiveGridCanvas'].map(id => {
        const component = this.selectComponent(id);
        if (!component || typeof component.init !== 'function') throw new Error('CANVAS_UNAVAILABLE');
        return component.init();
      }));
      await Promise.race([init, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('CANVAS_TIMEOUT')), 15000); })]);
      if (!this._focusCurrent() || this.data.loadError) return false;
      this._refreshCanvasContexts();
      if (!this._ctx || !this._textCtx || !this._gridCtx) throw new Error('CANVAS_NOT_READY');
      this.setData({ canvasReady: true, textCanvasReady: true, gridCanvasReady: true, canvasError: '' });
      this._measureContainerRect(() => { if (this._focusCurrent()) this._resizeCanvasToBoardSize(true); });
      return true;
    } catch (_) {
      if (this._focusCurrent() && !this.data.loadError) this.setData({ canvasError: '画布未能显示，点此重试' });
      return false;
    } finally { clearTimeout(timer); this._focusCanvasInitializing = false; }
  },
  onRetryCanvas() { return this._ensureCanvasReady(); },

  onUnload() {
    this._saveProgress();
    this._destroyed = true;
    this._focusVisible = false;
    ++this._focusInteractionEpoch;
    this._resetModalPending = false;
    if (this._renderResizeTimer) {
      clearTimeout(this._renderResizeTimer);
      this._renderResizeTimer = null;
    }
    this._clearPinchPreviewRenderTimer();
  },

  // ========== 数据加载 ==========
  _showLoadFailure(title, epoch = this._focusInteractionEpoch) {
    if (!this._focusCurrent()) return;
    this.setData({ loading: false, loadError: [INVALID_FOCUS_COLOR, CHANGED_FOCUS_DRAWING, INCONSISTENT_FOCUS_GRID].includes(title) ? title : '图纸未能加载，点此返回后重试' });
    if (!this._focusInteractive() || epoch !== this._focusInteractionEpoch) return;
    wx.showToast({ title, icon: 'none' });
    // Let the user leave explicitly; a failed load must never pop a later route.
  },

  _loadData(options) {
    const storageKey = options.storageKey;
    const candidateId = options.boxId == null ? '' : String(options.boxId);
    const boxId = require('../../utils/save-protocol').decimal(candidateId, false) ? candidateId : null;

    if (storageKey) {
      this._loadFromStorage(storageKey);
    } else if (boxId) {
      this._loadFromBoxId(boxId, options.expectedDrawingRevision);
    } else {
      this._showLoadFailure('数据加载失败');
    }
  },

  _loadFromStorage(storageKey) {
    try {
      const data = storage.getJSON(storageKey, null);
      if (!data) throw new Error('数据不存在');
      
      this._initWithData(data);
    } catch (e) {
      console.error('加载数据失败:', e);
      this._showLoadFailure(e && e.message === INVALID_FOCUS_COLOR ? INVALID_FOCUS_COLOR : '数据加载失败');
    }
  },

  _loadFromBoxId(boxId, expectedDrawingRevision) {
    const epoch = this._focusInteractionEpoch;
    return this._focusRequest.get('/box/detail/' + boxId)
      .then((box) => {
        if (!this._focusCurrent()) return;
        if (!box || !require('../../utils/save-protocol').wireId(box.id) || String(box.id) !== String(boxId)) throw new Error('图纸不存在');
        
        if (expectedDrawingRevision !== undefined && (!saveProtocol.decimal(expectedDrawingRevision, true)
            || box.drawingRevision !== expectedDrawingRevision)) {
          this._showLoadFailure(CHANGED_FOCUS_DRAWING, epoch);
          return;
        }
        const mappedPixelData = this._parseMappedData(box.mappedPixelData);
        if (!require('../../utils/pattern-edit-guard').matchesSavedExperienceGrid(box, mappedPixelData)) {
          this._showLoadFailure(INCONSISTENT_FOCUS_GRID, epoch);
          return;
        }
        const progressWriteToken = saveProtocol.writeToken(box.progressWriteToken);
        const data = {
          gridSize: box.gridSize || 32,
          mappedPixelData,
          completedMap: this._parseProgress(box.focusProgress),
          boxId: box.id,
          drawingRevision: typeof box.drawingRevision === 'string' ? box.drawingRevision : null,
          progressWriteToken
        };
        
        // Loading a saved pattern restores its actual progress. Explicit reset stays in onResetAll.
        const recovered = this._openProgressRecovery(data);
        const restored = recovered && (recovered.waiting || recovered.dispatched.snapshot);
        this._confirmRestoreProgress(recovered ? {
          ...recovered.view, progressWriteToken: recovered.progressWriteToken,
          completedMap: this._parseProgress(restored.focusProgress)
        } : data);
        if (recovered) {
          this._pendingProgress = recovered.waiting;
          this._dispatchedProgress = recovered.dispatched;
          this._acknowledgedProgress = recovered.acknowledgedProgress;
          this.setData({ focusProgressError: '已恢复本机未确认的进度和原图版本，点此按原请求重试；不会采用新版本覆盖。' });
        } else if (this._progressRecoveryBlocked) this._showProgressFailure(this._progressRecoveryBlocked);
        if (!this._focusCurrent() || String(this._boxId) !== String(boxId)) return;
        this._verifiedFocusBoxId = boxId;
        return this._recordFocusStart();
      })
      .catch((err) => {
        this._showLoadFailure(err && err.message === INVALID_FOCUS_COLOR ? INVALID_FOCUS_COLOR : '加载失败', epoch);
      });
  },

  async _recordFocusStart() {
    const boxId = this._verifiedFocusBoxId;
    if (!this._focusCurrent() || !boxId || String(this._boxId) !== String(boxId) || this._focusStartRecorded || this._focusStartInFlight) return;
    this._focusStartInFlight = true;
    this.setData({ focusStartError: '' });
    try {
      const body = { boxId };
      if (this._displayedDrawingRevision !== null) body.expectedDrawingRevision = this._displayedDrawingRevision;
      await this._focusRequest.post('/box/focus-start', body);
      if (!this._focusCurrent() || this._verifiedFocusBoxId !== boxId) return;
      this._focusStartRecorded = true;
    } catch (_) {
      if (this._focusCurrent() && this._verifiedFocusBoxId === boxId)
        this.setData({ focusStartError: '开始状态未保存，点此重试；当前图纸和进度已保留' });
    } finally { this._focusStartInFlight = false; }
  },
  onRetryFocusStart() { return this._recordFocusStart(); },

  _parseMappedData(data) {
    if (!data) return [];
    if (typeof data === 'string') {
      try {
        return JSON.parse(data);
      } catch (e) {
        return [];
      }
    }
    return data;
  },

  _parseProgress(progressData) {
    if (!progressData) return {};
    try {
      const data = typeof progressData === 'string' ? JSON.parse(progressData) : progressData;
      return data.completedMap || {};
    } catch (e) {
      return {};
    }
  },

  _initWithData(data) {
    if (!this._focusCurrent()) return;
    const mappedData = data.mappedPixelData || [];
    const gridHeight = mappedData.length, gridWidth = mappedData[0] && mappedData[0].length;
    if (!gridWidth || !gridHeight || gridWidth > 200 || gridHeight > 200 || !mappedData.every(row => Array.isArray(row) && row.length === gridWidth)) throw new Error('图纸数据无效');
    const gridSize = Math.max(gridWidth, gridHeight);
    const materials = new Map();
    const completedMap = data.completedMap || {};
    
    const gridData = [];
    for (let y = 0; y < gridHeight; y++) {
      const row = [];
      for (let x = 0; x < gridWidth; x++) {
        const cell = mappedData[y] && mappedData[y][x];
        if (cell && !cell.isExternal) {
          const { r, g, b } = focusRgb(cell);
          row.push({ id: cell.id, r, g, b, textColor: getTextColor(r, g, b) });
          const existing = materials.get(cell.id);
          if (existing) existing.count++;
          else materials.set(cell.id, { id: cell.id, name: cell.name || cell.id, r, g, b, hex: cell.hex || '', count: 1 });
        } else {
          row.push(null);
        }
      }
      gridData.push(row);
    }
    
    // Older progress backups may have an intact grid but lost RGB channels in their swatches.
    const colorStats = Array.isArray(data.colorStats) && data.colorStats.length
      ? data.colorStats.map(c => {
        const { r, g, b } = materials.get(c.id) || focusRgb(c);
        return { ...c, r, g, b };
      })
      : Array.from(materials.values()).sort((a, b) => b.count - a.count);
    const palette = colorStats.map(c => ({
      ...c,
      textColor: getTextColor(c.r, c.g, c.b)
    }));
    
    this._gridData = gridData;
    // Canvas and progress calculations use this logic-only alias. No WXML
    // binding consumes the cells, so avoid sending the full grid plus progress
    // across the native view bridge when a 128-cell pattern is restored.
    this.data.gridData = this._gridData;
    this._boxId = data.boxId || null;
    // This version belongs to the actual displayed grid, never a later GET.
    this._displayedDrawingRevision = require('../../utils/save-protocol').decimal(data.drawingRevision, true) ? data.drawingRevision : null;
    this._progressWriteToken = saveProtocol.writeToken(data.progressWriteToken);
    this._progressRecoveryView = JSON.parse(JSON.stringify({ boxId: saveProtocol.wireId(data.boxId),
      drawingRevision: this._displayedDrawingRevision, mappedPixelData: mappedData, colorStats }));
    this._dispatchedProgress = null;
    this._pendingProgress = null;
    this._acknowledgedProgress = JSON.stringify(this._progressSnapshot(completedMap));

    // 对齐画布尺寸到格子的整数倍，确保每个格子在物理像素上边缘清晰
    const rawCanvasSize = this.data.canvasSize;
    const snappedCanvasSize = Math.max(gridSize, Math.floor(rawCanvasSize / gridSize) * gridSize);
    const cellSize = snappedCanvasSize / gridSize;
    // Large patterns need more magnification to read counts; the material grid stays unchanged.
    this._maxScale = Math.max(3, READABLE_FOCUS_CELL_PX / cellSize);
    const boardInset = cellSize;
    const boardCanvasSize = snappedCanvasSize + boardInset * 2;
    const canvasWidth = gridWidth * cellSize, canvasHeight = gridHeight * cellSize;
    const boardCanvasWidth = canvasWidth + boardInset * 2, boardCanvasHeight = canvasHeight + boardInset * 2;

    // 初始居中：将网格内容放在全屏展示区域中央
    this._minScale = Math.min(1, this.data.displayWidth / boardCanvasWidth, this.data.displayHeight / boardCanvasHeight);
    this._viewScale = this._minScale;
    this._viewOffsetX = (this.data.displayWidth - boardCanvasWidth * this._viewScale) / 2;
    this._viewOffsetY = (this.data.displayHeight - boardCanvasHeight * this._viewScale) / 2;

    this.setData({
      gridSize,
      loadError: '',
      gridWidth, gridHeight, canvasWidth, canvasHeight, boardCanvasWidth, boardCanvasHeight,
      canvasSize: snappedCanvasSize,
      palette,
      completedMap,
      highlightId: '',
      boardInset,
      boardCanvasSize,
      loading: false
    }, () => {
      this._calcRuns();
      this._updateLists();
      // 数据加载完成后，如果 Canvas 已就绪，先 resize 再渲染
      if (this.data.canvasReady) {
        this._resizeCanvasToBoardSize(true);
      }
    });
  },

  // ========== Canvas 2D 相关 ==========
  onBaseCanvasReady(e) {
    const canvas2dComponent = this.selectComponent('#immersiveCanvas');
    if (!canvas2dComponent) return;
    const context = canvas2dComponent.getContext();
    if (!context.ready) return;
    this._canvas = context.canvas;
    this._ctx = context.ctx;
    this._dpr = context.dpr;
    this._tryCompleteCanvasInit();
  },

  onTextCanvasReady(e) {
    const canvas2dComponent = this.selectComponent('#immersiveTextCanvas');
    if (!canvas2dComponent) return;
    const context = canvas2dComponent.getContext();
    if (!context.ready) return;
    this._textCanvas = context.canvas;
    this._textCtx = context.ctx;
    this._textDpr = context.dpr;
    this.setData({ textCanvasReady: true });
    this._tryCompleteCanvasInit();
  },

  onGridCanvasReady(e) {
    const canvas2dComponent = this.selectComponent('#immersiveGridCanvas');
    if (!canvas2dComponent) return;
    const context = canvas2dComponent.getContext();
    if (!context.ready) return;
    this._gridCanvas = context.canvas;
    this._gridCtx = context.ctx;
    this._gridDpr = context.dpr;
    this.setData({ gridCanvasReady: true });
    this._tryCompleteCanvasInit();
  },

  _tryCompleteCanvasInit() {
    if (!this._focusCurrent()) return;
    if (!this._ctx || !this._textCtx || !this._gridCtx || this.data.canvasReady) return;
    this.setData({ canvasReady: true }, () => {
      this._measureContainerRect(() => {
        if (this.data.boardInset > 0) {
          this._resizeCanvasToBoardSize(true);
        } else {
          this._resizeCanvasToDisplaySize(true);
        }
      });
    });
  },

  onCanvasError(e) {
    if (this._focusCurrent()) this.setData({ canvasError: '画布未能显示，点此重试' });
  },

  _renderCanvas() {
    if (!this._focusCurrent()) return;
    if (!this._ctx || !this._textCtx || !this._gridCtx || !this.data.canvasReady) return;
    if (!this.data.gridData || this.data.gridData.length === 0) return;

    const { canvasWidth, canvasHeight, gridWidth, gridHeight, gridSize, gridData, highlightId, completedMap, contrast, tab, boardInset,
            displayWidth, displayHeight } = this.data;

    let mode = 'colorId';
    if (tab === 'row') mode = 'horizontal';
    else if (tab === 'col') mode = 'vertical';

    const vs = this._viewScale;
    const ox = this._viewOffsetX;
    const oy = this._viewOffsetY;

    // 清空三个画布（全屏展示区域）
    [this._ctx, this._textCtx, this._gridCtx].forEach((ctx, i) => {
      const dpr = i === 0 ? this._dpr : i === 1 ? this._textDpr : this._gridDpr;
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, displayWidth, displayHeight);
      ctx.restore();
    });

    // 基础层
    this._ctx.save();
    this._ctx.setTransform(this._dpr * vs, 0, 0, this._dpr * vs, ox * this._dpr, oy * this._dpr);
    drawImmersiveBase(this._ctx, {
      width: canvasWidth, height: canvasHeight, gridWidth, gridHeight, gridSize, gridData,
      highlightId, completedMap, contrast,
      boardInset: boardInset || 0,
      viewScale: vs
    });
    this._ctx.restore();

    // 网格线层
    this._gridCtx.save();
    this._gridCtx.setTransform(this._gridDpr * vs, 0, 0, this._gridDpr * vs, ox * this._gridDpr, oy * this._gridDpr);
    drawImmersiveGridLines(this._gridCtx, {
      width: canvasWidth, height: canvasHeight, gridWidth, gridHeight, gridSize,
      boardInset: boardInset || 0, gridData,
      viewScale: vs
    });
    this._gridCtx.restore();

    // 文字层
    this._textCtx.save();
    this._textCtx.setTransform(this._textDpr * vs, 0, 0, this._textDpr * vs, ox * this._textDpr, oy * this._textDpr);
    drawImmersiveText(this._textCtx, {
      width: canvasWidth, height: canvasHeight, gridWidth, gridHeight, gridSize, gridData,
      highlightId, completedMap, mode,
      hRun: this._hRun, vRun: this._vRun,
      boardInset: boardInset || 0,
      viewScale: vs
    });
    this._textCtx.restore();
  },

  _confirmRestoreProgress(data) {
    this._initWithData(data);
  },

  _forEachCanvasComponent(fn) {
    ['#immersiveCanvas', '#immersiveTextCanvas', '#immersiveGridCanvas'].forEach((selector) => {
      const comp = this.selectComponent(selector);
      if (comp) fn(comp, selector);
    });
  },

  _refreshCanvasContexts() {
    const base = this.selectComponent('#immersiveCanvas');
    if (base) {
      const ctx = base.getContext();
      if (ctx && ctx.ready) {
        this._canvas = ctx.canvas;
        this._ctx = ctx.ctx;
        this._dpr = ctx.dpr;
      }
    }
    const text = this.selectComponent('#immersiveTextCanvas');
    if (text) {
      const ctx = text.getContext();
      if (ctx && ctx.ready) {
        this._textCanvas = ctx.canvas;
        this._textCtx = ctx.ctx;
        this._textDpr = ctx.dpr;
      }
    }
    const grid = this.selectComponent('#immersiveGridCanvas');
    if (grid) {
      const ctx = grid.getContext();
      if (ctx && ctx.ready) {
        this._gridCanvas = ctx.canvas;
        this._gridCtx = ctx.ctx;
        this._gridDpr = ctx.dpr;
      }
    }
  },

  _resizeBothCanvases(width, height, dpr) {
    this._forEachCanvasComponent((comp) => {
      if (comp.resizeWithDpr) {
        comp.resizeWithDpr(width, height, dpr);
      }
    });
    this._refreshCanvasContexts();
  },

  _resizeCanvasToDisplaySize(immediate) {
    if (!this.data.canvasReady) return;
    const { displayWidth, displayHeight } = this.data;

    const applyResize = () => {
      this._forEachCanvasComponent((comp) => {
        if (comp.resizeSync) comp.resizeSync(displayWidth, displayHeight);
        else if (comp.resize) comp.resize(displayWidth, displayHeight);
      });
      this._refreshCanvasContexts();
      this._renderCanvas();
    };

    if (immediate) {
      if (this._renderResizeTimer) {
        clearTimeout(this._renderResizeTimer);
        this._renderResizeTimer = null;
      }
      applyResize();
    } else {
      if (this._renderResizeTimer) clearTimeout(this._renderResizeTimer);
      this._renderResizeTimer = setTimeout(() => {
        this._renderResizeTimer = null;
        applyResize();
      }, 16);
    }
  },

  _resizeCanvasToBoardSize(immediate) {
    if (!this.data.canvasReady) return;
    const { displayWidth, displayHeight } = this.data;
    const qualityDpr = this._getQualityDpr(1, 'high');

    const applyResize = () => {
      this._resizeBothCanvases(displayWidth, displayHeight, qualityDpr);
      this._renderCanvas();
    };

    if (immediate) {
      if (this._renderResizeTimer) {
        clearTimeout(this._renderResizeTimer);
        this._renderResizeTimer = null;
      }
      applyResize();
    } else {
      if (this._renderResizeTimer) clearTimeout(this._renderResizeTimer);
      this._renderResizeTimer = setTimeout(() => {
        this._renderResizeTimer = null;
        applyResize();
      }, 16);
    }
  },

  _measureContainerRect(callback) {
    if (this._destroyed || typeof wx.createSelectorQuery !== 'function') {
      if (callback) callback();
      return;
    }

    wx.createSelectorQuery()
      .in(this)
      .select('.canvas-container')
      .boundingClientRect((rect) => {
        if (rect) {
          this._containerRect = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
        }
        if (callback) callback();
      })
      .exec();
  },

  // ========== 计算横竖计数 ==========
  _calcRuns() {
    const { gridWidth, gridHeight, highlightId, gridData } = this.data;
    const h = Array.from({ length: gridHeight }, () => Array(gridWidth).fill(0));
    const v = Array.from({ length: gridHeight }, () => Array(gridWidth).fill(0));
    
    if (!highlightId || !gridData.length) {
      this._hRun = h;
      this._vRun = v;
      return;
    }
    
    // 横向计数
    for (let y = 0; y < gridHeight; y++) {
      let run = 0;
      for (let x = 0; x < gridWidth; x++) {
        const cell = gridData[y] && gridData[y][x];
        if (cell && cell.id === highlightId) {
          run += 1;
          h[y][x] = run;
        } else {
          run = 0;
        }
      }
    }
    
    // 竖向计数
    for (let x = 0; x < gridWidth; x++) {
      let run = 0;
      for (let y = 0; y < gridHeight; y++) {
        const cell = gridData[y] && gridData[y][x];
        if (cell && cell.id === highlightId) {
          run += 1;
          v[y][x] = run;
        } else {
          run = 0;
        }
      }
    }
    
    this._hRun = h;
    this._vRun = v;
  },

  // ========== 更新列表数据 ==========
  _updateLists() {
    this._updateRemainingByColor();
    this._updateRowList();
    this._updateColList();
  },

  _updateRemainingByColor() {
    const { gridData, completedMap, palette } = this.data;
    const remaining = {};
    
    palette.forEach(c => {
      remaining[c.id] = 0;
    });
    
    gridData.forEach(row => {
      row.forEach(cell => {
        if (cell && !completedMap[cell.id]) {
          remaining[cell.id] = (remaining[cell.id] || 0) + 1;
        }
      });
    });
    
    this.setData({ remainingByColor: remaining });
  },

  _updateRowList() {
    const { gridWidth, gridHeight, gridData, completedMap } = this.data;
    const rowList = [];
    
    for (let y = 0; y < gridHeight; y++) {
      let remaining = 0;
      let allDone = true;
      
      for (let x = 0; x < gridWidth; x++) {
        const cell = gridData[y] && gridData[y][x];
        if (cell) {
          if (!completedMap[cell.id]) {
            remaining++;
            allDone = false;
          }
        }
      }
      
      rowList.push({
        index: y,
        value: String(y),
        remaining,
        allDone
      });
    }
    
    this.setData({ rowList });
  },

  _updateColList() {
    const { gridWidth, gridHeight, gridData, completedMap } = this.data;
    const colList = [];
    
    for (let x = 0; x < gridWidth; x++) {
      let remaining = 0;
      let allDone = true;
      
      for (let y = 0; y < gridHeight; y++) {
        const cell = gridData[y] && gridData[y][x];
        if (cell) {
          if (!completedMap[cell.id]) {
            remaining++;
            allDone = false;
          }
        }
      }
      
      colList.push({
        index: x,
        value: String(x),
        remaining,
        allDone
      });
    }
    
    this.setData({ colList });
  },

  // ========== 交互事件 ==========
  onTabChange(e) {
    if (!this._focusInteractive()) return;
    const tab = e.currentTarget.dataset.tab;
    this.setData({ tab }, () => {
      this._renderCanvas();
    });
  },

  onContrastChange(e) {
    if (!this._focusInteractive()) return;
    const contrast = parseInt(e.detail.value, 10);
    this.setData({ contrast }, () => {
      this._renderCanvas();
    });
  },

  onCardTap(e) {
    if (!this._focusInteractive()) return;
    
    const { type, value } = e.currentTarget.dataset;
    const currentId = this.data.highlightId;
    
    let nextId = '';
    if (type === 'color') {
      nextId = currentId === value ? '' : value;
    } else if (type === 'row' || type === 'col') {
      nextId = currentId === value ? '' : value;
    }
    
    this.setData({ highlightId: nextId }, () => {
      this._calcRuns();
      this._renderCanvas();
    });
  },

  onCardLongPress(e) {
    if (!this._focusInteractive()) return;
    const { type, value } = e.currentTarget.dataset;
    // bindlongpress has already recognized the gesture. Delaying it again can
    // apply a completion after the user has released or left this page.
    if (this._markComplete(type, value)) wx.vibrateShort();
  },

  _markComplete(type, value) {
    if (!this._focusInteractive()) return false;
    const { gridData, completedMap } = this.data;
    const newMap = { ...completedMap };
    
    if (type === 'color') {
      if (!gridData.some(row => row.some(cell => cell && cell.id === value))) return false;
      if (newMap[value]) {
        delete newMap[value];
      } else {
        newMap[value] = true;
      }
    } else if (type === 'row') {
      const y = Number(value);
      if (!Number.isInteger(y) || y < 0 || y >= gridData.length) return false;
      const ids = new Set();
      gridData[y].forEach(cell => {
        if (cell) ids.add(cell.id);
      });
      ids.forEach(id => {
        newMap[id] = true;
      });
    } else if (type === 'col') {
      const x = Number(value);
      if (!Number.isInteger(x) || x < 0 || !gridData[0] || x >= gridData[0].length) return false;
      const ids = new Set();
      gridData.forEach(row => {
        const cell = row[x];
        if (cell) ids.add(cell.id);
      });
      ids.forEach(id => {
        newMap[id] = true;
      });
    } else return false;
    
    this.setData({ completedMap: newMap }, () => {
      this._updateLists();
      this._renderCanvas();
      analytics.track('focus_progress_mark', {
        pattern_id: this._boxId || '',
        progress_percent: this._calcProgressPercent(newMap),
        marked_count: Object.keys(newMap).length
      });
      this._saveProgress();
    });
    return true;
  },

  onResetAll() {
    if (!this._focusInteractive() || this._resetModalPending) return;
    this._resetModalPending = true;
    const epoch = this._focusInteractionEpoch;
    let handled = false;
    const finish = () => {
      if (epoch === this._focusInteractionEpoch) this._resetModalPending = false;
    };
    wx.showModal({
      title: '重置进度',
      content: '确定要重置所有进度吗？',
      success: (res) => {
        if (handled) return;
        handled = true;
        finish();
        if (!this._focusInteractive() || epoch !== this._focusInteractionEpoch) return;
        if (res.confirm) {
          this.setData({
            completedMap: {},
            highlightId: '',
            tab: 'color',
            contrast: 50
          }, () => {
            this._updateLists();
            this._renderCanvas();
            this._saveProgress();
          });
        }
      },
      fail: finish
    });
  },

  async onBack() {
    if (this._destroyed || this._focusVisible === false || this._backPending) return;
    const leave = () => wx.navigateBack({ delta: 1,
      fail: () => wx.switchTab({ url: '/pages/my-patterns/my-patterns' }) });
    if (!this._focusCurrent()) { leave(); return; }
    const epoch = this._focusInteractionEpoch;
    this._backPending = true;
    try {
      const saved = await this._saveProgress();
      if (!this._focusInteractive() || epoch !== this._focusInteractionEpoch) return;
      if (saved) leave();
      else wx.showToast({ title: '进度未保存，请重试后返回', icon: 'none' });
    } finally { this._backPending = false; }
  },

  // ========== 保存进度 ==========
  _getCompactPanelHeight() {
    return this._compactPanelRpx || 400;
  },

  _panelViewportHeight(panelHeight) {
    // Reserve the real panel, its border and the preview padding. A native canvas
    // must not extend behind ordinary controls, even in the DevTools renderer.
    return Math.max(1, Math.floor(this._windowHeight - (this._navBarHeight || 0) - (this._safeAreaBottom || 0)
      - (panelHeight + 52) * this._rpxToPx));
  },

  _setPanelHeight(panelHeight, panelExpanded, immediate = true) {
    const displayHeight = this._panelViewportHeight(panelHeight);
    const { displayWidth, boardCanvasWidth, boardCanvasHeight } = this.data;
    const scale = Math.max(0.001, this._viewScale);
    const centerX = (displayWidth / 2 - this._viewOffsetX) / scale;
    const centerY = (this.data.displayHeight / 2 - this._viewOffsetY) / scale;
    const wasFitted = this._viewScale <= this._minScale + 0.001;
    this._minScale = Math.min(1, displayWidth / boardCanvasWidth, displayHeight / boardCanvasHeight);
    this._viewScale = wasFitted ? this._minScale : Math.max(this._viewScale, this._minScale);
    this._viewOffsetX = displayWidth / 2 - centerX * this._viewScale;
    this._viewOffsetY = displayHeight / 2 - centerY * this._viewScale;
    this.setData({ panelHeight, panelExpanded, displayHeight }, () => {
      if (!this._focusCurrent()) return;
      this._resizeCanvasToBoardSize(immediate);
      if (immediate) this._measureContainerRect();
    });
  },

  _getExpandedPanelHeight() {
    const maxRpx = Math.floor(this._windowHeight * 0.72 / this._rpxToPx);
    return Math.min(760, maxRpx);
  },

  onTogglePanel() {
    if (this._panelMoved) {
      this._panelMoved = false;
      return;
    }

    const panelExpanded = !this.data.panelExpanded;
    this._setPanelHeight(panelExpanded ? this._getExpandedPanelHeight() : this._getCompactPanelHeight(), panelExpanded);
  },

  onPanelTouchStart(e) {
    if (!e.touches || !e.touches.length) return;
    if (this._shouldIgnoreEdgeBackGesture(e, true)) return;
    this._panelTouchStartY = e.touches[0].clientY;
    this._panelStartHeight = this.data.panelHeight;
    this._panelMoved = false;
  },

  onPanelTouchMove(e) {
    if (this._shouldIgnoreEdgeBackGesture(e)) return;
    if (this._panelTouchStartY === null || !e.touches || !e.touches.length) return;

    const currentY = e.touches[0].clientY;
    const deltaY = this._panelTouchStartY - currentY;
    if (Math.abs(deltaY) > 4) this._panelMoved = true;

    const minHeight = this._getCompactPanelHeight();
    const maxHeight = this._getExpandedPanelHeight();
    let panelHeight = this._panelStartHeight + deltaY / this._rpxToPx;
    panelHeight = Math.max(minHeight, Math.min(maxHeight, panelHeight));

    this._setPanelHeight(panelHeight, panelHeight > (minHeight + maxHeight) / 2, false);
  },

  onPanelTouchEnd() {
    if (this._edgeBackGesture) {
      this._edgeBackGesture = false;
      return;
    }

    if (this._panelTouchStartY === null) return;

    const minHeight = this._getCompactPanelHeight();
    const maxHeight = this._getExpandedPanelHeight();
    const panelExpanded = this.data.panelHeight > (minHeight + maxHeight) / 2;

    this._setPanelHeight(panelExpanded ? maxHeight : minHeight, panelExpanded);

    this._panelTouchStartY = null;
    this._panelStartHeight = null;
    setTimeout(() => {
      this._panelMoved = false;
    }, 0);
  },

  _progressSnapshot(completedMap = this.data.completedMap) {
    const { gridData } = this.data;
    const boxId = this._boxId;
    const canonicalMap = {};
    Object.keys(completedMap || {}).sort().forEach(key => { if (completedMap[key] === true) canonicalMap[key] = true; });
    let focusCompletedCells = 0;
    let focusTotalCells = 0;
    (gridData || []).forEach((row) => {
      (row || []).forEach((cell) => {
        if (!cell) return;
        focusTotalCells += 1;
        if (canonicalMap[cell.id]) focusCompletedCells += 1;
      });
    });
    const focusProgress = JSON.stringify({ completedMap: canonicalMap });
    return {
      boxId: saveProtocol.wireId(boxId),
      ...(this._displayedDrawingRevision === null ? {} : { expectedDrawingRevision: this._displayedDrawingRevision }),
      focusProgress,
      progressData: focusProgress,
      focusCompletedCells,
      focusTotalCells
    };
  },

  _saveProgress() {
    if (!this._focusCurrent()) return Promise.resolve(false);
    if (!this._boxId) return Promise.resolve(true);
    // Waiting edits may advance, but an uncertain dispatched command stays frozen.
    const previousWaiting = this._pendingProgress;
    this._pendingProgress = this._progressSnapshot();
    if (this._progressRecoveryBlocked) {
      this._showProgressFailure(this._progressRecoveryBlocked); return Promise.resolve(false);
    }
    if (!this._dispatchedProgress && JSON.stringify(this._pendingProgress) === this._acknowledgedProgress) {
      // A recovered waiting-only edit can be cancelled back to the ACK. Its
      // cancellation must reach storage too, or a restart would resurrect it.
      try {
        if (previousWaiting && this._progressRecoverySlot && this._progressRecoverySlot.revision > 0)
          this._persistProgress({ waiting: null });
      } catch (error) { this._showProgressFailure(error); return Promise.resolve(false); }
      this._pendingProgress = null; return Promise.resolve(true);
    }
    try { this._persistProgress(); }
    catch (error) { this._showProgressFailure(error); return Promise.resolve(false); }
    return this._flushProgress();
  },

  _openProgressRecovery(data) {
    this._progressIdentity = accountIdentity.current();
    this._progressRecoverySlot = null; this._progressRecoveryBlocked = null;
    try {
      const opened = progressRecovery.open(wx, this._progressIdentity, data.boxId);
      this._progressRecoverySlot = opened.slot;
      return opened.record && (opened.record.waiting || opened.record.dispatched) ? opened.record : null;
    } catch (error) { this._progressRecoveryBlocked = error; return null; }
  },

  _persistProgress(next = {}) {
    if (this._progressRecoveryBlocked) throw this._progressRecoveryBlocked;
    if (!saveProtocol.writeToken(this._progressWriteToken) || !this._displayedDrawingRevision)
      throw new Error('PROGRESS_BASELINE_REQUIRED');
    return progressRecovery.persist(wx, this._progressRecoverySlot, {
      view: this._progressRecoveryView, progressWriteToken: this._progressWriteToken,
      acknowledgedProgress: this._acknowledgedProgress, dispatched: this._dispatchedProgress || null,
      waiting: this._pendingProgress || null, ...next
    });
  },

  _showProgressFailure(error) {
    if (!this._focusCurrent()) return;
    const code = String(error && (error.errorKey || error.code || error.message) || '');
    this.setData({ focusProgressError: code === 'PROGRESS_BASELINE_REQUIRED'
      ? '进度缺少保存基线，当前标记保留，请先记录当前进度，再重新打开图纸；不会自动覆盖。'
      : code.startsWith('PROGRESS_RECOVERY_') || code === 'ACCOUNT_IDENTITY_REQUIRED'
        ? '本机进度备份未确认或已变化，已暂停发送。当前标记和原备份保留，请先记录当前进度再核对。'
        : '进度尚未保存；若图纸版本变化，请先核对原图。当前进度保留，点此只重试原版本。' });
  },

  _flushProgress() {
    if (this._progressSavePromise) return this._progressSavePromise;
    if ((!this._pendingProgress && !this._dispatchedProgress) || !this._progressOwnerCurrent())
      return Promise.resolve(!this._pendingProgress && !this._dispatchedProgress);
    const save = async () => {
      if (this._focusCurrent()) this.setData({ progressSaving: true, focusProgressError: '' });
      try {
        while ((this._pendingProgress || this._dispatchedProgress) && this._progressOwnerCurrent()) {
          const progress = this._dispatchedProgress ? this._dispatchedProgress.snapshot : this._pendingProgress;
          const signature = JSON.stringify(progress);
          if (signature !== this._acknowledgedProgress) {
            if (!this._dispatchedProgress) {
              if (!progress.boxId || !saveProtocol.writeToken(this._progressWriteToken)
                  || !saveProtocol.decimal(progress.expectedDrawingRevision, true))
                throw new Error('PROGRESS_BASELINE_REQUIRED');
              this._dispatchedProgress = { snapshot: progress,
                body: { ...progress, expectedProgressWriteToken: this._progressWriteToken } };
            }
            this._persistProgress();
            const receipt = await this._progressRequest.post('/box/progress', this._dispatchedProgress.body,
              { 'X-Account-Identity': this._progressIdentity.accountIdentity });
            if (!receipt || saveProtocol.wireId(receipt.boxId) !== progress.boxId || !saveProtocol.writeToken(receipt.progressWriteToken))
              throw new Error('PROGRESS_RECEIPT_MISMATCH');
            const waiting = this._pendingProgress && JSON.stringify(this._pendingProgress) !== signature ? this._pendingProgress : null;
            // Publish the ACK/baseline transition durably before clearing the old
            // command or dispatching a newer waiting snapshot.
            this._persistProgress({ progressWriteToken: receipt.progressWriteToken,
              acknowledgedProgress: signature, dispatched: null, waiting });
            this._progressWriteToken = receipt.progressWriteToken;
            this._acknowledgedProgress = signature;
            this._pendingProgress = waiting;
            if (this._focusCurrent()) analytics.track('focus_progress_save_result', {
              result: 'success', pattern_id: progress.boxId,
              progress_percent: progress.focusTotalCells > 0 ? Math.round(progress.focusCompletedCells / progress.focusTotalCells * 100) : 0
            });
          }
          this._dispatchedProgress = null;
          // A newer change replaces only the waiting snapshot, not the request in flight.
          if (this._pendingProgress === progress) this._pendingProgress = null;
        }
        return !this._pendingProgress;
      } catch (error) {
        if (this._focusCurrent()) {
          this._showProgressFailure(error);
          analytics.track('focus_progress_save_result', { result: 'fail', fail_reason: 'server_error', pattern_id: this._boxId });
        }
        return false;
      } finally {
        if (this._focusCurrent()) this.setData({ progressSaving: false });
      }
    };
    this._progressSavePromise = save().finally(() => { this._progressSavePromise = null; });
    return this._progressSavePromise;
  },
  onRetryProgress() { return this._saveProgress(); },

  _calcProgressPercent(completedMap) {
    const { gridData } = this.data;
    let total = 0;
    let completed = 0;
    (gridData || []).forEach((row) => {
      (row || []).forEach((cell) => {
        if (!cell) return;
        total += 1;
        if (completedMap && completedMap[cell.id]) completed += 1;
      });
    });
    return total > 0 ? Math.round(completed / total * 100) : 0;
  },

  // ========== 触摸事件（Canvas 变换缩放，不动 CSS） ==========
  _getCanvasOffsetForTouch(centerX, centerY) {
    const rect = this._containerRect;
    if (!rect) return { x: centerX - this._windowWidth / 2, y: centerY - this._windowHeight / 2 };
    return { x: centerX - rect.left, y: centerY - rect.top };
  },

  _shouldIgnoreEdgeBackGesture(e, isStart = false) {
    const touches = e && e.touches ? e.touches : [];
    if (isStart) {
      this._edgeBackGesture = touches.length === 1 && touches[0] && touches[0].clientX <= EDGE_BACK_GESTURE_WIDTH;
    }
    return this._edgeBackGesture;
  },

  handleTouchStart(e) {
    const touches = e.touches;
    if (this._shouldIgnoreEdgeBackGesture(e, true)) return;

    if (touches.length === 2) {
      this._isPinching = true;
      this._isDragging = false;
      this._scheduler.startGesture();

      const touch1 = touches[0];
      const touch2 = touches[1];
      this._touchStartDistance = this._getDistance(touch1, touch2);
      this._touchStartScale = this._viewScale;
      this._touchStartOffsetX = this._viewOffsetX;
      this._touchStartOffsetY = this._viewOffsetY;
      const center = this._getTouchCenter(touch1, touch2);
      this._touchStartCenterX = center.clientX;
      this._touchStartCenterY = center.clientY;

      const pos = this._getCanvasOffsetForTouch(center.clientX, center.clientY);
      this._pinchContentX = (pos.x - this._touchStartOffsetX) / Math.max(this._touchStartScale, 0.001);
      this._pinchContentY = (pos.y - this._touchStartOffsetY) / Math.max(this._touchStartScale, 0.001);
      return;
    }

    if (touches.length === 1) {
      const touch = touches[0];
      const now = Date.now();
      const dt = now - (this._lastTapTime || 0);
      const dx = (touch.clientX || 0) - (this._lastTapX || 0);
      const dy = (touch.clientY || 0) - (this._lastTapY || 0);

      if (dt > 0 && dt <= 300 && dx * dx + dy * dy <= 30 * 30) {
        this._resetViewport();
        this._lastTapTime = 0;
        return;
      }

      this._lastTapTime = now;
      this._lastTapX = touch.clientX || 0;
      this._lastTapY = touch.clientY || 0;

      this._isDragging = true;
      this._dragStartX = touch.clientX;
      this._dragStartY = touch.clientY;
      this._touchStartOffsetX = this._viewOffsetX;
      this._touchStartOffsetY = this._viewOffsetY;
    }
  },

  handleTouchMove(e) {
    const touches = e.touches;
    if (this._shouldIgnoreEdgeBackGesture(e)) return;

    // 双指缩放
    if (touches.length === 2 && this._isPinching) {
      const touch1 = touches[0];
      const touch2 = touches[1];
      const currentDistance = this._getDistance(touch1, touch2);
      if (!this._touchStartDistance) return;

      const scaleChange = currentDistance / this._touchStartDistance;
      let newScale = this._touchStartScale * scaleChange;
      newScale = Math.max(this._minScale, Math.min(this._maxScale, newScale));

      const currentCenter = this._getTouchCenter(touch1, touch2);
      const pos = this._getCanvasOffsetForTouch(currentCenter.clientX, currentCenter.clientY);
      const nextOffsetX = pos.x - this._pinchContentX * newScale;
      const nextOffsetY = pos.y - this._pinchContentY * newScale;

      this._viewScale = newScale;
      this._viewOffsetX = nextOffsetX;
      this._viewOffsetY = nextOffsetY;

      this._requestPinchPreviewRender(newScale);
      return;
    }

    // 单指拖拽
    if (touches.length === 1 && this._isDragging) {
      const deltaX = touches[0].clientX - this._dragStartX;
      const deltaY = touches[0].clientY - this._dragStartY;
      this._viewOffsetX = this._touchStartOffsetX + deltaX;
      this._viewOffsetY = this._touchStartOffsetY + deltaY;
      this._scheduleDragRender();
    }
  },

  handleTouchEnd(e) {
    if (this._edgeBackGesture) {
      this._edgeBackGesture = false;
      this._isPinching = false;
      this._isDragging = false;
      return;
    }

    if (this._isPinching) {
      this._isPinching = false;
      this._clearPinchPreviewRenderTimer();
      this._scheduler.endGesture(() => {
        if (this._destroyed) return;
        this._applyHighQualityRender();
      });
    }
    this._isPinching = false;
    this._isDragging = false;
  },

  _scheduleDragRender() {
    if (this._dragRenderScheduled) return;
    this._dragRenderScheduled = true;
    // 使用 Canvas 2D 的 requestAnimationFrame（微信环境支持）
    const raf = (typeof requestAnimationFrame === 'function') ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
    raf(() => {
      this._dragRenderScheduled = false;
      if (this._destroyed) return;
      this._renderCanvas();
    });
  },

  _clearPinchPreviewRenderTimer() {
    if (this._pinchPreviewRenderTimer) {
      clearTimeout(this._pinchPreviewRenderTimer);
      this._pinchPreviewRenderTimer = null;
    }
    this._pendingPinchPreviewScale = null;
  },

  _requestPinchPreviewRender(scale) {
    this._pendingPinchPreviewScale = scale;
    const scaleDelta = Math.abs((scale || 1) - (this._lastPinchPreviewScale || 1));
    if (this._pinchPreviewRenderTimer || scaleDelta < PINCH_PREVIEW_SCALE_DELTA) return;

    const elapsed = Date.now() - (this._lastPinchPreviewRenderAt || 0);
    const delay = Math.max(0, PINCH_PREVIEW_RENDER_INTERVAL_MS - elapsed);
    this._pinchPreviewRenderTimer = setTimeout(() => {
      this._pinchPreviewRenderTimer = null;
      const nextScale = this._pendingPinchPreviewScale || this._viewScale || 1;
      this._pendingPinchPreviewScale = null;
      this._lastPinchPreviewScale = nextScale;
      this._lastPinchPreviewRenderAt = Date.now();
      this._applyGestureQualityRender(nextScale);
    }, delay);
  },

  _getDistance(touch1, touch2) {
    const dx = touch2.clientX - touch1.clientX;
    const dy = touch2.clientY - touch1.clientY;
    return Math.sqrt(dx * dx + dy * dy);
  },

  _getTouchCenter(touch1, touch2) {
    return {
      clientX: ((touch1.clientX || 0) + (touch2.clientX || 0)) / 2,
      clientY: ((touch1.clientY || 0) + (touch2.clientY || 0)) / 2
    };
  },

  _resetViewport() {
    const { displayWidth, displayHeight, boardCanvasWidth, boardCanvasHeight } = this.data;
    this._minScale = Math.min(1, displayWidth / boardCanvasWidth, displayHeight / boardCanvasHeight);
    this._viewScale = this._minScale;
    this._viewOffsetX = (displayWidth - boardCanvasWidth * this._viewScale) / 2;
    this._viewOffsetY = (displayHeight - boardCanvasHeight * this._viewScale) / 2;
    this._lastPinchPreviewScale = this._viewScale;
    const qualityDpr = this._getQualityDpr(1, 'high');
    this._resizeBothCanvases(displayWidth, displayHeight, qualityDpr);
    this._renderCanvas();
  },

  _getQualityScale() {
    const gridSize = Math.max(1, this.data.gridSize || 32);
    if (gridSize <= 52) return 3;
    if (gridSize <= 78) return 2.75;
    if (gridSize <= 104) return 2.5;
    return 1.5;
  },

  _getQualityDpr(scale, mode) {
    const maxSide = Math.max(this.data.displayWidth, this.data.displayHeight, this.data.boardCanvasSize || 320);
    const safeScale = Math.max(1, scale || 1);
    const qualityScale = this._getQualityScale();
    const qualityFactor = mode === 'high' ? qualityScale : Math.max(1, qualityScale * 0.4);
    const targetDpr = this._systemDpr * safeScale * qualityFactor;
    const maxDprBySize = 3072 / Math.max(1, maxSide);
    return Math.max(1, Math.min(targetDpr, maxDprBySize));
  },

  _restoreSystemDpr() {
    const { displayWidth, displayHeight } = this.data;
    const qualityDpr = this._getQualityDpr(this._viewScale, 'high');
    this._resizeBothCanvases(displayWidth, displayHeight, qualityDpr);
    this._renderCanvas();
  },

  _applyHighQualityRender() {
    const scale = this._viewScale;
    this._lastPinchPreviewScale = scale || 1;
    this._lastPinchPreviewRenderAt = Date.now();
    this._applyCanvasQualityRender(scale, 'high');
  },

  _applyGestureQualityRender(scale) {
    this._applyCanvasQualityRender(scale, 'low');
  },

  _applyCanvasQualityRender(scale, mode) {
    const { displayWidth, displayHeight } = this.data;
    const newDpr = this._getQualityDpr(scale || 1, mode || 'high');
    this._resizeBothCanvases(displayWidth, displayHeight, newDpr);
    this._renderCanvas();
  }
});
