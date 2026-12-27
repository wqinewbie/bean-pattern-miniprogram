const { indexSavedMaterials, savedMaterialLookup, savedMaterialNames, isReadableMaterial } = require('../../utils/material-color');
const patternOp = require('../../utils/pattern-operation');
const recovery = require('../../utils/pattern-recovery');
// Image URLs, user content and native paths are excluded from production logs.
const diagnostics = { log() {}, warn() {}, error() {} };
// 拼豆画板 - Canvas 2D 版本
const request = require('../../utils/request');
const { ensureProfileComplete } = require('../../utils/profile-guard');
const storage = require('../../utils/storage');
const { drawBoard, drawPixel } = require('../../utils/canvas2d/renderers/boardRenderer');
const { drawPatternWithAxes, buildGridColorLabels, isUnmatchedColorId } = require('../../utils/pattern-canvas');
const { showCapacityFullIfNeeded, showRequestErrorToast } = require('../../utils/capacity-toast');
const boxSave = require('../../utils/draw-box-save');
const boxReceipt = require('../../utils/draw-box-receipt');
const saveProtocol = require('../../utils/save-protocol');


const { getScheduler } = require('../../utils/canvas2d/renderScheduler');
const { resize2dCanvas, getDpr } = require('../../utils/canvas2d/core');
const { exportCanvasToTempFilePath } = require('../../utils/canvas2d/export');
const HistoryManager = require('../../utils/canvas2d/HistoryManager');
const PixelStore = require('./module/pixelStore');
const CanvasRenderer = require('./module/canvasRenderer');
const ColorBarManager = require('./module/colorBarManager');
const Magnifier = require('./module/magnifier');
const ToolEngine = require('./module/toolEngine');
const analytics = require('../../utils/analytics');

// 画板内置基础色板（工具层默认，非拼豆品牌色）
const DEFAULT_COLORS = ['#FFFFFF','#000000','#FF0000','#00FF00','#0000FF','#FFFF00','#FF6B35','#FF69B4','#00CED1','#9370DB','#FFA500','#008B8B','#DC143C','#32CD32','#4169E1','#FFD700','#808080','#2F4F4F','#FF6B6B','#90EE90','#87CEEB','#DDA0DD','#F0E68C','#E6E6FA'];
const MAX_GRID_SIZE = 200;
const MIN_GRID_SIZE = 24;
const SIZE_LIMIT_TIP = '超出限值，数值范围24~200';
const RECOVERY_IDENTITY_WARNING = '账号身份暂未确认，旧备份仍保留。请重新登录后恢复；当前画稿请先导出。';
const DRAW_CANVAS_LAYERS = ['#drawPixelCanvas2d', '#drawTextCanvas2d', '#drawGridCanvas2d'];
const BASE_PRESET_SIZES = [24, 36, 50, 52, 64, 78, 104, 200];
const PIXEL_EDITOR_ZOOM_STEPS = [0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24];
const PINCH_SCALE_DEADZONE = 0.018;
const PINCH_PAN_DEADZONE_PX = 2;
const PINCH_SMOOTHING = 0.28;
const MAX_REALTIME_PHYSICAL_SIZE = 3072;
const PINCH_MAX_RENDER_DPR = 3;
const HIGH_MAX_RENDER_DPR = 3.5;
const RENDER_DPR_STEPS = [1, 1.5, 2, 2.5, 3, 3.5];
const PINCH_RENDER_MIN_INTERVAL_MS = 32;
const EXPORT_MAX_SIDE = 4096;
const EXPORT_TARGET_CELL_SIZE = 72;
const EXPORT_MIN_CELL_SIZE = 18;
const EXPORT_MAX_CELL_SIZE = 96;
const normalizeBeadCode = value => String(value || '').trim().toUpperCase().replace(/^([A-Z]+)0+(\d+)$/, '$1$2');

Page(patternOp.withOwner({
  data: {
    boxSaveMessage: '',
    hasProtocolPending: false,
    showBoxSaveRecovery: false,
    boxRecoverySaved: false,
    localRecoveryError: '',
    localRecoveryNotice: '',
    colorbarFeedbackHeightPx: 72,
    hasUnmatchedColors: false,
    gridSize: 52,
    gridRows: 52,
    canvasWidth: 320,
    canvasHeight: 320,
    coordinateCellSize: 0,
    coordinateLabelFontSize: 8,
    boardInset: 0,
    boardCanvasWidth: 320,
    boardCanvasHeight: 320,
    gridCellSize: 320 / 52,
    majorGridSizePx: 320 / 52 * 5,
    gridLineWidth: 1,
    majorLineWidth: 2,
    tool: 'pen',
    brushSize: 1,
    showGrid: true,
    symmetry: false,
    mirror: false,
    locked: false,
    activeLayer: 'canvas',
    showCanvas: true,
    showBackground: false,
    backgroundImage: '',
    backgroundImageWidth: 0,
    backgroundImageHeight: 0,
    backgroundMirror: false,
    hasPixels: false,
    currentColor: '',
    currentCode: '',
    colors: DEFAULT_COLORS,
    colorsWithCode: [],
    showColorModal: false,
    colorCount: 0,
    loading: false,
    loadingText: '处理中...',
    canUndo: false,
    canRedo: false,
    source: 'blank',
    storageKey: '',
    brand: 'MARD',
    brandList: [],
    brandIndex: 0,
    presetSizes: BASE_PRESET_SIZES.filter((size) => size <= MAX_GRID_SIZE),
    isPresetSize: true,
    customSize: '',
    sizeDropdownOpen: false,
    brandDropdownOpen: false,
    paletteDropdownOpen: false,
    kitList: [],
    selectedKitId: null,
    selectedKitName: '',
    colorPalette: [],
    statusBarHeight: 20,
    showSettings: false,
    settingsClosing: false,
    colorbarExpanded: false,
    colorbarHeight: 340,
    usedColors: [],
    virtualColorsWithCode: [],
    virtualColorsOffsetTop: 0,
    virtualColorsTotalHeight: 0,
    colorsRow1: [],
    colorsRow2: [],
    canvasReady: false,
    drawCanvasError: false,
    drawCanvasRetrying: false,
    drawLoginVisible: false,
    drawSessionExpired: false,
    drawRecoverySaved: false,
    drawSessionRecoveryError: '',
    drawLoadError: '',
    drawLoadCanRetry: false,
    canvasOffsetX: 0,
    canvasOffsetY: 0,
    canvasScale: 1,
    currentZoomLabel: '100%',
    overlayScale: 1,
    backgroundOffsetX: 0,
    backgroundOffsetY: 0,
    backgroundScale: 1,
    canvasAreaWidth: 0, // 完美版：canvas-area 宽度
    canvasAreaHeight: 0, // 完美版：canvas-area 高度
    canvasAreaLeft: 0,
    canvasAreaTop: 0,
    minCanvasScale: 0.5,
    maxCanvasScale: 6,
    // 标准架构：去掉 stageOffsetX/Y/Scale，锁定模式通过同步变量实现
    showColorReplaceModal: false, replaceOptions: [], replaceCount: 0,
    replaceTargetColor: '',
    // 拖动色块替换
    isDraggingColor: false,
    disableColorScroll: false,
    draggingColor: '',
    draggingColorCode: '',
    dragX: 0,
    dragY: 0,
    dragTargetColor: '',
    // 吸色放大镜
    showMagnifier: false,
    magnifierX: 0,
    magnifierY: 0,
    magnifierColor: '#FFFFFF',
    magnifierData: [],
    showReplaceModal: false,
    replaceSourceColor: '',
    replaceSourceCode: '',
    replaceTargetColor: '',
    isPinching: false
  },

  _canvas: null,
  _ctx: null,
  _pixelCanvas: null,
  _pixelCtx: null,
  _pixelCanvasComponent: null,
  _textCanvas: null,
  _textCtx: null,
  _textCanvasComponent: null,
  _gridCanvas: null,
  _gridCtx: null,
  _gridCanvasComponent: null,
  _dpr: 1,
  _gridData: null,
  _cellSize: 10,
  _history: null,  // 使用 HistoryManager 替代旧 undo/redo 栈
  _isDrawing: false,
  _isDragging: false,
  _lastPos: null,
  _dragStartX: 0,
  _dragStartY: 0,
  _canvasRect: null,
  _originalGridData: null,
  _originalColorPalette: null,
  _renderTimer: null,
  _pinchRenderTimer: null,
  _lastPinchRenderAt: 0,
  _pendingChangedCells: null,
  _colorUsageMap: null,
  _nonWhiteCount: 0,
  _lastHasPixelsValue: null,
  _colorCodeMapCacheKey: '',
  _colorCodeMapCache: null,
  _colorRgbCacheKey: '',
  _colorRgbCache: null,
  _renderScheduler: null, // 完美版：渲染调度器
  _canvasRenderer: null,
  _colorBarManager: null,
  _magnifierModule: null,
  _toolEngine: null,
  _rpxToPx: 0.5,
  _pendingDrawPos: null, // 完美版：待绘制位置（防误触）
  _pendingDrawTime: 0, // 完美版：待绘制时间（防误触）
  
  // 拖拽和缩放优化
  _touchStartDistance: 0,
  _touchStartScale: 1,
  _isPinching: false,
  _lastTouchTime: 0,
  _velocityX: 0,
  _velocityY: 0,
  _animationFrame: null,
  _minScale: 0.5,
  // 移除固定的 _maxScale，改用动态方法 _getMaxScale()
  _compositeRect: null,
  _cachedCompositeCanvas: null,
  _isCompositing: false,
  _localSaveTimer: null,
  _isRestoringLocalDraft: false,
  _hasUnsavedChanges: false,

  _getActiveTransformTarget() {
    if (this.data.activeLayer === 'background' && !this.data.locked && this.data.backgroundImage) {
      return 'background';
    }
    return 'canvas';
  },

  _getMaxScale(canvasWidth = this.data.canvasWidth || 320, cellSize = canvasWidth / this.data.gridSize) {
    const existingLimit = canvasWidth <= 400 ? 6 : canvasWidth <= 700 ? 5 : 3;
    // Layers are sized to the viewport. Allow dense boards enough magnification to read a material code.
    return Math.max(existingLimit, Math.ceil(32 / Math.max(1, cellSize || 1)));
  },

  _getSystemPixelRatio() {
    return getDpr();
  },

  _getInitialQualityScale(gridSize = this.data.gridSize) {
    const size = Math.max(1, Number(gridSize) || 1);
    if (size <= 52) return 3;
    if (size <= 78) return 2.75;
    if (size <= 104) return 2.5;
    return 1.5;
  },

  _getGridOverlayMetrics(viewScale) {
    const scale = Math.max(Number(viewScale) || 1, 0.1);
    const screenThin = 1;
    const screenThick = 1;
    return {
      gridLineWidth: Math.max(screenThin / scale, 0.02),
      majorLineWidth: Math.max(screenThick / scale, 0.04)
    };
  },

  _getEventTouches(e) {
    const sourceTouches = (e && Array.isArray(e.touches))
      ? e.touches
      : (e && e.detail && Array.isArray(e.detail.touches) ? e.detail.touches : []);

    return sourceTouches.map((touch) => {
      const clientX = Number.isFinite(touch && touch.clientX)
        ? touch.clientX
        : (Number.isFinite(touch && touch.pageX) ? touch.pageX : touch && touch.x);
      const clientY = Number.isFinite(touch && touch.clientY)
        ? touch.clientY
        : (Number.isFinite(touch && touch.pageY) ? touch.pageY : touch && touch.y);

      return {
        ...touch,
        clientX: Number.isFinite(clientX) ? clientX : 0,
        clientY: Number.isFinite(clientY) ? clientY : 0,
        pageX: Number.isFinite(touch && touch.pageX) ? touch.pageX : (Number.isFinite(clientX) ? clientX : 0),
        pageY: Number.isFinite(touch && touch.pageY) ? touch.pageY : (Number.isFinite(clientY) ? clientY : 0),
        x: Number.isFinite(touch && touch.x) ? touch.x : (Number.isFinite(clientX) ? clientX : 0),
        y: Number.isFinite(touch && touch.y) ? touch.y : (Number.isFinite(clientY) ? clientY : 0)
      };
    });

  },

  _hasUsableTouchPoints(touches) {
    return Array.isArray(touches) && touches.every((touch) =>
      touch &&
      Number.isFinite(touch.clientX) &&
      Number.isFinite(touch.clientY)
    );
  },

  _getEventTimestamp(e) {
    if (e && Number.isFinite(e.timeStamp)) return e.timeStamp;
    if (e && e.detail && Number.isFinite(e.detail.timeStamp)) return e.detail.timeStamp;
    return Date.now();
  },

  _scheduleGestureFrame(callback) {
    if (typeof requestAnimationFrame === 'function') {
      return requestAnimationFrame(callback);
    }
    return setTimeout(callback, 16);
  },

  _cancelGestureFrame(id) {
    if (!id) return;
    if (typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(id);
      return;
    }
    clearTimeout(id);
  },

  _startPendingDrawStroke(nextPos = null) {
    const startPos = this._pendingDrawPos;
    if (!startPos || this._isDrawing || this._isPinching) return false;

    this._isDrawing = true;
    this._lastPos = startPos;
    this._beginStrokeUndo();
    this._dirtyRect = { x1: startPos.col, y1: startPos.row, x2: startPos.col, y2: startPos.row };

    if (nextPos && (nextPos.row !== startPos.row || nextPos.col !== startPos.col)) {
      this._paintLine(startPos.row, startPos.col, nextPos.row, nextPos.col);
      this._lastPos = nextPos;
    } else {
      this._paintPixel(startPos.row, startPos.col);
    }

    this._pendingDrawPos = null;
    this._pendingDrawTime = 0;
    return true;
  },

  _endRenderGesture() {
    if (this._renderScheduler && typeof this._renderScheduler.endGesture === 'function') {
      this._renderScheduler.endGesture();
    }
  },

  _maybeStartPinchFromTouches(touches, now) {
    if (touches.length < 2 || this._isPinching || !this._hasUsableTouchPoints(touches)) {
      return false;
    }
    return this._beginPinchGesture(touches, now);
  },

  _shouldIgnoreContainerTouchEvent(e) {
    const detailTouches = e && e.detail && Array.isArray(e.detail.touches) ? e.detail.touches : null;
    return !detailTouches && this._lastCanvasTouchEventAt && (Date.now() - this._lastCanvasTouchEventAt) < 80;
  },

  _setCanvasTransform(updates) {
    const nextCanvasScale = updates.canvasScale == null ? this.data.canvasScale : updates.canvasScale;
    const nextUpdates = this._isPinching
      ? {
        ...updates,
        isPinching: true
      }
      : {
        ...updates,
        currentZoomLabel: this._getZoomLabel(nextCanvasScale),
        overlayScale: nextCanvasScale,
        isPinching: false,
        ...this._getGridOverlayMetrics(nextCanvasScale)
      };

    this.setData(nextUpdates, () => {
      if (this._canvasRenderer && !this._isPinching) {
        this._canvasRenderer.setLowQualityMode(false);
      }
    });
  },

  _applyDragDelta(deltaX, deltaY) {
    if (!deltaX && !deltaY) return;

    if (this.data.locked && this.data.backgroundImage) {
      this.setData({
        canvasOffsetX: this.data.canvasOffsetX + deltaX,
        canvasOffsetY: this.data.canvasOffsetY + deltaY,
        backgroundOffsetX: this.data.backgroundOffsetX + deltaX,
        backgroundOffsetY: this.data.backgroundOffsetY + deltaY
      });
      return;
    }

    const target = this._getActiveTransformTarget();
    if (target === 'background') {
      this.setData({
        backgroundOffsetX: this.data.backgroundOffsetX + deltaX,
        backgroundOffsetY: this.data.backgroundOffsetY + deltaY
      });
    } else {
      this.setData({
        canvasOffsetX: this.data.canvasOffsetX + deltaX,
        canvasOffsetY: this.data.canvasOffsetY + deltaY
      });
    }
  },

  _flushPendingDragFrame() {
    if (this._dragRafId) {
      this._cancelGestureFrame(this._dragRafId);
      this._dragRafId = null;
    }

    const curX = this._dragCurrentX;
    const curY = this._dragCurrentY;
    if (curX == null || curY == null) return;

    const deltaX = curX - this._dragStartX;
    const deltaY = curY - this._dragStartY;
    this._applyDragDelta(deltaX, deltaY);
    this._dragStartX = curX;
    this._dragStartY = curY;
  },

  _beginPinchGesture(touches, now) {
    if (!Array.isArray(touches) || touches.length < 2) return false;

    if (this._isDrawing && !this._isPinching) {
      this._isDrawing = false;
      this._lastPos = null;
      if (this._history && this._history.getState().canUndo && (now - this._lastTouchTime) < 200) {
        this.onUndo();
      }
    }

    this._pendingDrawPos = null;
    this._isPinching = true;
    this._isDrawing = false;
    this._isDragging = false;
    this._viewportHistoryBefore = this._viewportHistoryBefore || this._createViewportMetaSnapshot();

    if (this._canvasRenderer) {
      this._canvasRenderer.setLowQualityMode(false);
      this._canvasRenderer.setGridLayerVisible(false);
    }
    this.setData({ isPinching: true, overlayScale: this.data.canvasScale });

    if (this.data.showMagnifier) {
      this.setData({ showMagnifier: false });
    }
    this._cachedCompositeCanvas = null;
    this._compositeRect = null;

    if (!this._toolBeforePinch) {
      this._toolBeforePinch = this.data.tool;
    }

    const touch1 = touches[0];
    const touch2 = touches[1];
    this._touchStartDistance = this._getDistance(touch1, touch2);
    this._touchStartScale = this.data.canvasScale;
    this._touchStartBackgroundScale = this.data.backgroundScale;
    this._lockScaleRatio = (this.data.canvasScale > 0)
      ? (this.data.backgroundScale / this.data.canvasScale)
      : 1;

    this._pinchCenterX = (touch1.clientX + touch2.clientX) / 2;
    this._pinchCenterY = (touch1.clientY + touch2.clientY) / 2;
    this._pinchStartCenterX = this._pinchCenterX;
    this._pinchStartCenterY = this._pinchCenterY;
    this._pinchConfirmed = false;
    this._smoothedPinchScaleChange = 1;
    this._smoothedPinchCenterX = this._pinchCenterX;
    this._smoothedPinchCenterY = this._pinchCenterY;

    this._touchStartCanvasOffsetX = this.data.canvasOffsetX;
    this._touchStartCanvasOffsetY = this.data.canvasOffsetY;
    this._touchStartBackgroundOffsetX = this.data.backgroundOffsetX;
    this._touchStartBackgroundOffsetY = this.data.backgroundOffsetY;
    return true;
  },

  onWxsPinchStart() {
    const now = Date.now();
    this._lastCanvasTouchEventAt = now;

    if (this._isDrawing && !this._isPinching) {
      this._isDrawing = false;
      this._lastPos = null;
      if (this._history && this._history.getState().canUndo && (now - this._lastTouchTime) < 200) {
        this.onUndo();
      }
    }

    this._pendingDrawPos = null;
    this._pendingDrawTime = 0;
    this._lastPos = null;
    this._pendingPinch = null;
    this._canvasRect = null;
    if (this._pinchRafId) {
      this._cancelGestureFrame(this._pinchRafId);
      this._pinchRafId = null;
    }

    this._isPinching = true;
    this._isDrawing = false;
    this._isDragging = false;
    this._viewportHistoryBefore = this._viewportHistoryBefore || this._createViewportMetaSnapshot();

    if (this._canvasRenderer) {
      this._canvasRenderer.setLowQualityMode(false);
      this._canvasRenderer.setGridLayerVisible(false);
    }
    if (this.data.showMagnifier) {
      this.setData({ showMagnifier: false });
    }

    this._cachedCompositeCanvas = null;
    this._compositeRect = null;

    if (!this._toolBeforePinch) {
      this._toolBeforePinch = this.data.tool;
    }

    const updates = {
      isPinching: true,
      overlayScale: this.data.canvasScale
    };
    this.setData(updates);
  },

  onWxsPinchMove(state = {}) {
    this._lastCanvasTouchEventAt = Date.now();
    this._pendingWxsPinchRenderState = state;

    this._requestRealtimePinchRender();
  },

  _requestRealtimePinchRender(force = false) {
    if (this._pinchResizeRafId || this._pinchRenderTimer) return;

    const now = Date.now();
    const elapsed = now - (this._lastPinchRenderAt || 0);
    const delay = force ? 0 : Math.max(0, PINCH_RENDER_MIN_INTERVAL_MS - elapsed);

    this._pinchRenderTimer = setTimeout(() => {
      this._pinchRenderTimer = null;
      this._pinchResizeRafId = this._scheduleGestureFrame(() => {
        this._pinchResizeRafId = null;
        const pendingState = this._pendingWxsPinchRenderState;
        this._pendingWxsPinchRenderState = null;
        this._lastPinchRenderAt = Date.now();
        this._renderRealtimePinchResolution(pendingState);
      });
    }, delay);
  },

  _renderRealtimePinchResolution(state = {}) {
    if (!state || !this.data.canvasReady) return;
    const scale = Number(state.canvasScale);
    if (!Number.isFinite(scale) || scale <= 0) return;

    this._pinchRenderState = {
      canvasScale: scale,
      canvasOffsetX: Number.isFinite(Number(state.canvasOffsetX)) ? Number(state.canvasOffsetX) : this.data.canvasOffsetX,
      canvasOffsetY: Number.isFinite(Number(state.canvasOffsetY)) ? Number(state.canvasOffsetY) : this.data.canvasOffsetY
    };

    if (this._canvasRenderer) {
      this._canvasRenderer.setLowQualityMode(false);
      this._canvasRenderer.setGridLayerVisible(false);
    }

    this._syncCanvasResolution(false, { mode: 'pinch', scale });
    this._drawFullGrid({ skipResolutionSync: true });
  },

  onWxsPinchEnd(state = {}) {
    const toFinite = (value, fallback) => {
      const n = Number(value);
      return Number.isFinite(n) ? n : fallback;
    };

    this._lastCanvasTouchEventAt = Date.now();
    this._isPinching = false;
    this._isDrawing = false;
    this._lastPos = null;
    this._pendingDrawPos = null;
    this._pendingDrawTime = 0;
    this._canvasRect = null;
    this._pendingPinch = null;
    if (this._pinchRafId) {
      this._cancelGestureFrame(this._pinchRafId);
      this._pinchRafId = null;
    }
    if (this._pinchResizeRafId) {
      this._cancelGestureFrame(this._pinchResizeRafId);
      this._pinchResizeRafId = null;
    }
    if (this._pinchRenderTimer) {
      clearTimeout(this._pinchRenderTimer);
      this._pinchRenderTimer = null;
    }
    this._pendingWxsPinchRenderState = null;
    this._lastPinchRenderAt = Date.now();
    this._renderRealtimePinchResolution(state);
    this._endRenderGesture();

    const nextScale = toFinite(state.canvasScale, this.data.canvasScale);
    const updates = {
      canvasOffsetX: toFinite(state.canvasOffsetX, this.data.canvasOffsetX),
      canvasOffsetY: toFinite(state.canvasOffsetY, this.data.canvasOffsetY),
      canvasScale: nextScale,
      overlayScale: nextScale,
      currentZoomLabel: this._getZoomLabel(nextScale),
      isPinching: false,
      ...this._getGridOverlayMetrics(nextScale)
    };

    if (this.data.backgroundImage) {
      updates.backgroundOffsetX = toFinite(state.backgroundOffsetX, this.data.backgroundOffsetX);
      updates.backgroundOffsetY = toFinite(state.backgroundOffsetY, this.data.backgroundOffsetY);
      updates.backgroundScale = toFinite(state.backgroundScale, this.data.backgroundScale);
    }

    const remainingTouches = Math.max(0, Math.floor(toFinite(state.remainingTouches, 0)));

    if (remainingTouches === 0 && this._toolBeforePinch) {
      updates.tool = this._toolBeforePinch;
      this._toolBeforePinch = null;
    }

    this.setData(updates, () => {
      this._pinchRenderState = null;
      if (this._canvasRenderer) {
        this._canvasRenderer.setLowQualityMode(false);
        this._canvasRenderer.setGridLayerVisible(true);
        this._canvasRenderer.clearCaches();
      }
      this._syncCanvasResolution(true, { mode: 'high', scale: nextScale });
      this._drawFullGrid({ skipResolutionSync: true });
      this._updateAxisLabels();
      this._updateCanvasAreaRect();
      this._updateCanvasRect();
      this._pushViewportHistory(this._viewportHistoryBefore, 'viewport');
      this._viewportHistoryBefore = null;
      this._scheduleLocalRecoveryDraft();
    });
  },

  onWxsDragStart() {
    this._lastCanvasTouchEventAt = Date.now();
    this._isDragging = true;
    this._pendingDrawPos = null;
    this._viewportHistoryBefore = this._viewportHistoryBefore || this._createViewportMetaSnapshot();

    if (this._renderScheduler) {
      this._renderScheduler.startGesture();
    }
  },

  onWxsDragMove(state = {}) {
    this._lastCanvasTouchEventAt = Date.now();
    const toFinite = (value, fallback) => {
      const n = Number(value);
      return Number.isFinite(n) ? n : fallback;
    };

    this._pinchRenderState = {
      canvasScale: this.data.canvasScale
    };

    const updates = {};
    if (this.data.locked && this.data.backgroundImage) {
      updates.canvasOffsetX = toFinite(state.canvasOffsetX, this.data.canvasOffsetX);
      updates.canvasOffsetY = toFinite(state.canvasOffsetY, this.data.canvasOffsetY);
      updates.backgroundOffsetX = toFinite(state.backgroundOffsetX, this.data.backgroundOffsetX);
      updates.backgroundOffsetY = toFinite(state.backgroundOffsetY, this.data.backgroundOffsetY);
    } else if (this._getActiveTransformTarget() === 'background') {
      updates.backgroundOffsetX = toFinite(state.backgroundOffsetX, this.data.backgroundOffsetX);
      updates.backgroundOffsetY = toFinite(state.backgroundOffsetY, this.data.backgroundOffsetY);
    } else {
      updates.canvasOffsetX = toFinite(state.canvasOffsetX, this.data.canvasOffsetX);
      updates.canvasOffsetY = toFinite(state.canvasOffsetY, this.data.canvasOffsetY);
    }

    this.setData(updates, () => {
      this._drawFullGrid({ skipResolutionSync: true });
    });
  },

  onWxsDragEnd(state = {}) {
    const toFinite = (value, fallback) => {
      const n = Number(value);
      return Number.isFinite(n) ? n : fallback;
    };

    this._lastCanvasTouchEventAt = Date.now();
    this._isDragging = false;
    this._endRenderGesture();

    const updates = {};
    if (this.data.locked && this.data.backgroundImage) {
      updates.canvasOffsetX = toFinite(state.canvasOffsetX, this.data.canvasOffsetX);
      updates.canvasOffsetY = toFinite(state.canvasOffsetY, this.data.canvasOffsetY);
      updates.backgroundOffsetX = toFinite(state.backgroundOffsetX, this.data.backgroundOffsetX);
      updates.backgroundOffsetY = toFinite(state.backgroundOffsetY, this.data.backgroundOffsetY);
    } else if (this._getActiveTransformTarget() === 'background') {
      updates.backgroundOffsetX = toFinite(state.backgroundOffsetX, this.data.backgroundOffsetX);
      updates.backgroundOffsetY = toFinite(state.backgroundOffsetY, this.data.backgroundOffsetY);
    } else {
      updates.canvasOffsetX = toFinite(state.canvasOffsetX, this.data.canvasOffsetX);
      updates.canvasOffsetY = toFinite(state.canvasOffsetY, this.data.canvasOffsetY);
    }

    this.setData(updates, () => {
      this._pinchRenderState = null;
      this._updateCanvasAreaRect();
      this._updateCanvasRect();
      this._drawFullGrid();
      this._pushViewportHistory(this._viewportHistoryBefore, 'viewport');
      this._viewportHistoryBefore = null;
      this._scheduleLocalRecoveryDraft();
    });
  },

  _getTargetRenderDpr(scale, mode) {
    const activeScale = Math.max(0.1, Number(scale == null ? this.data.canvasScale : scale) || 1);
    const qualityMode = mode || 'high';
    if (this._layoutRenderDpr && activeScale <= 1.001 && qualityMode !== 'pinch') {
      return Math.max(1, Number(this._layoutRenderDpr) || 1);
    }

    const baseWidth = Math.max(1, Number(this.data.canvasAreaWidth || this.data.boardCanvasWidth || this.data.canvasWidth) || 1);
    const baseHeight = Math.max(1, Number(this.data.canvasAreaHeight || this.data.boardCanvasHeight || this.data.canvasHeight) || 1);
    const systemDpr = Math.max(1, this._dpr || this._getSystemPixelRatio());
    const maxDprByWidth = MAX_REALTIME_PHYSICAL_SIZE / baseWidth;
    const maxDprByHeight = MAX_REALTIME_PHYSICAL_SIZE / baseHeight;
    const scaleBoost = Math.sqrt(activeScale);
    const rawTargetDpr = systemDpr * this._getInitialQualityScale() * scaleBoost;
    const modeCap = qualityMode === 'pinch' ? PINCH_MAX_RENDER_DPR : HIGH_MAX_RENDER_DPR;
    const cappedTargetDpr = Math.min(rawTargetDpr, modeCap, maxDprByWidth, maxDprByHeight);
    const targetDpr = this._snapRenderDpr(cappedTargetDpr, qualityMode);

    return Math.max(1, targetDpr);
  },

  _snapRenderDpr(dpr, mode = 'high') {
    const value = Math.max(1, Number(dpr) || 1);
    if (mode !== 'pinch') return value;
    for (let i = 0; i < RENDER_DPR_STEPS.length; i++) {
      if (value <= RENDER_DPR_STEPS[i]) return RENDER_DPR_STEPS[i];
    }
    return RENDER_DPR_STEPS[RENDER_DPR_STEPS.length - 1];
  },

  _syncCanvasResolution(force = false, options = {}) {
    if (!this._canvas || !this._ctx) return false;

    const width = Math.max(1, Number(this.data.canvasAreaWidth || this.data.boardCanvasWidth || this.data.canvasWidth) || 1);
    const height = Math.max(1, Number(this.data.canvasAreaHeight || this.data.boardCanvasHeight || this.data.canvasHeight) || 1);
    const targetDpr = this._getTargetRenderDpr(options.scale, options.mode);
    const resolutionKey = [width, height, targetDpr.toFixed(3)].join(':');

    if (!force && this._renderResolutionKey === resolutionKey) {
      this._renderDpr = targetDpr;
      return false;
    }

    this._resizeCanvasLayers(width, height, targetDpr);

    this._renderDpr = targetDpr;
    this._renderResolutionKey = resolutionKey;
    return true;
  },

  _resizeCanvasLayers(width, height, dpr) {
    const layers = [
      { canvas: this._pixelCanvas || this._canvas, ctx: this._pixelCtx || this._ctx, component: this._pixelCanvasComponent },
      { canvas: this._textCanvas, ctx: this._textCtx, component: this._textCanvasComponent },
      { canvas: this._gridCanvas, ctx: this._gridCtx, component: this._gridCanvasComponent }
    ];

    const seen = new Set();
    layers.forEach((layer) => {
      if (!layer.canvas || !layer.ctx || seen.has(layer.canvas)) return;
      seen.add(layer.canvas);
      if (layer.component && typeof layer.component.resizeWithDpr === 'function') {
        layer.component.resizeWithDpr(width, height, dpr);
        return;
      }
      resize2dCanvas({
        canvas: layer.canvas,
        ctx: layer.ctx,
        width,
        height,
        dpr
      });
    });
  },

  _clampGridSize(size) {
    const n = parseInt(size, 10);
    if (Number.isNaN(n)) return null;
    return Math.max(MIN_GRID_SIZE, Math.min(MAX_GRID_SIZE, n));
  },

  /**
   * 完美实现：缓存 canvas-area 的位置，用于坐标转换
   */
  _updateCanvasAreaRect() {
    wx.createSelectorQuery()
      .select('.canvas-area')
      .boundingClientRect()
      .exec((res) => {
        if (patternOp.current(this) && res && res[0]
            && Number.isFinite(res[0].width) && res[0].width > 0
            && Number.isFinite(res[0].height) && res[0].height > 0) {
          this._canvasAreaRect = res[0];
          
          // 完美版：同步更新到 data，供组件使用
          this.setData({
            canvasAreaWidth: res[0].width,
            canvasAreaHeight: res[0].height,
            canvasAreaLeft: res[0].left || 0,
            canvasAreaTop: res[0].top || 0,
            minCanvasScale: this._minScale || 0.5,
            maxCanvasScale: this._getMaxScale()
          }, () => this._redrawMeasuredCanvasArea());
          
        }
      });
  },

  _resolveCanvasAreaRect(callback) {
    if (this._canvasAreaRect && this._canvasAreaRect.width && this._canvasAreaRect.height) {
      callback(this._canvasAreaRect);
      return;
    }

    wx.createSelectorQuery()
      .select('.canvas-area')
      .boundingClientRect()
      .exec((res) => {
        const rect = res && res[0];
        if (!patternOp.current(this) || !rect
            || !Number.isFinite(rect.width) || rect.width <= 0
            || !Number.isFinite(rect.height) || rect.height <= 0) {
          callback(null);
          return;
        }

        this._canvasAreaRect = rect;
        this.setData({
          canvasAreaWidth: rect.width,
          canvasAreaHeight: rect.height,
          canvasAreaLeft: rect.left || 0,
          canvasAreaTop: rect.top || 0,
          minCanvasScale: this._minScale || 0.5,
          maxCanvasScale: this._getMaxScale()
        }, () => this._redrawMeasuredCanvasArea());
        callback(rect);
      });
  },

  _redrawMeasuredCanvasArea() {
    if (!patternOp.current(this)) return;
    // Host dimensions have reached the view; sync all buffers before painting.
    this._drawFullGrid();
  },

  _createRecoveryStateObject() {
    this._ensurePixelStoreFromGrid();
    const pixelSnapshot = this._pixelStore ? this._pixelStore.createSnapshot() : null;

    return {
      gridData: null,
      pixelSnapshot: pixelSnapshot ? {
        gridSize: pixelSnapshot.gridSize,
        gridRows: pixelSnapshot.gridRows,
        palette: pixelSnapshot.palette,
        ...(pixelSnapshot.labelOverrides && { labelOverrides: pixelSnapshot.labelOverrides }),
        indicesPacked: this._packPixelIndices(pixelSnapshot.indices)
      } : null,
      gridSize: this.data.gridSize,
      gridRows: this.data.gridRows || this.data.gridSize,
      canvasOffsetX: this.data.canvasOffsetX,
      canvasOffsetY: this.data.canvasOffsetY,
      canvasScale: this.data.canvasScale,
      backgroundOffsetX: this.data.backgroundOffsetX,
      backgroundOffsetY: this.data.backgroundOffsetY,
      backgroundScale: this.data.backgroundScale,
      backgroundMirror: !!this.data.backgroundMirror,
      locked: !!this.data.locked,
      showBackground: !!this.data.showBackground,
      backgroundImage: this.data.backgroundImage || '',
      backgroundImageWidth: this.data.backgroundImageWidth || 0,
      backgroundImageHeight: this.data.backgroundImageHeight || 0
    };
  },

  _snapshotState() {
    const state = this._createRecoveryStateObject();
    return JSON.stringify(state);
  },

  _packPixelIndices(indices) {
    if (!indices || !indices.length) return '';
    const chunkSize = 0x8000;
    let packed = '';
    for (let i = 0; i < indices.length; i += chunkSize) {
      const chunk = indices.subarray ? indices.subarray(i, i + chunkSize) : indices.slice(i, i + chunkSize);
      packed += String.fromCharCode.apply(null, chunk);
    }
    return packed;
  },

  _unpackPixelIndices(packed) {
    if (typeof packed !== 'string' || !packed.length) return new Uint16Array(0);
    const indices = new Uint16Array(packed.length);
    for (let i = 0; i < packed.length; i++) {
      indices[i] = packed.charCodeAt(i);
    }
    return indices;
  },

  _restoreState(snapshotInput) {
    if (!snapshotInput) return;
    let snapshot = snapshotInput;
    if (typeof snapshotInput === 'string') {
      try {
        snapshot = JSON.parse(snapshotInput);
      } catch (e) {
        return;
      }
    }
    if (!snapshot || (!Array.isArray(snapshot.gridData) && !snapshot.pixelSnapshot)) return;

    if (snapshot.pixelSnapshot && snapshot.pixelSnapshot.gridSize) {
      const rawIndices = snapshot.pixelSnapshot.indices;
      const indexArray = rawIndices && typeof rawIndices === 'object'
        ? Object.keys(rawIndices)
          .filter((key) => /^\d+$/.test(key))
          .sort((a, b) => Number(a) - Number(b))
          .map((key) => rawIndices[key])
        : [];
      const typedSnapshot = {
        gridSize: snapshot.pixelSnapshot.gridSize,
        gridRows: snapshot.pixelSnapshot.gridRows || snapshot.pixelSnapshot.gridSize,
        palette: Array.isArray(snapshot.pixelSnapshot.palette) ? snapshot.pixelSnapshot.palette : [''],
        labelOverrides: snapshot.pixelSnapshot.labelOverrides,
        indices: snapshot.pixelSnapshot.indicesPacked
          ? this._unpackPixelIndices(snapshot.pixelSnapshot.indicesPacked)
          : rawIndices instanceof Uint16Array
          ? rawIndices
          : new Uint16Array(Array.isArray(rawIndices) ? rawIndices : indexArray)
      };
      this._ensurePixelStoreFromGrid();
      this._pixelStore.restoreSnapshot(typedSnapshot);
    } else {
      this._gridData = snapshot.gridData;
      this._pixelStore = PixelStore.fromGridData(this._gridData);
    }
    this._gridData = null;
    const nextSize = this._pixelStore.gridSize;
    const nextRows = this._pixelStore.gridRows;
    const needResizeCanvas = nextSize !== this.data.gridSize || nextRows !== (this.data.gridRows || this.data.gridSize);
    
    if (needResizeCanvas) {
      const layout = this._getSnappedCanvasLayout(nextSize, nextRows);
      const canvasSize = layout.canvasSize;
      this._layoutRenderDpr = layout.renderDpr;
      this._renderResolutionKey = '';
      this.setData({
        gridSize: nextSize,
        gridRows: nextRows,
        canvasWidth: layout.canvasWidth,
        canvasHeight: layout.canvasHeight,
        coordinateCellSize: layout.coordinateCellSize,
        boardInset: layout.boardInset,
        boardCanvasWidth: layout.boardCanvasWidth,
        boardCanvasHeight: layout.boardCanvasHeight,
        gridCellSize: layout.cellSize,
        maxCanvasScale: this._getMaxScale(layout.canvasWidth, layout.cellSize),
        majorGridSizePx: layout.cellSize * 5,
        canvasOffsetX: snapshot.canvasOffsetX == null ? this.data.canvasOffsetX : snapshot.canvasOffsetX,
        canvasOffsetY: snapshot.canvasOffsetY == null ? this.data.canvasOffsetY : snapshot.canvasOffsetY,
        canvasScale: snapshot.canvasScale == null ? this.data.canvasScale : snapshot.canvasScale,
        overlayScale: snapshot.canvasScale == null ? this.data.overlayScale : snapshot.canvasScale,
        backgroundOffsetX: snapshot.backgroundOffsetX == null ? this.data.backgroundOffsetX : snapshot.backgroundOffsetX,
        backgroundOffsetY: snapshot.backgroundOffsetY == null ? this.data.backgroundOffsetY : snapshot.backgroundOffsetY,
        backgroundScale: snapshot.backgroundScale == null ? this.data.backgroundScale : snapshot.backgroundScale,
        backgroundMirror: snapshot.backgroundMirror == null ? this.data.backgroundMirror : snapshot.backgroundMirror,
        locked: snapshot.locked == null ? this.data.locked : snapshot.locked,
        showBackground: snapshot.showBackground == null ? this.data.showBackground : snapshot.showBackground,
        backgroundImage: snapshot.backgroundImage == null ? this.data.backgroundImage : snapshot.backgroundImage,
        backgroundImageWidth: snapshot.backgroundImageWidth == null ? 0 : snapshot.backgroundImageWidth,
        backgroundImageHeight: snapshot.backgroundImageHeight == null ? 0 : snapshot.backgroundImageHeight
      });
      this._updateAxisLabels();
    } else {
      this.setData({
        canvasOffsetX: snapshot.canvasOffsetX == null ? this.data.canvasOffsetX : snapshot.canvasOffsetX,
        canvasOffsetY: snapshot.canvasOffsetY == null ? this.data.canvasOffsetY : snapshot.canvasOffsetY,
        canvasScale: snapshot.canvasScale == null ? this.data.canvasScale : snapshot.canvasScale,
        overlayScale: snapshot.canvasScale == null ? this.data.overlayScale : snapshot.canvasScale,
        backgroundOffsetX: snapshot.backgroundOffsetX == null ? this.data.backgroundOffsetX : snapshot.backgroundOffsetX,
        backgroundOffsetY: snapshot.backgroundOffsetY == null ? this.data.backgroundOffsetY : snapshot.backgroundOffsetY,
        backgroundScale: snapshot.backgroundScale == null ? this.data.backgroundScale : snapshot.backgroundScale,
        backgroundMirror: snapshot.backgroundMirror == null ? this.data.backgroundMirror : snapshot.backgroundMirror,
        locked: snapshot.locked == null ? this.data.locked : snapshot.locked,
        showBackground: snapshot.showBackground == null ? this.data.showBackground : snapshot.showBackground,
        backgroundImage: snapshot.backgroundImage == null ? this.data.backgroundImage : snapshot.backgroundImage,
        backgroundImageWidth: snapshot.backgroundImageWidth == null ? 0 : snapshot.backgroundImageWidth,
        backgroundImageHeight: snapshot.backgroundImageHeight == null ? 0 : snapshot.backgroundImageHeight
      });
    }

    // Older local snapshots did not carry dimensions. Preserve their background
    // and retrieve metadata, rather than leaving zero dimensions or borrowing
    // the previous document's image size.
    if (this.data.backgroundImage && (!this.data.backgroundImageWidth || !this.data.backgroundImageHeight)) {
      this._updateBackgroundImageInfo(this.data.backgroundImage);
    }
    this._rebuildColorStatsFromGrid();
    this._updateCanvasRect();
    this._drawFullGrid();
    this._updateUsedColors();
    this._updateHasPixels();
  },

  _normalizeColor(color) {
    // 透明仅由 null/undefined/空字符串 表示；白色是有效可绘制颜色
    if (color === null || color === undefined || color === '') return null;
    return String(color).toUpperCase();
  },

  _ensurePixelStoreFromGrid() {
    if (this._pixelStore && this._pixelStore.gridSize === this.data.gridSize
      && this._pixelStore.gridRows === (this.data.gridRows || this.data.gridSize)) return;
    const fallbackGrid = Array.isArray(this._gridData) ? this._gridData : [];
    this._pixelStore = fallbackGrid.length
      ? PixelStore.fromGridData(fallbackGrid)
      : new PixelStore(this.data.gridSize || 0, [], this.data.gridRows || this.data.gridSize || 0);
  },

  _getPixelColor(row, col) {
    this._ensurePixelStoreFromGrid();
    const color = this._pixelStore ? this._pixelStore.getPixelHex(row, col) : '';
    return color || null;
  },

  _getPixelColorByOffset(offset) {
    this._ensurePixelStoreFromGrid();
    const color = this._pixelStore ? this._pixelStore.getPixelHexByOffset(offset) : '';
    return color || null;
  },

  _setPixelColor(row, col, color) {
    this._ensurePixelStoreFromGrid();
    if (!this._pixelStore) return false;
    return this._pixelStore.setPixelHex(row, col, color);
  },

  _scheduleUsedColorsUpdate() {
    if (this._usedColorsTimer) clearTimeout(this._usedColorsTimer);
    this._usedColorsTimer = setTimeout(() => {
      this._usedColorsTimer = null;
      this._updateUsedColors();
    }, 300);
  },

  _bumpColorCount(color, delta) {
    const c = this._normalizeColor(color);
    if (c === null) return; // 透明色不计数
    const next = (this._colorUsageMap.get(c) || 0) + delta;
    if (next <= 0) this._colorUsageMap.delete(c);
    else this._colorUsageMap.set(c, next);
    this._nonWhiteCount = Math.max(0, this._nonWhiteCount + delta);
  },

  _rebuildColorStatsFromGrid() {
    this._ensurePixelStoreFromGrid();
    this._colorUsageMap = this._pixelStore ? this._pixelStore.getColorUsageMap() : new Map();
    this._nonWhiteCount = 0;
    this._colorUsageMap.forEach((count) => {
      this._nonWhiteCount += count;
    });
    if (this._canvasRenderer) this._canvasRenderer.invalidatePixelLayer();
  },

  _getOverlayColorCodeMap() {
    const colorsWithCode = this.data.colorsWithCode || [];
    const sourceCodes = this._hexCodeMap || {};
    const usedHexes = this._pixelStore ? Array.from(this._pixelStore.getColorUsageMap().keys()) : [];
    const cacheKey = colorsWithCode
      .map((item) => `${item && item.hex ? String(item.hex).toUpperCase() : ''}:${item && item.code ? item.code : ''}`)
      .join('|') + '::' + Object.keys(sourceCodes)
      .map(hex => `${hex.toUpperCase()}:${sourceCodes[hex]}`).join('|') + '::' + usedHexes.join('|');
    if (this._colorCodeMapCache && this._colorCodeMapCacheKey === cacheKey) {
      return this._colorCodeMapCache;
    }

    const colorCodeMap = {};
    colorsWithCode.forEach((item) => {
      if (item && item.hex && item.code) {
        colorCodeMap[item.hex.toUpperCase()] = item.code;
      }
    });
    // Imported/recovered patterns retain their material codes even when
    // the current kit assigns a different code to the same RGB.
    Object.keys(sourceCodes).forEach(hex => {
      if (sourceCodes[hex]) colorCodeMap[hex.toUpperCase()] = sourceCodes[hex];
    });
    usedHexes.forEach(hex => {
      if (!colorCodeMap[hex] && /^#[0-9A-F]{6}$/.test(hex)) colorCodeMap[hex] = `HEX_${hex.slice(1)}`;
    });
    this._colorCodeMapCacheKey = cacheKey;
    this._colorCodeMapCache = colorCodeMap;
    return colorCodeMap;
  },

  _getGridColorCodeMap() {
    const result = { ...this._getOverlayColorCodeMap() };
    const stats = this._buildColorStats(), labels = buildGridColorLabels(stats);
    stats.forEach(item => { result[item.hex] = labels.get(String(item.id)); });
    return result;
  },

  _getColorItemByHex(hex) {
    if (!hex) return null;
    const code = this._getColorCode(hex);
    return code ? { hex: String(hex).toUpperCase(), code } : null;
  },

  _getColorRgbList() {
    const colors = this.data.colors || [];
    const cacheKey = colors.map((color) => String(color || '').toUpperCase()).join('|');
    if (this._colorRgbCache && this._colorRgbCacheKey === cacheKey) {
      return this._colorRgbCache;
    }

    this._colorRgbCacheKey = cacheKey;
    this._colorRgbCache = colors
      .map((color) => {
        const rgb = this._hexToRGB(color);
        return rgb ? { color, rgb } : null;
      })
      .filter(Boolean);
    return this._colorRgbCache;
  },

  _getRenderState() {
    const pinchRenderState = this._pinchRenderState || {};
    return {
      canvasWidth: this.data.canvasWidth,
      canvasHeight: this.data.canvasHeight,
      boardCanvasWidth: this.data.boardCanvasWidth || this.data.canvasWidth,
      boardCanvasHeight: this.data.boardCanvasHeight || this.data.canvasHeight,
      boardInset: this.data.boardInset || 0,
      surfaceWidth: this.data.canvasAreaWidth || this.data.boardCanvasWidth || this.data.canvasWidth,
      surfaceHeight: this.data.canvasAreaHeight || this.data.boardCanvasHeight || this.data.canvasHeight,
      gridSize: this.data.gridSize,
      gridRows: this.data.gridRows || this.data.gridSize,
      showGrid: !this._isPinching,
      renderCodes: true,
      viewportMode: true,
      isPinching: this._isPinching,
      canvasOffsetX: pinchRenderState.canvasOffsetX == null ? this.data.canvasOffsetX : pinchRenderState.canvasOffsetX,
      canvasOffsetY: pinchRenderState.canvasOffsetY == null ? this.data.canvasOffsetY : pinchRenderState.canvasOffsetY,
      canvasScale: pinchRenderState.canvasScale == null ? this.data.canvasScale : pinchRenderState.canvasScale,
      backgroundImage: this.data.backgroundImage,
      dpr: this._dpr,
      renderDpr: this._renderDpr
    };
  },

  _queueRenderChangedPixels(changedCells) {
    if (!changedCells || changedCells.size === 0) return;
    
    // 确保队列存在
    if (!this._pendingChangedCells) {
      this._pendingChangedCells = new Set();
    }
    
    // 合并到待渲染队列
    changedCells.forEach((k) => this._pendingChangedCells.add(k));
    
    // 如果已有待执行的渲染，直接返回（合并到同一批次）
    if (this._renderTimer) return;
    
    // 使用短延迟合并渲染（约一帧时间）
    this._renderTimer = setTimeout(() => {
      const cells = new Set(this._pendingChangedCells);
      this._pendingChangedCells.clear();
      this._renderTimer = null;
      this._renderChangedPixels(cells);
      this._scheduleLocalRecoveryDraft();
    }, 16);
  },

  _getHeaderLayout(info = {}, menuButton = {}) {
    const width = Number(info.windowWidth) > 0 ? Number(info.windowWidth) : 375;
    const status = Number(info.statusBarHeight);
    const statusBarHeight = Number.isFinite(status) && status >= 0 ? status : 20;
    const height = Number(menuButton.height);
    const capsuleHeight = Number.isFinite(height) && height > 0 ? height : 32;
    const top = Number(menuButton.top);
    const capsuleTop = Number.isFinite(top) && top >= statusBarHeight ? Math.max(4, top - statusBarHeight) : 6;
    const left = Number(menuButton.left);
    // Navigation content ends before the native capsule; actions sit below it.
    const navRightInset = Number.isFinite(left) && left > 0 && left <= width
      ? Math.max(16, width - left + 8) : 112;
    return { statusBarHeight, capsuleHeight, capsuleTop,
      navBarHeight: Math.max(44, capsuleHeight + capsuleTop * 2), navRightInset };
  },

  onLoad(options) {
    this._drawDocumentGeneration = (this._drawDocumentGeneration || 0) + 1;
    this._drawSaveOperation = null;
    this._boxOwnedSaveId = '';
    this._boxSavedPixelBaseline = '';
    this._boxSaveReceipt = null;
    this._boxDrawingRevision = null;
    this._draftWriteToken = null;
    this._protocolPending = {};
    this._protocolBoxReceipt = null;
    this._recoverySavedClean = false;
    // Mutable drawing caches belong to this page instance, not the Page definition.
    this._pendingChangedCells = new Set();
    this._colorUsageMap = new Map();
    this._loadScopedRecoveryKey();
    const { storageKey, source } = options;
    const info = wx.getSystemInfoSync();
    this._rpxToPx = (Number(info.windowWidth) || 375) / 750;
    this._colorbarSafeBottomPx = info.safeArea ? Math.max(0, (Number(info.screenHeight) || Number(info.windowHeight) || 0) - Number(info.safeArea.bottom || 0)) : 0;
    this._dpr = Math.max(1, Number(info.pixelRatio) || 1);
    const headerLayout = this._getHeaderLayout(info, wx.getMenuButtonBoundingClientRect() || {});
    
    // 完美版：初始化渲染调度器
    this._renderScheduler = getScheduler();
    this._canvasRenderer = new CanvasRenderer({
      getColorCodeMap: () => this._getGridColorCodeMap(),
      getState: () => this._getRenderState(),
      getPixelColor: (row, col) => this._getPixelColor(row, col),
      getPixelColorByOffset: (offset) => this._getPixelColorByOffset(offset)
    });
    this._colorBarManager = new ColorBarManager({
      getState: () => this.data
    });
    this._magnifierModule = new Magnifier({
      size: 100
    });
    this._toolEngine = new ToolEngine({
      getGridSize: () => this.data.gridSize,
      getGridRows: () => this.data.gridRows || this.data.gridSize,
      getPixel: (row, col) => this._getPixelColor(row, col),
      setPixel: (row, col, color) => this._setPixelColor(row, col, color),
      paintPixel: (row, col, paintOptions) => this._paintPixel(row, col, paintOptions)
    });
    
    this.setData({
      storageKey: storageKey || '',
      source: source || 'blank',
      ...headerLayout
    });
    
    // 加载品牌和色卡数据
    this.loadBrandsAndPalettes();
    
    // 初始化颜色行
    this._updateColorRows();
    
    if (source === 'result' || source === 'ai-result' || source === 'preview') {
      if (storageKey) this._loadDrawData(storageKey);
      else this._failDrawLoad('编辑内容已失效，请返回重新打开原图纸。');
    } else if (options.draftId) {
      this._loadDraftForEdit(options.draftId);
    } else {
      this._initData();
      this._tryRestoreLocalDraft();
    }
  },

  loadBrandsAndPalettes() {
    return this._ownedRequest.get('/bead/brands').then((data) => {
      if (!data || typeof data !== 'object') throw new Error('empty brands');
      const brandNames = Object.keys(data);
      if (!brandNames.length) throw new Error('empty brands');

      const brandList = brandNames.map((name) => name.toUpperCase());

      // 使用源数据中已有的品牌（来自 _loadDrawData 或初始数据），否则用 API 首个品牌
      const currentBrand = String(this.data.brand || '').toUpperCase();
      if (currentBrand && !brandList.includes(currentBrand) && this._hasDrawableContent()) {
        this._setLocalRecoveryFeedback({ brandList, localRecoveryError: '来源品牌色卡暂未提供，已保留原作品品牌和材料色号。' });
        return;
      }
      const matchedBrand = brandList.includes(currentBrand) ? currentBrand : brandList[0];
      const brandIndex = brandList.indexOf(matchedBrand);

      this.setData({
        brandList: brandList,
        brand: matchedBrand,
        brandIndex: brandIndex >= 0 ? brandIndex : 0,
        _brandKitsMap: data
      });

      return this.loadPaletteColors(matchedBrand, this.data.selectedKitId);
    }).catch(() => {
      diagnostics.error('加载品牌列表失败，使用默认值');
      this.setData({
        brandList: [],
        brandIndex: 0,
        colors: this.data.colors.length ? this.data.colors : DEFAULT_COLORS
      }, () => {
        this._updateColorRows();
      });
    });
  },

  _beginPaletteLoad() {
    this._paletteLoadEpoch = (this._paletteLoadEpoch || 0) + 1;
    return this._paletteLoadEpoch;
  },

  _paletteLoadCurrent(epoch) {
    return epoch === this._paletteLoadEpoch && patternOp.current(this);
  },

  loadPaletteColors(brandName, preferredKitId = null) {
    const epoch = this._beginPaletteLoad();
    // 先获取品牌ID
    return this._ownedRequest.get('/bead/brand-list').then((brandList) => {
      if (!this._paletteLoadCurrent(epoch)) return;
      if (!brandList || !brandList.length) throw new Error('empty brand list');

      // 查找匹配的品牌
      const brand = brandList.find(b => b.name.toLowerCase() === brandName.toLowerCase());
      if (!brand) throw new Error('brand not found');

      // 保存品牌ID
      this._currentBrandId = brand.id;

      // 根据品牌ID获取套餐列表
      return this._ownedRequest.get(`/bead/brands/${brand.id}/kits`);
    }).then((kits) => {
      if (!this._paletteLoadCurrent(epoch)) return;
      if (!kits || !kits.length) throw new Error('empty kits');

      const preferredKit = kits.find(k => String(k.id) === String(preferredKitId));
      if (preferredKit) {
        this.setData({ kitList: kits, selectedKitId: preferredKit.id, selectedKitName: preferredKit.name });
        return this.loadKitColors(preferredKit.id, epoch);
      }

      // 从源数据中提取颜色ID，用于精准匹配套餐
      const sourceColorIds = this._getSourceColorIds();
      if (sourceColorIds.length > 0) {
        return this._matchKitByColorIds(kits, sourceColorIds, epoch);
      }

      // 无源颜色ID时（新建画布），用 colorCount 匹配
      let selectedKit = kits[0];
      const targetColorCount = this._editSourceColorCount;
      if (targetColorCount > 0) {
        const exactMatch = kits.find(k => (k.colorCount || 0) === targetColorCount);
        if (exactMatch) {
          selectedKit = exactMatch;
        } else {
          const sorted = [...kits].sort((a, b) => (a.colorCount || 0) - (b.colorCount || 0));
          const larger = sorted.find(k => (k.colorCount || 0) >= targetColorCount);
          if (larger) selectedKit = larger;
          else selectedKit = sorted[sorted.length - 1];
        }
      }

      this.setData({
        kitList: kits,
        selectedKitId: selectedKit.id,
        selectedKitName: selectedKit.name
      });

      return this.loadKitColors(selectedKit.id, epoch);
    }).then(() => this._paletteLoadCurrent(epoch)).catch((err) => {
      if (!this._paletteLoadCurrent(epoch)) return;
      diagnostics.error('加载套餐列表失败:', err);
      if (!this.data.colors.length) this.setData({ colors: DEFAULT_COLORS });
      this._updateColorRows();
      wx.showToast({ title: '色卡加载失败，请重新选择', icon: 'none' });
      return false;
    });
  },

  /**
   * 从源色板中提取颜色ID列表
   */
  _getSourceColorIds() {
    const palette = this._originalColorPalette;
    if (!palette || !palette.length) return [];
    return palette
      .filter(c => c && (c.id || c.name))
      .map(c => c.id || c.name);
  },

  /**
   * 通过颜色ID匹配最合适的套餐
   * 加载所有候选套餐的颜色，计算与源颜色ID的重叠数，选最佳匹配
   */
  _matchKitByColorIds(kits, sourceColorIds, epoch = this._beginPaletteLoad()) {
    const sourceSet = new Set(sourceColorIds.map(normalizeBeadCode).filter(Boolean));

    // 并行加载所有候选套餐的颜色
    return Promise.all(kits.map(kit =>
      this._ownedRequest.get(`/bead/kits/${kit.id}/colors`).then(colors => {
        const kitColorIds = new Set(
          (colors || []).map(c => normalizeBeadCode(c.code || c.name)).filter(Boolean)
        );
        const matchCount = [...sourceSet].filter(id => kitColorIds.has(id)).length;
        return { kit, matchCount, totalMatched: kitColorIds.size };
      }).catch(() => ({ kit, matchCount: 0, totalMatched: 0 }))
    )).then(results => {
      if (!this._paletteLoadCurrent(epoch)) return;
      // Used-colour count is not a kit identity. Cover the source codes first;
      // among equal matches prefer the smallest kit, independently of API order.
      results.sort((a, b) => b.matchCount - a.matchCount
        || (a.kit.colorCount || a.totalMatched) - (b.kit.colorCount || b.totalMatched)
        || String(a.kit.id).localeCompare(String(b.kit.id)));
      const best = results[0];
      const selectedKit = best && best.matchCount > 0 ? best.kit : kits[0];

      diagnostics.log('[kit匹配] 最佳套餐:', selectedKit.name,
        '匹配颜色数:', best ? best.matchCount : 0,
        '/', sourceColorIds.length);

      this.setData({
        kitList: kits,
        selectedKitId: selectedKit.id,
        selectedKitName: selectedKit.name
      });

      return this.loadKitColors(selectedKit.id, epoch);
    });
  },

  loadKitColors(kitId, epoch = this._beginPaletteLoad()) {
    return this._ownedRequest.get(`/bead/kits/${kitId}/colors`).then((colorList) => {
      if (!this._paletteLoadCurrent(epoch)) return;
      if (!colorList || !colorList.length) throw new Error('empty colors');
      
      // 保存完整的颜色数据（包含色号）
      const colorsWithCode = colorList.map(c => ({
        hex: c.hex,
        code: c.code || c.name || '',
        sortKey: c.code || c.name || ''
      }));
      
      // 按色号排序（A01, A02, ..., A10, A11, ...）
      colorsWithCode.sort((a, b) => {
        // 提取字母和数字部分
        const matchA = a.sortKey.match(/^([A-Z]+)(\d+)$/);
        const matchB = b.sortKey.match(/^([A-Z]+)(\d+)$/);
        
        if (matchA && matchB) {
          // 先按字母排序
          if (matchA[1] !== matchB[1]) {
            return matchA[1].localeCompare(matchB[1]);
          }
          // 再按数字排序
          return parseInt(matchA[2]) - parseInt(matchB[2]);
        }
        
        // 如果格式不匹配，按字符串排序
        return a.sortKey.localeCompare(b.sortKey);
      });
      
      const firstColor = colorsWithCode.find(c => c.hex.toUpperCase() === String(this.data.currentColor).toUpperCase()) || colorsWithCode[0] || null;
      this.setData({
        colors: colorsWithCode.map(c => c.hex),
        colorsWithCode,
        currentColor: firstColor ? firstColor.hex : this.data.currentColor,
        currentCode: firstColor ? firstColor.code : this.data.currentCode
      });

      // 将套餐色号补充到 hexCodeMap 中
      if (!this._hexCodeMap) this._hexCodeMap = {};
      colorsWithCode.forEach(c => {
        if (c.hex && c.code && !this._hexCodeMap[c.hex.toUpperCase()]) {
          this._hexCodeMap[c.hex.toUpperCase()] = c.code;
        }
      });

      this._updateColorRows();
      this.setData({ currentCode: this._getColorCode(this.data.currentColor) });
      this._updateUsedColors();
      if (this._canvasRenderer) this._canvasRenderer.invalidateCodeLayer();
      this._drawFullGrid();
    }).catch((err) => {
      if (!this._paletteLoadCurrent(epoch)) return;
      diagnostics.error('加载套餐色号失败:', err);
      throw err;
    });
  },

  onSelectKit(e) {
    const kitId = e.detail != null ? e.detail : e.currentTarget.dataset.kitId;
    const selectedKit = (this.data.kitList || []).find(item => item.id === kitId);
    const kitName = selectedKit ? selectedKit.name : e.currentTarget.dataset.kitName;
    const previous = { selectedKitId: this.data.selectedKitId, selectedKitName: this.data.selectedKitName };
    
    this.setData({ 
      selectedKitId: kitId,
      selectedKitName: kitName,
      paletteDropdownOpen: false,
      virtualColorsWithCode: [],
      virtualColorsOffsetTop: 0
    });
    
    // 重新加载该套餐的色号
    const pending = this.loadKitColors(kitId);
    const epoch = this._paletteLoadEpoch;
    return pending.catch(() => {
      if (!this._paletteLoadCurrent(epoch)) return;
      this.setData(previous);
      wx.showToast({ title: '色卡加载失败，请重新选择', icon: 'none' });
    });
  },

  onReady() {
    this._pageReady = true;
    this._measureCanvasArea();
  },

  _measureCanvasArea() {
    if (!patternOp.current(this) || this._patternVisible === false || this.data.editBlocked) return;
    wx.createSelectorQuery()
      .select('.canvas-area')
      .boundingClientRect()
      .exec((res) => {
        if (patternOp.current(this) && this._patternVisible !== false && !this.data.editBlocked && res && res[0]
            && Number.isFinite(res[0].width) && res[0].width > 0
            && Number.isFinite(res[0].height) && res[0].height > 0) {
          const rect = res[0];
          this._canvasAreaRect = rect;

          // 同步 canvas-area 尺寸到 data，供画布组件和渲染器使用
          this.setData({
            canvasAreaWidth: rect.width,
            canvasAreaHeight: rect.height,
            canvasAreaLeft: rect.left || 0,
            canvasAreaTop: rect.top || 0,
            minCanvasScale: this._minScale || 0.5,
            maxCanvasScale: this._getMaxScale()
          }, () => this._redrawMeasuredCanvasArea());

          // 如果画布已经初始化，立即居中
          if (this.data.canvasWidth > 0) {
            const centered = this._getCenteredCanvasOffset(
              this.data.canvasWidth,
              this.data.canvasHeight,
              this.data.canvasScale || 1,
              rect
            );
            this.setData({
              canvasOffsetX: centered.x,
              canvasOffsetY: centered.y,
              backgroundOffsetX: centered.x,
              backgroundOffsetY: centered.y
            });
          } else {
            diagnostics.warn('[onReady] 画布尚未初始化，canvasWidth =', this.data.canvasWidth);
          }
        }
      });
  },

  onShow() {
    this._syncNativeExitGuard();
    if (this._drawCanvasReadyWhileHidden) {
      this._drawCanvasReadyWhileHidden = false;
      this.onCanvasReady();
    }
    if (this._pendingDraftLoad && !this._draftLoadBusy && this.data.editBlocked && !this.data.drawLoadError) {
      this._failDrawLoad('草稿读取已暂停，请重试打开。原草稿未更改。');
    }
  },

  onHide() {
    this._rimDialog = null;
    this._clearColorDrag();
    this._drawCanvasRetry = null;
    if (this.data.drawCanvasRetrying) this.setData({ drawCanvasRetrying: false });
    this._flushLocalRecoveryDraft();
  },

  onUnload() {
    this._clearColorDrag();
    this._setNativeExitGuard(false);
    this._flushLocalRecoveryDraft();
    if (this._localSaveTimer) {
      clearTimeout(this._localSaveTimer);
      this._localSaveTimer = null;
    }
    if (this._usedColorsTimer) {
      clearTimeout(this._usedColorsTimer);
      this._usedColorsTimer = null;
    }
    if (this._settingsCloseTimer) {
      clearTimeout(this._settingsCloseTimer);
      this._settingsCloseTimer = null;
    }
    if (this._pinchResizeRafId) {
      this._cancelGestureFrame(this._pinchResizeRafId);
      this._pinchResizeRafId = null;
    }
    if (this._pinchRenderTimer) {
      clearTimeout(this._pinchRenderTimer);
      this._pinchRenderTimer = null;
    }
    if (this._renderScheduler && typeof this._renderScheduler.destroy === 'function') {
      this._renderScheduler.destroy();
    }
  },

  _buildLocalRecoverySnapshot() {
    this._ensurePixelStoreFromGrid();
    if (!this._pixelStore || !this._pixelStore.gridSize) return null;
    const draftWriteToken = this._draftWriteToken || null;
    return {
      ts: Date.now(),
      state: this._createRecoveryStateObject(),
      materials: {
        version: 1,
        brand: this.data.brand,
        selectedKitId: this.data.selectedKitId,
        selectedKitName: this.data.selectedKitName,
        currentColor: this.data.currentColor,
        colorsWithCode: this.data.colorsWithCode,
        originalColorPalette: this._originalColorPalette || [],
        hexCodeMap: { ...(this._hexCodeMap || {}) }
      },
      provenance: {
        sourceRecordType: this.data.sourceRecordType || '',
        editingSourceBoxId: this.data.editingSourceBoxId || '',
        editingDraftId: this.data.editingDraftId || '',
        draftWriteToken,
        editingBoxId: this.data.editingBoxId || '',
        editingHistoryId: this.data.editingHistoryId || '',
        editingTaskId: this.data.editingTaskId || '', editingSourceUrl: this.data.editingSourceUrl || '',
        editingName: this.data.editingName || '',
        boxOwnedSaveId: this._boxOwnedSaveId || '', boxSaveUncertain: this._boxSaveUncertain === true,
        boxSavedPixelBaseline: this._boxOwnedSaveId && typeof this._boxSavedPixelBaseline === 'string'
          ? this._boxSavedPixelBaseline : '',
        boxSaveReceipt: this._boxSaveReceipt || null,
        boxDrawingRevision: this._boxDrawingRevision, protocolBoxReceipt: this._protocolBoxReceipt || null,
        protocolPending: this._protocolPending || {},
        draftSaveUncertain: this._draftSaveUncertain === true,
        boxSaveAttemptId: this._boxSaveAttemptId || '', draftSaveAttemptId: this._draftSaveAttemptId || ''
      }
    };
  },

  _saveLocalRecoveryDraft() {
    if (!patternOp.current(this) || !this._recoveryStorageKey) return;
    if (this.data.editBlocked) return;
    if (this._isRestoringLocalDraft) return;
    if (!this._shouldKeepLocalRecoveryDraft()) {
      this._clearLocalRecoveryDraft();
      return;
    }
    // 手势中不保存（已在 _scheduleLocalRecoveryDraft 中过滤）
    try {
      const payload = this._buildLocalRecoverySnapshot();
      if (!payload) return;
      // One synchronous writer also covers immediate background/unload.
      this._writeLocalRecoveryPayload(payload);
      this._setLocalRecoveryFeedback({ localRecoveryError: '' });
    } catch (e) {
      diagnostics.warn('本地恢复缓存保存失败:', e);
      this._setLocalRecoveryFeedback({ localRecoveryError: e && e.code === 'RECOVERY_CONFLICT' ? '其他画板的备份已保留。请先导出当前作品，再返回恢复并处理原备份。' : '本机备份未保存，请先导出当前作品后再退出。' });
    }
  },

  _scheduleLocalRecoveryDraft() {
    if (this._isRestoringLocalDraft) return;
    // 手势缩放/拖拽期间跳过自动保存，避免阻塞主线程
    if (this._isPinching) return;
    if (this._localSaveTimer) clearTimeout(this._localSaveTimer);
    this._localSaveTimer = setTimeout(() => {
      this._localSaveTimer = null;
      this._saveLocalRecoveryDraft();
    }, 800);
  },

  /**
   * 手势结束后补偿一次自动保存
   */
  _onGestureEndSave() {
    if (this._localSaveTimer) clearTimeout(this._localSaveTimer);
    this._localSaveTimer = setTimeout(() => {
      this._localSaveTimer = null;
      if (!this._isPinching) this._saveLocalRecoveryDraft();
    }, 500);
  },

  _flushLocalRecoveryDraft() {
    this._saveLocalRecoveryDraft();
  },

  _writeLocalRecoveryPayload(payload) {
    const key = this._recoveryStorageKey;
    const entry = recovery.readEntry(key);
    const previous = recovery.signature(entry.value), next = recovery.signature(payload);
    if (previous && previous !== next && (key !== this._lastRecoveryWriteKey || previous !== this._lastRecoveryWriteSignature)) {
      const error = new Error('RECOVERY_CONFLICT'); error.code = 'RECOVERY_CONFLICT'; throw error;
    }
    recovery.writeSlot(key, payload, entry);
    if (recovery.signature(recovery.readSlot(key)) !== next) throw new Error('RECOVERY_WRITE_UNCONFIRMED');
    this._lastRecoveryWriteSignature = next; this._lastRecoveryWriteKey = key;
  },

  _clearLocalRecoveryDraft(expectedSignature, key = this._recoveryStorageKey, expectedIdentity) {
    if (!patternOp.current(this) || !key || this._recoveryStorageKey !== key) return;
    try {
      const payload = recovery.readSlot(key);
      if (!payload) return;
      const actual = payload && payload.state ? JSON.stringify({state:payload.state, materials:payload.materials}) : '';
      const ownedIdentity = expectedIdentity === undefined ? (this._lastRecoveryWriteKey === key ? this._lastRecoveryWriteSignature : recovery.signature(this._buildLocalRecoverySnapshot())) : expectedIdentity;
      if (recovery.signature(payload) !== ownedIdentity) return;
      const expected = expectedSignature === undefined ? this._recoveryContentSignature() : expectedSignature;
      // Another page may have checkpointed a newer work while this page was hidden.
      if (actual && actual !== expected) return;
      recovery.removeSlot(key, ownedIdentity);
    } catch (e) {
      diagnostics.warn('清理本地恢复缓存失败:', e);
    }
  },

  async _loadScopedRecoveryKey() {
    this._recoveryStorageKey = '';
    const owner = this._patternOwner, attempt = this._recoveryKeyAttempt = {};
    const guestKey = this._claimedGuestRecovery;
    const guestSignature = guestKey && this._lastRecoveryWriteKey === guestKey ? this._lastRecoveryWriteSignature : '';
    try {
      const key = await recovery.resolveKey(this._ownedRequest, owner);
      if (!patternOp.current(this) || this._patternOwner !== owner || this._recoveryKeyAttempt !== attempt) return;
      // A guest claim must never overwrite an account's different unfinished work.
      const signature = payload => payload && payload.state ? JSON.stringify({state:payload.state, materials:payload.materials}) : '';
      const pendingKey = owner && key ? key + '_guest_claim' : '';
      let target = key;
      if (this._claimedGuestRecovery && key) {
        const current = this._recoveryContentSignature(), previous = recovery.readSlot(key);
        if (previous && previous.state && signature(previous) !== current) {
          const pending = recovery.readSlot(pendingKey);
          if (pending && pending.state && signature(pending) !== current) {
            this._setLocalRecoveryFeedback({ localRecoveryError: '已有两份未完成画板，本次游客备份已保留。请先保存当前作品再退出。' });
            return;
          }
          target = pendingKey;
        }
      } else if (pendingKey && recovery.readSlot(pendingKey)) target = pendingKey;
      this._recoveryStorageKey = target;
      if (this.data.localRecoveryError === RECOVERY_IDENTITY_WARNING) this._setLocalRecoveryFeedback({ localRecoveryError: '' });
      if (owner && require('../../utils/account-identity').hasIsolatedRecovery(key)) {
        this._setLocalRecoveryFeedback({ localRecoveryNotice: '旧账号或旧版备份仍保留，未自动带入当前账号。' });
      }
      if (this._claimedGuestRecovery && target && this._checkpointDrawRecovery()) {
        this._claimedGuestRecovery = '';
        if (guestSignature) {
          try {
            recovery.removeSlot(guestKey, guestSignature);
          } catch (_) { /* An unreadable guest slot may still contain another drawing. */ }
        }
      }
      if (target && this._recoveryRestoreRequested && !this._hasUnsavedChanges) this._tryRestoreLocalDraft();
    } catch (_) {
      if (patternOp.current(this) && this._recoveryKeyAttempt === attempt) this._setLocalRecoveryFeedback({ localRecoveryError: RECOVERY_IDENTITY_WARNING });
    }
  },

  _tryRestoreLocalDraft() {
    this._recoveryRestoreRequested = true;
    if (!patternOp.current(this) || !this._recoveryStorageKey) return;
    this._recoveryRestoreRequested = false;
    let payload = null;
    try {
      const entry = recovery.readEntry(this._recoveryStorageKey);
      payload = entry.value;
      if (recovery.hasOtherCopy(this._recoveryStorageKey, entry)) {
        this._setLocalRecoveryFeedback({ localRecoveryNotice: '还有一份旧版画板备份。先恢复并保存当前作品，再重新打开画板恢复另一份。' });
      }
    } catch (e) {
      this._setLocalRecoveryFeedback({ localRecoveryError: '本机备份暂时读不到，原备份已保留，请重新打开画板重试。' });
      return;
    }
    if (!payload || !payload.state) return;
    const context = this._captureDrawSaveContext();
    const recoveryKey = this._recoveryStorageKey;
    const recoverySignature = JSON.stringify({state:payload.state, materials:payload.materials});
    const pendingSave = payload.provenance && (payload.provenance.boxSaveUncertain === true || payload.provenance.draftSaveUncertain === true
      || payload.provenance.protocolPending && (payload.provenance.protocolPending.box || payload.provenance.protocolPending.draft));
    if (!this._recoveryStateHasContent(payload.state) && !pendingSave) {
      this._clearLocalRecoveryDraft(recoverySignature, recoveryKey, JSON.stringify({state:payload.state,materials:payload.materials,provenance:payload.provenance || {}}));
      return;
    }

    wx.showModal({
      title: '发现未完成作品',
      content: '检测到本地缓存，是否恢复上次未完成内容？',
      confirmText: '恢复',
      cancelText: '暂不恢复',
      success: (res) => {
        if (!this._isDrawSaveContextCurrent(context) || this._flowBoardSaveBusy || this._drawSaveIntent
            || this._saveNameDialog || this._draftActionSheet || this._boxSaveUncertain
            || this._draftSaveUncertain || this._patternVisible === false) return;
        if (res.confirm) {
          this._drawDocumentGeneration = (this._drawDocumentGeneration || 0) + 1;
          this._isRestoringLocalDraft = true;
          this._lastRecoveryWriteSignature = JSON.stringify({state:payload.state,materials:payload.materials,provenance:payload.provenance || {}}); this._lastRecoveryWriteKey = recoveryKey;
          const materials = payload.materials;
          if (materials && materials.version === 1) {
            this._beginPaletteLoad(); // Discard palette requests started before recovery.
            this._hexCodeMap = { ...(materials.hexCodeMap || {}) };
            this._originalColorPalette = Array.isArray(materials.originalColorPalette) ? materials.originalColorPalette : [];
            const colorsWithCode = Array.isArray(materials.colorsWithCode) ? materials.colorsWithCode : [];
            this.setData({
              brand: materials.brand || this.data.brand,
              selectedKitId: materials.selectedKitId || null,
              selectedKitName: materials.selectedKitName || '',
              colorsWithCode,
              colors: colorsWithCode.map(c => c.hex),
              currentColor: materials.currentColor || this.data.currentColor
            });
            this.setData({ currentCode: this._getColorCode(this.data.currentColor) });
          }
          this._restoreState(payload.state);
          const origin = payload.provenance || {};
          this._boxOwnedSaveId = origin.boxOwnedSaveId || '';
          this._boxSavedPixelBaseline = this._boxOwnedSaveId && typeof origin.boxSavedPixelBaseline === 'string'
            ? origin.boxSavedPixelBaseline : '';
          this._boxSaveReceipt = boxReceipt.restore(origin.boxSaveReceipt, recoveryKey,
            this._boxOwnedSaveId, this._boxSavedPixelBaseline);
          this._boxDrawingRevision = saveProtocol.decimal(origin.boxDrawingRevision, true) ? origin.boxDrawingRevision : null;
          this._draftWriteToken = saveProtocol.writeToken(origin.draftWriteToken);
          this._protocolBoxReceipt = origin.protocolBoxReceipt && origin.protocolBoxReceipt.ownerKey === recoveryKey ? origin.protocolBoxReceipt : null;
          // Unknown future protocol/hash versions remain byte-for-byte recoverable.
          // They are blocked, never rewritten into a new request or silently discarded.
          const rawPending = origin.protocolPending || {};
          this._protocolPending = { box: saveProtocol.restorePending(rawPending.box, recoveryKey) || rawPending.box || null,
            draft: saveProtocol.restorePending(rawPending.draft, recoveryKey) || rawPending.draft || null };
          this.setData({ hasProtocolPending: !!(this._protocolPendingFor('box') || this._protocolPendingFor('draft')) });
          this._boxSaveUncertain = origin.boxSaveUncertain === true || !!this._protocolPending.box;
          this._draftSaveUncertain = origin.draftSaveUncertain === true || !!this._protocolPending.draft;
          this._boxSaveAttemptId = origin.boxSaveAttemptId || '';
          this._draftSaveAttemptId = origin.draftSaveAttemptId || '';
          this.setData({
            sourceRecordType: origin.sourceRecordType || '',
            editingSourceBoxId: origin.editingSourceBoxId || '',
            editingDraftId: origin.editingDraftId || '',
            editingBoxId: origin.editingBoxId || '',
            editingHistoryId: origin.editingHistoryId || '',
            editingTaskId: origin.editingTaskId || '', editingSourceUrl: origin.editingSourceUrl || '',
            editingName: origin.editingName || ''
          });
          if (this._boxSaveUncertain || this._draftSaveUncertain) this._showBoxSaveRecovery('上次保存结果尚未确认。请先查看我的图纸和草稿，暂不重复新增。');
          this._isRestoringLocalDraft = false;
          this._hasUnsavedChanges = true;
          this._syncNativeExitGuard();
          this._updateColorRows();
          if (materials && materials.version === 1 && this.data.brandList.length) {
            this.loadPaletteColors(this.data.brand, this.data.selectedKitId);
          }
        }
        // Cancel leaves the account-scoped backup intact. Signature conflict
        // checks prevent this new blank board from replacing the older work.
      }
    });
  },

  onCanvasReady() {
    if (this.data.editBlocked) return;
    if (this._patternVisible === false) {
      this._drawCanvasReadyWhileHidden = true;
      return;
    }
    const layers = DRAW_CANVAS_LAYERS.map(id => this.selectComponent(id));
    const contexts = layers.map(layer => layer && layer.getContext());
    if (!contexts.every(context => context && context.ready)) return;
    const [pixel, text, grid] = contexts;
    if (this.data.canvasReady && this._pixelCtx === pixel.ctx && this._textCtx === text.ctx && this._gridCtx === grid.ctx) return;

    // Bind the three currently mounted surfaces together before enabling input.
    [this._pixelCanvasComponent, this._textCanvasComponent, this._gridCanvasComponent] = layers;
    this._canvas = this._pixelCanvas = pixel.canvas;
    this._ctx = this._pixelCtx = pixel.ctx;
    this._textCanvas = text.canvas;
    this._textCtx = text.ctx;
    this._gridCanvas = grid.canvas;
    this._gridCtx = grid.ctx;
    this._dpr = pixel.dpr;

    if (this._magnifierModule) {
      this._magnifierModule.init(this._canvas, this._ctx);
    }
    
    this.setData({ canvasReady: true, drawCanvasError: false });
    this._updateCanvasRect();
    this._syncCanvasResolution(true, { mode: 'high' });
    
    this._ensurePixelStoreFromGrid();
    if (this._pixelStore) this._drawFullGrid();
    
    this._updateUsedColors();
  },

  onCanvasError() {
    if (this.data.editBlocked) return;
    if (DRAW_CANVAS_LAYERS.every(id => this.selectComponent(id)?.getContext().ready)) return;
    this.setData({ canvasReady: false, drawCanvasError: true });
  },

  async onRetryDrawCanvas() {
    if (this._patternVisible === false || this.data.editBlocked || !this.data.drawCanvasError || this._drawCanvasRetry) return;
    const attempt = {};
    this._drawCanvasRetry = attempt;
    this.setData({ drawCanvasRetrying: true });
    try {
      await Promise.all(DRAW_CANVAS_LAYERS.map(id => {
        const layer = this.selectComponent(id);
        if (layer && !layer.getContext().ready) return layer.init();
      }));
      if (this._drawCanvasRetry === attempt && patternOp.current(this)) this.onCanvasReady();
    } catch (_) {
      // The error panel stays mounted, so another tap can retry this drawing.
    } finally {
      if (this._drawCanvasRetry === attempt) {
        this._drawCanvasRetry = null;
        if (patternOp.current(this)) this.setData({ drawCanvasRetrying: false });
      }
    }
  },

  _updateCanvasRect() {
    // 使用实际画布包裹层的 rect，统一命中与渲染坐标系
    const query = wx.createSelectorQuery();
    query.select('.canvas-wrapper').boundingClientRect();
    query.exec((res) => {
      if (res && res[0]) {
        this._canvasRect = res[0];
      } else {
        diagnostics.error('无法获取 canvas wrapper rect');
      }
    });
  },

  _loadDrawData(storageKey) {
    if (this._flowBoardSaveBusy || this._drawSaveIntent || this._saveNameDialog || this._draftActionSheet
        || this._boxSaveUncertain || this._draftSaveUncertain) return false;
    this._drawDocumentGeneration = (this._drawDocumentGeneration || 0) + 1;
    try {
      if (!patternOp.consumeHandoff(storageKey)) { this._failDrawLoad('编辑内容属于旧会话或身份未确认，原备份仍保留，请返回重新打开原图纸。'); return false; }
      const drawData = patternOp.readEditHandoff(storageKey);
      if (!drawData) { this._failDrawLoad('编辑内容未能读取，请返回重新打开原图纸。'); return false; }
      const { gridSize, gridData, colorPalette, brand, backgroundState, colorCount, editSourceType, draftId, boxId, sourceBoxId, historyId, taskId, sourceUrl, name } = drawData;
      const editGuard = require('../../utils/pattern-edit-guard');
      if (!editGuard.dimensions(gridData)) {
        storage.remove(storageKey);
        this._failDrawLoad(editGuard.INVALID_GRID_TIP);
        return false;
      }

      const editGridSize = gridData[0].length;
      const editGridRows = gridData.length;
      const editGridData = gridData;
      const resolveColor = savedMaterialLookup(colorPalette);
      const defaultNames = savedMaterialNames(colorPalette);
      const labelOverrides = {};
      const hexCodeMap = {};
      const hexGridData = [];
      for (const row of editGridData) {
        const line = [];
        for (const value of row) {
          const color = resolveColor(value);
          if (value == null || value === -1 || (color && color.isExternal === true)) {
            line.push(null);
            continue;
          }
          if (!isReadableMaterial(color)) {
            this._failDrawLoad('图纸颜色缺失或色号引用不明确，请返回原图纸。原内容未更改。');
            return false;
          }
          const hex = color.hex ? String(color.hex).toUpperCase()
            : '#' + [color.r, color.g, color.b].map(v => Number(v).toString(16).padStart(2, '0')).join('').toUpperCase();
          const code = color.id || color.name || '';
          if (Object.prototype.hasOwnProperty.call(hexCodeMap, hex) && normalizeBeadCode(hexCodeMap[hex]) !== normalizeBeadCode(code)) {
            this._failDrawLoad('颜色相同但材料色号不同，当前编辑器无法保留，请返回原图纸。原内容未更改。');
            return false;
          }
          const offset = hexGridData.length * editGridSize + line.length;
          const name = (color.namesByOffset && color.namesByOffset[offset]) || color.name || code;
          if (typeof name === 'string' && name !== (defaultNames.get(code + '|' + hex) || code)) {
            labelOverrides[offset] = { id: code, hex, name };
          }
          hexCodeMap[hex] = code;
          line.push(hex);
        }
        hexGridData.push(line);
      }
      const layout = this._getSnappedCanvasLayout(editGridSize, editGridRows);
      const canvasSize = layout.canvasSize;
      const cellSize = layout.cellSize;
      this._layoutRenderDpr = layout.renderDpr;
      this._renderResolutionKey = '';
      const usedColors = new Set();
      hexGridData.forEach(row => { row.forEach(color => { if (color) usedColors.add(color); }); });
      const colors = Array.from(usedColors);
      if (!colors.includes('#FFFFFF')) colors.unshift('#FFFFFF');
      // Loaded records never inherit another document's in-session BOX authority.
      this._boxOwnedSaveId = '';
      this._boxSavedPixelBaseline = '';
      this._boxSaveReceipt = null;
      this._boxDrawingRevision = null;
      this._draftWriteToken = draftId ? saveProtocol.writeToken(drawData.draftWriteToken) : null;
      this._protocolBoxReceipt = null;
      if (boxId && editSourceType === 'DRAW' && drawData.isEditRevision === false
          && saveProtocol.wireId(boxId) && saveProtocol.decimal(drawData.drawingRevision, true)
          && typeof drawData.rawMappedPixelData === 'string') {
        this._boxOwnedSaveId = String(boxId);
        this._boxDrawingRevision = drawData.drawingRevision;
        this._boxSavedPixelBaseline = drawData.rawMappedPixelData;
        this._protocolBoxReceipt = { id: String(boxId), revision: drawData.drawingRevision,
          signature: '', ownerKey: this._recoveryStorageKey, name: name || '拼豆图纸' };
      }
      this._gridData = hexGridData;
      this._pixelStore = PixelStore.fromGridData(hexGridData);
      if (Object.keys(labelOverrides).length) this._pixelStore.labelOverrides = labelOverrides;
      this._originalGridData = editGridData;
      // Alternate names now follow the editable beads through mirror, resize and recovery.
      this._originalColorPalette = (colorPalette || []).map(color => {
        if (!color || !color.namesByOffset) return color;
        const { namesByOffset, ...material } = color;
        return material;
      });
      this._cellSize = cellSize;
      
      this._hexCodeMap = hexCodeMap;
      this._editSourceColorCount = colorCount || 0;
      this._editSourceUsedColors = colors;

      // 恢复背景图层状态
      const bgState = backgroundState ? (typeof backgroundState === 'string' ? JSON.parse(backgroundState) : backgroundState) : null;
      
      const initialColor = colors[1] || colors[0] || '#FF6B35';
      this.setData({ 
        isEditRevision: drawData.isEditRevision === true,
        gridSize: editGridSize,
        gridRows: editGridRows,
        canvasWidth: layout.canvasWidth,
        canvasHeight: layout.canvasHeight,
        coordinateCellSize: layout.coordinateCellSize,
        boardInset: layout.boardInset,
        boardCanvasWidth: layout.boardCanvasWidth,
        boardCanvasHeight: layout.boardCanvasHeight,
        gridCellSize: layout.cellSize,
        maxCanvasScale: this._getMaxScale(layout.canvasWidth, layout.cellSize),
        majorGridSizePx: layout.cellSize * 5,
        gridLineWidth: 1,
        majorLineWidth: 2,
        brand: brand || 'MARD', 
        selectedKitId: null,
        selectedKitName: '',
        sourceRecordType: editSourceType || '',
        editingDraftId: draftId || '',
        editingBoxId: boxId || '',
        editingSourceBoxId: sourceBoxId || '',
        editingHistoryId: historyId || '',
        editingTaskId: taskId || '',
        editingSourceUrl: sourceUrl || '',
        editingName: name || '',
        colorPalette, 
        colors, 
        currentColor: initialColor,
        currentCode: this._getColorCode(initialColor),
        ...(bgState ? {
          backgroundImage: bgState.backgroundImage || '',
          backgroundImageWidth: bgState.backgroundImageWidth || 0,
          backgroundImageHeight: bgState.backgroundImageHeight || 0,
          backgroundOffsetX: bgState.backgroundOffsetX || 0,
          backgroundOffsetY: bgState.backgroundOffsetY || 0,
          backgroundScale: bgState.backgroundScale || 1,
          locked: bgState.locked || false,
          showBackground: true
        } : {})
      });
      
      this._rebuildColorStatsFromGrid();
      // 更新颜色行和已使用颜色
      this._updateColorRows();
      this._updateUsedColors();
      this._updateHasPixels();
      this._updateAxisLabels();
      if (bgState && bgState.backgroundImage) {
        this._updateBackgroundImageInfo(bgState.backgroundImage);
      }
      this._hasUnsavedChanges = false;
      // A verified persisted document needs no second local snapshot until it
      // changes. Imports, revision copies and local background layers still do.
      this._recoverySavedClean = !bgState && !!(this._boxOwnedSaveId || this._draftWriteToken);
      this._syncNativeExitGuard();

      if (this.data.brandList.length) this.loadPaletteColors(this.data.brand);
      
      storage.remove(storageKey);
      this.setData({ editBlocked: false, drawLoadError: '', drawLoadCanRetry: false }, () => {
        // A failed draft hides the editor. Its newly mounted Canvas components
        // emit their own ready events; measure the remounted area after layout.
        if (this._pageReady) wx.nextTick(() => this._measureCanvasArea());
      });
      return true;
    } catch (e) {
      diagnostics.error('加载绘图数据失败:', e);
      this._failDrawLoad('图纸内容未能完整打开，请重试或返回。原内容未更改。');
      return false;
    }
  },

  _loadDraftForEdit(draftId) {
    if (this._draftLoadBusy || !patternOp.current(this) || this._patternVisible === false) return;
    if (this._flowBoardSaveBusy || this._drawSaveIntent || this._saveNameDialog || this._draftActionSheet
        || this._boxSaveUncertain || this._draftSaveUncertain) return false;
    this._drawDocumentGeneration = (this._drawDocumentGeneration || 0) + 1;
    const pending = this._pendingDraftLoad = { id: String(draftId), owner: this._patternOwner };
    this._draftLoadBusy = true;
    const current = () => this._pendingDraftLoad === pending && patternOp.current(this) && this._patternVisible !== false;
    this._drawCanvasRetry = null;
    this.setData({ loading: true, loadingText: '加载草稿...', editBlocked: true, drawLoadError: '', drawLoadCanRetry: true,
      canvasReady: false, drawCanvasError: false, drawCanvasRetrying: false });
    return this._ownedRequest.get('/draft/detail/' + encodeURIComponent(pending.id)).then((draft) => {
      if (!current()) return;
      if (!draft || !saveProtocol.wireId(draft.id) || String(draft.id) !== pending.id) {
        this._failDrawLoad('草稿编号不匹配，请返回草稿列表重新打开。');
        return;
      }
      const handoff = this._draftEditHandoff(draft);
      if (!handoff) {
        this._failDrawLoad('草稿内容或来源信息不完整，无法安全打开。原草稿未更改。');
        return;
      }
      const storageKey = patternOp.stageEditHandoff(handoff);
      if (!storageKey) { this._failDrawLoad(patternOp.EDIT_STORAGE_TIP); return; }
      this.setData({ loading: false, source: 'draft' });
      if (this._loadDrawData(storageKey)) this._pendingDraftLoad = null;
    }).catch(() => {
      if (this._pendingDraftLoad === pending) this._failDrawLoad('草稿暂未打开，请检查网络后重试。原草稿未更改。');
    }).finally(() => { if (this._pendingDraftLoad === pending || !this._pendingDraftLoad) this._draftLoadBusy = false; });
  },

  _draftEditHandoff(draft) {
    const editGuard = require('../../utils/pattern-edit-guard');
    const mapped = this._parseMappedPixelData(draft.mappedPixelData);
    if (!editGuard.dimensions(mapped) || !mapped.every(row => row.every(cell =>
      cell && typeof cell === 'object' && (cell.isExternal === true || isReadableMaterial(cell))))) {
      const compact = require('../../utils/flow-library').compactDraftPreview(draft);
      return editGuard.compactDraftRevision(draft, compact);
    }
    const legacy = this._deriveLegacyFromMapped(mapped);
    if (!legacy.colorPalette.length) return null;
    return {
      ...legacy, gridSize: mapped[0].length,
      brand: draft.brand || 'MARD', colorCount: legacy.colorPalette.length,
      editSourceType: draft.privateOriginal === true ? 'DIRECT_IMAGE' : draft.sourceBoxId ? 'AI' : 'DRAFT',
      sourceBoxId: draft.sourceBoxId || null, historyId: draft.sourceHistoryId || null,
      draftId: draft.id, draftWriteToken: saveProtocol.writeToken(draft.draftWriteToken),
      boxId: draft.boxId || null, name: draft.name || ''
    };
  },

  _failDrawLoad(message) {
    if (this._patternDestroyed || this._patternVisible === false) return;
    if (!patternOp.current(this)) {
      if (this._patternOwner && !storage.get(storage.KEYS.SESSION_ID, '')) {
        this._patternSetData({ loading: false, editBlocked: true, drawLoadCanRetry: false,
          drawLoadError: '登录已过期，请返回登录后重新打开草稿。原草稿未更改。' });
      }
      return;
    }
    this.setData({ loading: false, editBlocked: true, drawLoadError: message,
      drawLoadCanRetry: !!(this._pendingDraftLoad && this._pendingDraftLoad.owner === this._patternOwner) });
    this._syncNativeExitGuard();
  },

  onRetryDraftLoad() {
    const pending = this._pendingDraftLoad;
    if (!pending || pending.owner !== this._patternOwner || !patternOp.current(this)
        || this._patternVisible === false || this._draftLoadBusy) return;
    const draftWork = this._loadDraftForEdit(pending.id);
    if (!draftWork) return draftWork;
    const work = [draftWork];
    // An offline open may have failed these independent onLoad dependencies too.
    if (!this._recoveryStorageKey) work.push(this._loadScopedRecoveryKey());
    if (!(this.data.brandList || []).length) work.push(this.loadBrandsAndPalettes());
    return Promise.all(work);
  },

  _parseMappedPixelData(value) {
    if (!value) return [];
    if (Array.isArray(value)) return value;
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  },

  _deriveLegacyFromMapped(mappedPixelData) {
    return indexSavedMaterials(mappedPixelData);
  },

  _getAdaptiveCanvasSize(gridSize = this.data.gridSize) {
    return this._getSnappedCanvasLayout(gridSize).canvasSize;
  },

  _getRawAdaptiveCanvasSize(gridSize = this.data.gridSize) {
    const info = wx.getSystemInfoSync();
    // 完整可见优先：给顶部坐标轴和底部颜色栏留出更保守空间
    const safeByWidth = Math.max(160, info.windowWidth - 96);
    const safeByHeight = Math.max(160, info.windowHeight * 0.34);
    const preferred = Math.min(safeByWidth, safeByHeight);
    const safeGridSize = Math.max(1, parseInt(gridSize, 10) || this.data.gridSize || 1);
    const cellMultiplier = Math.max(1, Math.floor(preferred / safeGridSize));
    return cellMultiplier * safeGridSize;
  },

  _getSnappedCanvasLayout(gridSize = this.data.gridSize, gridRows = gridSize) {
    const safeGridSize = Math.max(1, parseInt(gridSize, 10) || this.data.gridSize || 1);
    const safeGridRows = Math.max(1, parseInt(gridRows, 10) || safeGridSize);
    const longest = Math.max(safeGridSize, safeGridRows);
    const rawCanvasSize = this._getRawAdaptiveCanvasSize(longest);
    const rawCellSize = rawCanvasSize / longest;
    const systemDpr = Math.max(1, this._dpr || this._getSystemPixelRatio());
    const qualityScale = this._getInitialQualityScale(longest);

    // 画板四周坐标轴各占 1 个 cell，物理上一起纳入实时 canvas 预算。
    const maxDprByBoard = MAX_REALTIME_PHYSICAL_SIZE / Math.max(rawCellSize * (longest + 2), 1);
    const renderDpr = Math.max(1, Math.min(systemDpr * qualityScale, maxDprByBoard));
    const maxPhysicalCellSize = Math.max(1, Math.floor(MAX_REALTIME_PHYSICAL_SIZE / (longest + 2)));
    const physicalCellSize = Math.max(1, Math.min(maxPhysicalCellSize, Math.round(rawCellSize * renderDpr)));
    const cellSize = physicalCellSize / renderDpr;
    const canvasSize = cellSize * safeGridSize;
    const boardInset = cellSize;

    return {
      canvasSize,
      canvasWidth: canvasSize,
      canvasHeight: cellSize * safeGridRows,
      cellSize,
      coordinateCellSize: cellSize,
      boardInset,
      boardCanvasWidth: canvasSize + boardInset * 2,
      boardCanvasHeight: cellSize * safeGridRows + boardInset * 2,
      renderDpr,
      physicalCellSize
    };
  },

  _initData() {
    this._recoverySavedClean = false;
    this._hasUnsavedChanges = false;
    this._syncNativeExitGuard();
    this._applyGridSize(this.data.gridSize, false);
  },

  _applyGridSize(newGridSize, keepContent = false) {
    const layout = this._getSnappedCanvasLayout(newGridSize);
    const canvasSize = layout.canvasSize;
    this._layoutRenderDpr = layout.renderDpr;
    this._cellSize = layout.cellSize;
    this._renderResolutionKey = '';

    // 完美版：记录切换前的相对位置
    let relativePosition = null;
    if (keepContent && this._canvasAreaRect && this.data.canvasWidth > 0) {
      const oldCanvasSize = this.data.canvasWidth;
      const oldScale = this.data.canvasScale;
      const oldOffsetX = this.data.canvasOffsetX;
      const oldOffsetY = this.data.canvasOffsetY;
      const workspace = this._getVisualWorkspaceMetrics(this._canvasAreaRect);
      
      // 计算画布中心点在视觉工作区中的相对位置（0-1）
      const canvasCenterX = oldOffsetX + (oldCanvasSize * oldScale) / 2;
      const canvasCenterY = oldOffsetY + (this.data.canvasHeight * oldScale) / 2;
      const relativeX = workspace ? (canvasCenterX - workspace.left) / workspace.width : canvasCenterX / this._canvasAreaRect.width;
      const relativeY = workspace ? (canvasCenterY - workspace.top) / workspace.height : canvasCenterY / this._canvasAreaRect.height;
      
      relativePosition = {
        relativeX,
        relativeY,
        scale: oldScale
      };
      
    }

    this._ensurePixelStoreFromGrid();
    this._pixelStore = keepContent && this._pixelStore
      ? this._pixelStore.resize(newGridSize, true)
      : new PixelStore(newGridSize);
    this._gridData = null;
    
    // 问题4修复：尺寸变更时保存状态到撤销栈，但不清空撤销栈
    if (!this._history) this._history = new HistoryManager();
    if (keepContent) {
      // 清空重做栈（因为这是新的操作分支）
      this._history.clearRedo();
    } else {
      // 全新画布，清空所有历史
      this._history.clear();
    }

    // 完美版：根据是否保持内容，决定缩放和位置
    const newScale = relativePosition ? relativePosition.scale : 1;
    const newBackgroundScale = relativePosition ? relativePosition.scale : 1;

    // 标准做法：setData 完成后计算位置
    this.setData({
      gridSize: newGridSize,
      gridRows: newGridSize,
      canvasWidth: canvasSize,
      canvasHeight: canvasSize,
      coordinateCellSize: layout.coordinateCellSize,
      boardInset: layout.boardInset,
      boardCanvasWidth: layout.boardCanvasWidth,
      boardCanvasHeight: layout.boardCanvasHeight,
      gridCellSize: layout.cellSize,
      maxCanvasScale: this._getMaxScale(layout.canvasWidth, layout.cellSize),
      majorGridSizePx: layout.cellSize * 5,
      gridLineWidth: 1,
      majorLineWidth: 2,
      ...(this._history ? this._history.getState() : { canUndo: false, canRedo: false }),
      canvasScale: newScale,
      backgroundScale: newBackgroundScale
    }, () => {
      this._rebuildColorStatsFromGrid();
      const applyOffset = (areaRect) => {
        if (areaRect) {
          let newOffsetX, newOffsetY;

          if (relativePosition) {
            // 完美版：按相对位置重新定位
            const workspace = this._getVisualWorkspaceMetrics(areaRect);
            const newCanvasCenterX = workspace
              ? workspace.left + relativePosition.relativeX * workspace.width
              : relativePosition.relativeX * areaRect.width;
            const newCanvasCenterY = workspace
              ? workspace.top + relativePosition.relativeY * workspace.height
              : relativePosition.relativeY * areaRect.height;
            newOffsetX = newCanvasCenterX - (canvasSize * newScale) / 2;
            newOffsetY = newCanvasCenterY - (canvasSize * newScale) / 2;
          } else {
            const centered = this._getCenteredCanvasOffset(canvasSize, canvasSize, newScale, areaRect);
            newOffsetX = centered.x;
            newOffsetY = centered.y;
          }

          this.setData({
            canvasOffsetX: newOffsetX,
            canvasOffsetY: newOffsetY,
            backgroundOffsetX: newOffsetX,
            backgroundOffsetY: newOffsetY
          });
        } else {
          setTimeout(() => {
            this._resolveCanvasAreaRect((retryRect) => {
              if (retryRect) applyOffset(retryRect);
            });
          }, 80);
        }
      };

      this._resolveCanvasAreaRect(applyOffset);
    });

    this._updateAxisLabels();
    this._updateUsedColors();
    this._updateHasPixels();
    
    // 延迟更新 rect 和绘制，确保 DOM 已渲染
    setTimeout(() => {
      this._updateCanvasRect();
      this._updateCanvasAreaRect();
      this._drawFullGrid();
      if (keepContent) this._commitState('resize');
    }, 150);
  },

  _drawFullGrid(options = {}) {
    if (!this._ctx || !this.data.canvasReady) {
      return;
    }

    if (!this._isPinching && !options.skipResolutionSync) {
      this._syncCanvasResolution(false, { mode: 'high' });
    }

    if (this._canvasRenderer) {
      if (this._textCtx && this._gridCtx) {
        this._canvasRenderer.renderLayered({
          pixelCtx: this._pixelCtx || this._ctx,
          textCtx: this._textCtx,
          gridCtx: this._gridCtx
        }, this._gridData);
      } else {
        this._canvasRenderer.renderFull(this._ctx);
      }
      return;
    }

    const hasBackground = !!this.data.backgroundImage;
    const colorCodeMap = this._getGridColorCodeMap();
    const effectiveShowGrid = true;

    drawBoard(this._ctx, {
      width: this.data.canvasWidth,
      height: this.data.canvasHeight,
      gridSize: this.data.gridSize,
      gridRows: this.data.gridRows || this.data.gridSize,
      gridData: this._gridData,
      showGrid: effectiveShowGrid,
      dpr: this._renderDpr || this._dpr,
      hasBackground,
      viewScale: this.data.canvasScale,
      colorCodeMap,
      getCellColor: (row, col) => this._getPixelColor(row, col),
      boardInset: this.data.boardInset || 0
    });
  },

  _renderChangedPixels(changedCells) {
    if (!this._ctx || !this.data.canvasReady || !changedCells || changedCells.size === 0) return;

    if (this._canvasRenderer) {
      this._canvasRenderer.markDirtyBatch(changedCells);
      if (this._textCtx && this._gridCtx) {
        this._canvasRenderer.renderLayered({
          pixelCtx: this._pixelCtx || this._ctx,
          textCtx: this._textCtx,
          gridCtx: this._gridCtx
        }, this._gridData);
      } else {
        this._canvasRenderer.renderDirty(this._ctx);
      }
      return;
    }

    const colorCodeMap = this._getGridColorCodeMap();
    const effectiveShowGrid = true;

    changedCells.forEach((key) => {
      const [rowStr, colStr] = key.split(',');
      const row = parseInt(rowStr, 10);
      const col = parseInt(colStr, 10);

      drawPixel(this._ctx, {
        width: this.data.canvasWidth,
        gridSize: this.data.gridSize,
        row,
        col,
        color: this._getPixelColor(row, col),
        showGrid: effectiveShowGrid,
        dpr: this._renderDpr || this._dpr,
        hasBackground: !!this.data.backgroundImage,
        viewScale: this.data.canvasScale,
        colorCodeMap,
        getCellColor: (r, c) => this._getPixelColor(r, c),
        boardInset: this.data.boardInset || 0
      });
    });
  },

  _beginStrokeUndo() {
    // 开始一笔画，创建增量撤销记录
    if (!this._history) this._history = new HistoryManager();
    this._strokeUndoCells = this._history.beginStroke();
  },

  _endStrokeUndo() {
    if (!this._strokeUndoCells || this._strokeUndoCells.size === 0) {
      this._strokeUndoCells = null;
      return;
    }
    if (!this._history) this._history = new HistoryManager();
    this._history.endStroke(this._strokeUndoCells);
    this._strokeUndoCells = null;
    this._hasUnsavedChanges = true;
    this._syncNativeExitGuard();
    this.setData(this._history.getState());
    this._scheduleLocalRecoveryDraft();
  },

  _saveState() {
    this._ensurePixelStoreFromGrid();
    if (!this._pixelStore || !this._pixelStore.gridSize) return;
    if (!this._history) this._history = new HistoryManager();

    this._pendingFullState = this._createFullStateSnapshot();
  },

  _createFullStateSnapshot() {
    this._ensurePixelStoreFromGrid();

    const pixelSnapshot = this._pixelStore ? this._pixelStore.createSnapshot() : null;
    const gridCopy = null;

    const meta = {
      gridSize: this.data.gridSize,
      gridRows: this.data.gridRows || this.data.gridSize,
      canvasOffsetX: this.data.canvasOffsetX,
      canvasOffsetY: this.data.canvasOffsetY,
      canvasScale: this.data.canvasScale,
      backgroundOffsetX: this.data.backgroundOffsetX,
      backgroundOffsetY: this.data.backgroundOffsetY,
      backgroundScale: this.data.backgroundScale,
      backgroundMirror: !!this.data.backgroundMirror,
      locked: !!this.data.locked,
      showBackground: !!this.data.showBackground,
      backgroundImage: this.data.backgroundImage || '',
      backgroundImageWidth: this.data.backgroundImageWidth || 0,
      backgroundImageHeight: this.data.backgroundImageHeight || 0
    };

    return { fullGridData: gridCopy, pixelSnapshot, meta };
  },

  _createViewportMetaSnapshot() {
    return {
      gridSize: this.data.gridSize,
      gridRows: this.data.gridRows || this.data.gridSize,
      canvasOffsetX: this.data.canvasOffsetX,
      canvasOffsetY: this.data.canvasOffsetY,
      canvasScale: this.data.canvasScale,
      backgroundOffsetX: this.data.backgroundOffsetX,
      backgroundOffsetY: this.data.backgroundOffsetY,
      backgroundScale: this.data.backgroundScale,
      backgroundMirror: !!this.data.backgroundMirror,
      locked: !!this.data.locked,
      showBackground: !!this.data.showBackground,
      backgroundImage: this.data.backgroundImage || '',
      backgroundImageWidth: this.data.backgroundImageWidth || 0,
      backgroundImageHeight: this.data.backgroundImageHeight || 0
    };
  },

  _hasViewportMetaChanged(before, after) {
    if (!before || !after) return false;
    const keys = [
      'canvasOffsetX', 'canvasOffsetY', 'canvasScale',
      'backgroundOffsetX', 'backgroundOffsetY', 'backgroundScale'
    ];

    return keys.some((key) => Math.abs((Number(before[key]) || 0) - (Number(after[key]) || 0)) > 0.5);
  },

  _pushViewportHistory(previousMeta, type = 'viewport') {
    if (!previousMeta) return;
    const nextMeta = this._createViewportMetaSnapshot();
    if (!this._hasViewportMetaChanged(previousMeta, nextMeta)) return;
    if (!this._history) this._history = new HistoryManager();

    this._history.push({
      type,
      meta: nextMeta,
      _previousMeta: previousMeta
    });
    this.setData(this._history.getState());
    this._scheduleLocalRecoveryDraft();
  },

  _commitState(type = 'full') {
    if (!this._pendingFullState) return;
    if (!this._history) this._history = new HistoryManager();

    const previousState = this._pendingFullState;
    const currentState = this._createFullStateSnapshot();
    this._pendingFullState = null;

    this._history.pushFullState(
      type,
      currentState,
      previousState
    );
    this._hasUnsavedChanges = true;
    this._syncNativeExitGuard();
    this.setData(this._history.getState());
    this._scheduleLocalRecoveryDraft();
  },

  _discardPendingState() {
    this._pendingFullState = null;
  },

  onGestureEnd(state) {
    if (!state) return;

    const nextOffsetX = state.canvasOffsetX == null ? this.data.canvasOffsetX : state.canvasOffsetX;
    const nextOffsetY = state.canvasOffsetY == null ? this.data.canvasOffsetY : state.canvasOffsetY;
    const nextScale = state.canvasScale == null ? this.data.canvasScale : state.canvasScale;

    const changed =
      nextOffsetX !== this.data.canvasOffsetX ||
      nextOffsetY !== this.data.canvasOffsetY ||
      nextScale !== this.data.canvasScale ||
      this.data.isPinching;

    if (!changed) {
      if (this._canvasRenderer) this._canvasRenderer.setLowQualityMode(false);
      return;
    }

    this.setData({
      canvasOffsetX: nextOffsetX,
      canvasOffsetY: nextOffsetY,
      canvasScale: nextScale,
      overlayScale: nextScale,
      isPinching: false
    }, () => {
      if (this._canvasRenderer) this._canvasRenderer.setLowQualityMode(false);
      this._drawFullGrid();
      this._updateAxisLabels();
      this._scheduleLocalRecoveryDraft();
    });
  },

  _getCanvasAreaMetrics() {
    if (this._canvasAreaRect && this._canvasAreaRect.width && this._canvasAreaRect.height) {
      return this._canvasAreaRect;
    }
    const width = Number(this.data.canvasAreaWidth) || 0;
    const height = Number(this.data.canvasAreaHeight) || 0;
    if (!width || !height) return null;
    return { left: 0, top: 0, width, height };
  },

  _getVisualWorkspaceMetrics(area = null) {
    const base = area || this._getCanvasAreaMetrics();
    if (!base) return null;

    // The measured host already excludes the left tool rail and bottom palette.
    const leftInset = 0;
    const bottomInset = 0;
    const width = Math.max(1, base.width - leftInset);
    const height = Math.max(1, base.height - bottomInset);

    return {
      left: leftInset,
      top: 0,
      width,
      height,
      centerX: leftInset + width / 2,
      centerY: height / 2
    };
  },

  _getCenteredCanvasOffset(canvasWidth, canvasHeight, scale, area = null) {
    const workspace = this._getVisualWorkspaceMetrics(area);
    if (!workspace) {
      const base = area || this._getCanvasAreaMetrics();
      if (!base) return { x: 0, y: 0 };
      return {
        x: (base.width - canvasWidth * scale) / 2,
        y: (base.height - canvasHeight * scale) / 2
      };
    }

    return {
      x: workspace.centerX - (canvasWidth * scale) / 2,
      y: workspace.centerY - (canvasHeight * scale) / 2
    };
  },

  _setWorkspaceScale(nextScale, options = {}) {
    const area = this._getCanvasAreaMetrics();
    if (!area) return;

    const minScale = this._minScale || 0.5;
    const maxScale = this._getMaxScale();
    const targetScale = this._maybeSnapScaleToPixelGrid(
      Math.max(minScale, Math.min(maxScale, Number(nextScale) || 1)),
      { threshold: 0.08 }
    );
    const currentCanvasScale = Math.max(Number(this.data.canvasScale) || 1, 0.0001);
    const scaleRatio = targetScale / currentCanvasScale;
    const anchorX = options.anchorX == null ? (area.width / 2) : options.anchorX;
    const anchorY = options.anchorY == null ? (area.height / 2) : options.anchorY;

    let nextCanvasOffsetX;
    let nextCanvasOffsetY;
    if (options.centerCanvas) {
      const centered = this._getCenteredCanvasOffset(this.data.canvasWidth, this.data.canvasHeight, targetScale, area);
      nextCanvasOffsetX = centered.x;
      nextCanvasOffsetY = centered.y;
    } else {
      nextCanvasOffsetX = anchorX - (anchorX - this.data.canvasOffsetX) * scaleRatio;
      nextCanvasOffsetY = anchorY - (anchorY - this.data.canvasOffsetY) * scaleRatio;
    }

    const updates = {
      canvasScale: targetScale,
      currentZoomLabel: this._getZoomLabel(targetScale),
      canvasOffsetX: nextCanvasOffsetX,
      canvasOffsetY: nextCanvasOffsetY,
      overlayScale: targetScale,
      isPinching: false
    };

    if (this.data.backgroundImage) {
      const currentBackgroundScale = Math.max(Number(this.data.backgroundScale) || 1, 0.0001);
      let nextBackgroundScale = currentBackgroundScale * scaleRatio;
      nextBackgroundScale = Math.max(minScale, Math.min(maxScale, nextBackgroundScale));
      updates.backgroundScale = nextBackgroundScale;
      updates.backgroundOffsetX = anchorX - (anchorX - this.data.backgroundOffsetX) * scaleRatio;
      updates.backgroundOffsetY = anchorY - (anchorY - this.data.backgroundOffsetY) * scaleRatio;
    }

    this.setData(updates, () => {
      this._redrawCanvasAtCurrentScale();
      this._updateAxisLabels();
      if (options.historyBefore) {
        this._pushViewportHistory(options.historyBefore, options.historyType || 'viewport');
      }
      this._scheduleLocalRecoveryDraft();
    });
  },

  _fitCanvasViewport(options = {}) {
    const area = this._getCanvasAreaMetrics();
    if (!area) return;
    const workspace = this._getVisualWorkspaceMetrics(area) || area;

    const horizontalPadding = 32;
    const verticalPadding = 32;
    const fitScale = Math.min(
      (workspace.width - horizontalPadding * 2) / this.data.canvasWidth,
      (workspace.height - verticalPadding * 2) / this.data.canvasHeight
    );

    this._setWorkspaceScale(fitScale, {
      centerCanvas: true,
      historyBefore: options.historyBefore,
      historyType: options.historyType
    });
  },

  _getNextZoomStep(direction) {
    const current = Math.max(Number(this.data.canvasScale) || 1, this._minScale || 0.5);
    const maxScale = this._getMaxScale();
    const steps = PIXEL_EDITOR_ZOOM_STEPS.filter((step) => step >= (this._minScale || 0.5) && step <= maxScale);

    if (steps[steps.length - 1] !== maxScale) steps.push(maxScale);

    if (direction > 0) {
      for (let i = 0; i < steps.length; i++) {
        if (steps[i] > current + 0.001) return steps[i];
      }
      return steps[steps.length - 1];
    }

    for (let i = steps.length - 1; i >= 0; i--) {
      if (steps[i] < current - 0.001) return steps[i];
    }
    return steps[0];
  },

  _shouldRenderGridAtScale(scale) {
    return !!this.data.showGrid;
  },

  _getZoomLabel(scale) {
    const percent = Math.max(1, Math.round((Number(scale) || 1) * 100));
    return `${percent}%`;
  },

  _maybeSnapScaleToPixelGrid(scale, options = {}) {
    const cellSize = Number(this.data.gridCellSize) || 0;
    if (!cellSize) return scale;

    const minScale = this._minScale || 0.5;
    const maxScale = this._getMaxScale();
    const rawScale = Math.max(minScale, Math.min(maxScale, Number(scale) || 1));
    const visualCellSize = cellSize * rawScale;
    if (visualCellSize < 6) return rawScale;

    const nearestVisualCell = Math.max(1, Math.round(visualCellSize));
    const snappedScale = nearestVisualCell / cellSize;
    const threshold = options.threshold == null ? 0.12 : options.threshold;

    if (options.force || Math.abs(visualCellSize - nearestVisualCell) <= threshold) {
      return Math.max(minScale, Math.min(maxScale, snappedScale));
    }

    return rawScale;
  },

  onZoomIn() {
    this._setWorkspaceScale(this._getNextZoomStep(1), {
      historyBefore: this._createViewportMetaSnapshot(),
      historyType: 'viewport'
    });
  },

  onZoomOut() {
    this._setWorkspaceScale(this._getNextZoomStep(-1), {
      historyBefore: this._createViewportMetaSnapshot(),
      historyType: 'viewport'
    });
  },

  onZoomReset() {
    this._setWorkspaceScale(1, {
      centerCanvas: true,
      historyBefore: this._createViewportMetaSnapshot(),
      historyType: 'viewport'
    });
  },

  onZoomFit() {
    this._fitCanvasViewport({
      historyBefore: this._createViewportMetaSnapshot(),
      historyType: 'viewport'
    });
  },

  handleTouchStart(e) {
    if (e && e.detail && Array.isArray(e.detail.touches)) {
      this._lastCanvasTouchEventAt = Date.now();
    } else if (this._shouldIgnoreContainerTouchEvent(e)) {
      return;
    }
    // 完美版：标记手势开始
    if (this._renderScheduler) {
      this._renderScheduler.startGesture();
    }
    
    // 每次触摸开始时更新容器与实际画布位置
    this._updateCanvasAreaRect();
    this._updateCanvasRect();
    
    const touches = this._getEventTouches(e);
    const now = this._getEventTimestamp(e);
    
    // 双指缩放检测
    if (touches.length === 2) {
      this._maybeStartPinchFromTouches(touches, now);
      return;
    }
    
    const touch = touches[0];
    this._lastTouchTime = now;
    
    // 拖拽工具 - 单指拖动
    if (this.data.tool === 'drag') {
      this._isDragging = true;
      this._viewportHistoryBefore = this._createViewportMetaSnapshot();
      this._dragStartX = touch.clientX;
      this._dragStartY = touch.clientY;
      this._velocityX = 0;
      this._velocityY = 0;
      
      // 停止惯性动画
      if (this._animationFrame) {
        this._cancelGestureFrame(this._animationFrame);
        this._animationFrame = null;
      }
      return;
    }
    
    // 绘制工具
    const pos = this._getPixelPosition(touch.clientX, touch.clientY);
    if (!pos) return;
    
    // 吸色工具 - 显示放大镜（允许移动）
    if (this.data.tool === 'picker') {
      this._isDrawing = true;
      this._lastPickerPos = pos || null;
      this._cachedCompositeCanvas = null;
      this._compositeRect = null;
      this._createCompositeCanvas(touch.clientX, touch.clientY, (compositeCanvas) => {
        // Native capture can complete after release or after another picker starts.
        if (!this._isDrawing || this.data.tool !== 'picker' || this._lastPickerPos !== pos) return;
        this._cachedCompositeCanvas = compositeCanvas;
        this._showMagnifier(touch.clientX, touch.clientY, pos);
      });
      wx.vibrateShort({ type: 'light' });
      return;
    }
    
    // 完美版：延迟绘制，防止双指误触
    this._pendingDrawPos = pos;
    this._pendingDrawTime = now;
    
    // 短延迟防止双指误触；移动到新格时会立即起笔
    setTimeout(() => {
      if (this._isPinching) {
        this._pendingDrawPos = null;
        return;
      }
      
      if (this._pendingDrawPos && this._pendingDrawPos === pos) {
        this._startPendingDrawStroke();
      }
    }, 60);
  },

  handleTouchMove(e) {
    if (e && e.detail && Array.isArray(e.detail.touches)) {
      this._lastCanvasTouchEventAt = Date.now();
    } else if (this._shouldIgnoreContainerTouchEvent(e)) {
      return;
    }

    const touches = this._getEventTouches(e);
    const now = this._getEventTimestamp(e);

    if (touches.length === 2 && !this._isPinching) {
      this._maybeStartPinchFromTouches(touches, now);
    }

    // 双指缩放/拖拽（同时支持缩放与平移）—— RAF 节流
    if (touches.length === 2 && this._isPinching) {
      const rawScaleChange = this._getDistance(touches[0], touches[1]) / this._touchStartDistance;
      const rawCenterX = (touches[0].clientX + touches[1].clientX) / 2;
      const rawCenterY = (touches[0].clientY + touches[1].clientY) / 2;
      const startCenterX = this._pinchStartCenterX || rawCenterX;
      const startCenterY = this._pinchStartCenterY || rawCenterY;
      const panDistance = Math.hypot(rawCenterX - startCenterX, rawCenterY - startCenterY);
      const scaleDistance = Math.abs(rawScaleChange - 1);

      if (!this._pinchConfirmed) {
        if (scaleDistance < PINCH_SCALE_DEADZONE && panDistance < PINCH_PAN_DEADZONE_PX) {
          return;
        }
        this._pinchConfirmed = true;
      }

      const prevScaleChange = this._smoothedPinchScaleChange || 1;
      const prevCenterX = this._smoothedPinchCenterX == null ? rawCenterX : this._smoothedPinchCenterX;
      const prevCenterY = this._smoothedPinchCenterY == null ? rawCenterY : this._smoothedPinchCenterY;
      const smooth = PINCH_SMOOTHING;
      this._smoothedPinchScaleChange = prevScaleChange + (rawScaleChange - prevScaleChange) * smooth;
      this._smoothedPinchCenterX = prevCenterX + (rawCenterX - prevCenterX) * smooth;
      this._smoothedPinchCenterY = prevCenterY + (rawCenterY - prevCenterY) * smooth;

      // 缓存最新 pinch 参数，下一帧统一执行 setData
      this._pendingPinch = {
        touches,
        scaleChange: this._smoothedPinchScaleChange,
        centerClientX: this._smoothedPinchCenterX,
        centerClientY: this._smoothedPinchCenterY
      };
      if (!this._pinchRafId) {
        this._pinchRafId = this._scheduleGestureFrame(() => {
          this._pinchRafId = null;
          const p = this._pendingPinch;
          if (!p) return;
          this._pendingPinch = null;
          this._applyPinchTransform(p.touches, p.scaleChange, p.centerClientX, p.centerClientY);
        });
      }
      return;
    }
    
    const touch = touches[0];
    const deltaTime = now - this._lastTouchTime;
    
    // 拖拽工具 —— 用 RAF 节流，避免每次 touchmove 都 setData
    if (this.data.tool === 'drag' && this._isDragging) {
      this._dragCurrentX = touch.clientX;
      this._dragCurrentY = touch.clientY;
      this._dragDeltaTime = deltaTime;

      if (!this._dragRafId) {
        this._dragRafId = this._scheduleGestureFrame(() => {
          this._dragRafId = null;
          const curX = this._dragCurrentX;
          const curY = this._dragCurrentY;
          if (curX == null || curY == null) return;
          const deltaX = curX - this._dragStartX;
          const deltaY = curY - this._dragStartY;
          const dt = this._dragDeltaTime || 16;

          if (dt > 0) {
            this._velocityX = deltaX / dt * 16;
            this._velocityY = deltaY / dt * 16;
          }

          this._applyDragDelta(deltaX, deltaY);

          this._dragStartX = curX;
          this._dragStartY = curY;
          this._lastTouchTime = now;
        });
      }
      return;
    }
    
    // 吸色工具 - 更新放大镜（不限制在画布内）
    if (this._isDrawing && this.data.tool === 'picker') {
      const pos = this._getPixelPosition(touch.clientX, touch.clientY);
      this._lastPickerPos = pos || null;
      this._showMagnifier(touch.clientX, touch.clientY, pos);
      return;
    }
    
    const pos = this._getPixelPosition(touch.clientX, touch.clientY);
    if (!pos) return;

    if (!this._isDrawing) {
      if (this._pendingDrawPos) {
        this._startPendingDrawStroke(pos);
      }
      return;
    }
    
    if (this._lastPos) {
      this._paintLine(this._lastPos.row, this._lastPos.col, pos.row, pos.col);
    } else {
      this._paintPixel(pos.row, pos.col);
    }
    this._lastPos = pos;
  },

  /**
   * 将双指变换计算抽成独立方法（由 RAF 节流触发）
   */
  _applyPinchTransform(touches, scaleChange, centerClientX, centerClientY) {
    const areaLeft = this._canvasAreaRect ? this._canvasAreaRect.left : 0;
    const areaTop = this._canvasAreaRect ? this._canvasAreaRect.top : 0;
    const centerX = centerClientX - areaLeft;
    const centerY = centerClientY - areaTop;

    const startCenterX = (this._pinchStartCenterX || centerClientX) - areaLeft;
    const startCenterY = (this._pinchStartCenterY || centerClientY) - areaTop;
    const panX = centerX - startCenterX;
    const panY = centerY - startCenterY;
    const anchorX = startCenterX;
    const anchorY = startCenterY;

    const minScale = this._minScale || 0.5;
    const maxScale = this._getMaxScale();

    // 锁定模式：背景与画布同步
    if (this.data.locked && this.data.backgroundImage) {
      const baseScale = this._touchStartScale || this.data.canvasScale;
      const baseBackgroundScale = this._touchStartBackgroundScale || this.data.backgroundScale;
      const lockRatio = this._lockScaleRatio || (baseScale > 0 ? (baseBackgroundScale / baseScale) : 1);

      let rawScale = baseScale * scaleChange;
      let nextScale = Math.max(minScale, Math.min(maxScale, rawScale));
      let nextBackgroundScale = nextScale * lockRatio;
      if (nextBackgroundScale > maxScale) {
        nextBackgroundScale = maxScale;
        nextScale = nextBackgroundScale / lockRatio;
      } else if (nextBackgroundScale < minScale) {
        nextBackgroundScale = minScale;
        nextScale = nextBackgroundScale / lockRatio;
      }
      const scaleChanged = Math.abs(nextScale - baseScale) > 0.0001;

      const canvasScaleRatio = nextScale / baseScale;
      const bgScaleRatio = nextBackgroundScale / baseBackgroundScale;
      
      const baseCanvasOffsetX = this._touchStartCanvasOffsetX != null ? this._touchStartCanvasOffsetX : this.data.canvasOffsetX;
      const baseCanvasOffsetY = this._touchStartCanvasOffsetY != null ? this._touchStartCanvasOffsetY : this.data.canvasOffsetY;
      const zoomCanvasOffsetX = anchorX - (anchorX - baseCanvasOffsetX) * canvasScaleRatio;
      const zoomCanvasOffsetY = anchorY - (anchorY - baseCanvasOffsetY) * canvasScaleRatio;
      
      const baseBackgroundOffsetX = this._touchStartBackgroundOffsetX != null ? this._touchStartBackgroundOffsetX : this.data.backgroundOffsetX;
      const baseBackgroundOffsetY = this._touchStartBackgroundOffsetY != null ? this._touchStartBackgroundOffsetY : this.data.backgroundOffsetY;
      const zoomBackgroundOffsetX = anchorX - (anchorX - baseBackgroundOffsetX) * bgScaleRatio;
      const zoomBackgroundOffsetY = anchorY - (anchorY - baseBackgroundOffsetY) * bgScaleRatio;

      this.setData({
        canvasScale: nextScale,
        canvasOffsetX: scaleChanged ? zoomCanvasOffsetX + panX : baseCanvasOffsetX,
        canvasOffsetY: scaleChanged ? zoomCanvasOffsetY + panY : baseCanvasOffsetY,
        backgroundScale: nextBackgroundScale,
        backgroundOffsetX: scaleChanged ? zoomBackgroundOffsetX + panX : baseBackgroundOffsetX,
        backgroundOffsetY: scaleChanged ? zoomBackgroundOffsetY + panY : baseBackgroundOffsetY,
        isPinching: true
      });
      return;
    }

    const target = this._getActiveTransformTarget();

    if (target === 'background') {
      const baseScale = this._touchStartBackgroundScale || this.data.backgroundScale;
      let nextScale = baseScale * scaleChange;
      nextScale = Math.max(minScale, Math.min(maxScale, nextScale));
      const scaleChanged = Math.abs(nextScale - baseScale) > 0.0001;

      const scaleRatio = nextScale / baseScale;
      const baseOffsetX = this._touchStartBackgroundOffsetX != null ? this._touchStartBackgroundOffsetX : this.data.backgroundOffsetX;
      const baseOffsetY = this._touchStartBackgroundOffsetY != null ? this._touchStartBackgroundOffsetY : this.data.backgroundOffsetY;

      const zoomOffsetX = anchorX - (anchorX - baseOffsetX) * scaleRatio;
      const zoomOffsetY = anchorY - (anchorY - baseOffsetY) * scaleRatio;

      this.setData({
        backgroundScale: nextScale,
        backgroundOffsetX: scaleChanged ? zoomOffsetX + panX : baseOffsetX,
        backgroundOffsetY: scaleChanged ? zoomOffsetY + panY : baseOffsetY,
        isPinching: true
      });
    } else {
      const baseScale = this._touchStartScale || this.data.canvasScale;
      let nextScale = baseScale * scaleChange;
      nextScale = Math.max(minScale, Math.min(maxScale, nextScale));
      const scaleChanged = Math.abs(nextScale - baseScale) > 0.0001;

      const scaleRatio = nextScale / baseScale;
      const baseOffsetX = this._touchStartCanvasOffsetX != null ? this._touchStartCanvasOffsetX : this.data.canvasOffsetX;
      const baseOffsetY = this._touchStartCanvasOffsetY != null ? this._touchStartCanvasOffsetY : this.data.canvasOffsetY;

      const zoomOffsetX = anchorX - (anchorX - baseOffsetX) * scaleRatio;
      const zoomOffsetY = anchorY - (anchorY - baseOffsetY) * scaleRatio;

      this._setCanvasTransform({
        canvasScale: nextScale,
        canvasOffsetX: scaleChanged ? zoomOffsetX + panX : baseOffsetX,
        canvasOffsetY: scaleChanged ? zoomOffsetY + panY : baseOffsetY
      });
    }
  },

  handleTouchEnd(e) {
    if (e && e.detail && Array.isArray(e.detail.touches)) {
      this._lastCanvasTouchEventAt = Date.now();
    } else if (this._shouldIgnoreContainerTouchEvent(e)) {
      return;
    }

    const touches = this._getEventTouches(e);
    this._endRenderGesture();

    // 如果是双指缩放结束
    if (this._isPinching) {
      this._isPinching = false;
      if (this._canvasRenderer) this._canvasRenderer.setLowQualityMode(false);
      this._updateCanvasAreaRect();

      this.setData({
        isPinching: false,
        overlayScale: this.data.canvasScale,
        currentZoomLabel: this._getZoomLabel(this.data.canvasScale)
      });
      this._pushViewportHistory(this._viewportHistoryBefore, 'viewport');
      this._viewportHistoryBefore = null;
      
      // 问题3修复：双指操作结束后的工具切换逻辑优化
      // 如果还有手指在屏幕上，继续保持拖拽模式
      if (touches.length > 0) {
        // 不恢复工具，保持 drag
        
        // 如果是单指，切换到拖拽状态
        if (touches.length === 1) {
          const touch = touches[0];
          this._isDragging = true;
          this._viewportHistoryBefore = this._viewportHistoryBefore || this._createViewportMetaSnapshot();
          this._dragStartX = touch.clientX;
          this._dragStartY = touch.clientY;
        }
        return;
      }
      
      // 所有手指都离开了，恢复工具
      if (this._toolBeforePinch) {
        const restoreTool = this._toolBeforePinch;
        this._toolBeforePinch = null;
        this.setData({ tool: restoreTool });
      }
      return;
    }
    
    // 拖拽工具 - 不启动惯性动画
    if (this._isDragging && this.data.tool === 'drag') {
      this._flushPendingDragFrame();
      this._isDragging = false;
      this._updateCanvasAreaRect();
      this._pushViewportHistory(this._viewportHistoryBefore, 'viewport');
      this._viewportHistoryBefore = null;
      
      // 问题3修复：拖拽结束时，如果所有手指都离开且有保存的工具，恢复工具
      if (touches.length === 0 && this._toolBeforePinch) {
        const restoreTool = this._toolBeforePinch;
        this._toolBeforePinch = null;
        this.setData({ tool: restoreTool });
      }
      return;
    }
    
    // 吸色工具 - 选中颜色并隐藏放大镜
    if (this.data.tool === 'picker') {
      const pickedColor = this.data.showMagnifier ? this.data.magnifierColor : null;

      // A picker uses _isDrawing while held but never owns a paint stroke.
      // Finish it even when native magnifier capture has not completed yet.
      this._isDrawing = false;
      this._pendingDrawPos = null;
      this._pendingDrawTime = 0;
      this._lastPos = null;

      this.setData({ showMagnifier: false });
      
      // 清除快照缓存
      this._cachedCompositeCanvas = null;
      this._compositeRect = null;

      const pickerPos = this._lastPickerPos;
      // Stored beads already have a material. Only a sampled background
      // needs matching to the active kit. White is also the magnifier's placeholder.
      let selectedColor = pickerPos && this._getPixelColor(pickerPos.row, pickerPos.col);
      if (!selectedColor && pickedColor && pickedColor !== '#FFFFFF' && Array.isArray(this.data.colors) && this.data.colors.length) {
        selectedColor = this._findNearestColor(pickedColor);
      }
      if (selectedColor) {
        this.setData({ currentColor: selectedColor, currentCode: this._getColorCode(selectedColor), tool: 'pen' });
        wx.vibrateShort({ type: 'light' });
        wx.showToast({ title: '已选取颜色', icon: 'success', duration: 1000 });
      }
      
      this._lastPickerPos = null;
      return;
    }
    
    if (!this._isDrawing && this._pendingDrawPos) {
      this._startPendingDrawStroke();
    }
    this._endStrokeUndo();
    this._isDrawing = false;
    this._lastPos = null;
  },

  _redrawCanvasAtCurrentScale() {
    if (!this._canvas || !this._ctx) return;

    const now = Date.now();
    if (this._lastHighQualityRedrawAt && now - this._lastHighQualityRedrawAt < 80) {
      if (this._pendingHighQualityRedrawTimer) return;
      this._pendingHighQualityRedrawTimer = setTimeout(() => {
        this._pendingHighQualityRedrawTimer = null;
        this._redrawCanvasAtCurrentScale();
      }, 80);
      return;
    }
    this._lastHighQualityRedrawAt = now;

    this._syncCanvasResolution(false, { mode: 'high' });
    this._drawFullGrid();
  },
  
  // 计算两点距离
  _getDistance(touch1, touch2) {
    const dx = touch2.clientX - touch1.clientX;
    const dy = touch2.clientY - touch1.clientY;
    return Math.sqrt(dx * dx + dy * dy);
  },
  
  // 惯性滚动动画
  _startInertiaAnimation() {
    const friction = 0.95; // 摩擦系数
    const minVelocity = 0.5; // 最小速度阈值
    
    const animate = () => {
      // 应用摩擦力
      this._velocityX *= friction;
      this._velocityY *= friction;
      
      // 检查是否停止
      const speed = Math.sqrt(this._velocityX ** 2 + this._velocityY ** 2);
      if (speed < minVelocity) {
        this._animationFrame = null;
        return;
      }
      
      // 更新位置
      const target = this._getActiveTransformTarget();
      if (this.data.locked && this.data.backgroundImage) {
        this.setData({
          canvasOffsetX: this.data.canvasOffsetX + this._velocityX,
          canvasOffsetY: this.data.canvasOffsetY + this._velocityY,
          backgroundOffsetX: this.data.backgroundOffsetX + this._velocityX,
          backgroundOffsetY: this.data.backgroundOffsetY + this._velocityY
        });
      } else if (target === 'background') {
        this.setData({
          backgroundOffsetX: this.data.backgroundOffsetX + this._velocityX,
          backgroundOffsetY: this.data.backgroundOffsetY + this._velocityY
        });
      } else {
        this.setData({
          canvasOffsetX: this.data.canvasOffsetX + this._velocityX,
          canvasOffsetY: this.data.canvasOffsetY + this._velocityY
        });
      }
      
      // 继续动画（使用 setTimeout 代替 requestAnimationFrame）
      this._animationFrame = setTimeout(animate, 16); // 约 60fps
    };
    
    this._animationFrame = setTimeout(animate, 16);
  },

  _normalizeRect(rect) {
    if (!rect) return null;
    const left = typeof rect.left === 'number' ? rect.left : (typeof rect.x === 'number' ? rect.x : 0);
    const top = typeof rect.top === 'number' ? rect.top : (typeof rect.y === 'number' ? rect.y : 0);
    const width = typeof rect.width === 'number' ? rect.width : Math.max(0, (rect.right || 0) - left);
    const height = typeof rect.height === 'number' ? rect.height : Math.max(0, (rect.bottom || 0) - top);
    const right = typeof rect.right === 'number' ? rect.right : left + width;
    const bottom = typeof rect.bottom === 'number' ? rect.bottom : top + height;
    return { left, top, right, bottom, width, height };
  },

  _getPixelPosition(touchX, touchY) {
    // 标准实现：直接由当前 transform 同步反算，不依赖异步 selector 回调
    const areaRect = this._canvasAreaRect;
    if (!areaRect) {
      diagnostics.warn('[坐标转换] canvas-area rect 未初始化');
      return null;
    }

    const scale = this.data.canvasScale || 1;

    // canvasOffset 表示内容区左上角，外扩坐标格只影响整体 view 的 left/top，不参与绘制命中。
    // 双指结束后 WXS 会先把最终 offset/scale 同步回 data，所以这里以 data 为准，避免使用异步旧 rect。
    const screenLeft = areaRect.left + this.data.canvasOffsetX;
    const screenTop = areaRect.top + this.data.canvasOffsetY;
    const screenWidth = this.data.canvasWidth * scale;
    const screenHeight = this.data.canvasHeight * scale;

    const relX = touchX - screenLeft;
    const relY = touchY - screenTop;

    // 吸色工具不限制边界，其他工具限制
    const inBounds = relX >= 0 && relY >= 0 && relX <= screenWidth && relY <= screenHeight;
    
    if (!inBounds && this.data.tool !== 'picker') {
      return null;
    }

    // 转换为逻辑坐标
    const logicalX = relX / scale;
    const logicalY = relY / scale;

    const cellWidth = this.data.canvasWidth / this.data.gridSize;
    const cellHeight = this.data.canvasHeight / (this.data.gridRows || this.data.gridSize);

    const col = Math.floor(logicalX / cellWidth);
    const row = Math.floor(logicalY / cellHeight);

    // 吸色工具返回坐标（即使越界），其他工具检查范围
    if (this.data.tool === 'picker') {
      return { row, col, logicalX, logicalY, inBounds };
    }

    if (col >= 0 && col < this.data.gridSize && row >= 0 && row < (this.data.gridRows || this.data.gridSize)) {
      return { row, col };
    }
    return null;
  },

  _showMagnifier(touchX, touchY, pos) {
    if (this._magnifierModule) {
      this._magnifierModule.update();
    }

    const offsetY = -120;
    this.setData({
      showMagnifier: true,
      magnifierX: touchX,
      magnifierY: touchY + offsetY,
      magnifierColor: '#FFFFFF'
    }, () => {
      this._captureMagnifierArea(touchX, touchY);
    });

    // 统一从临时合成图读取取色
    this._getColorFromComposite(touchX, touchY, (compositeColor) => {
      if (compositeColor) {
        this.setData({ magnifierColor: compositeColor });
      }
    });
  },

  _getColorFromComposite(touchX, touchY, callback) {
    // 从合成 Canvas 中读取颜色
    if (!this._compositeRect) {
      callback(null);
      return;
    }

    const compositeLeft = 0;  // containerRect 相对于自己，left 总是 0
    const compositeTop = typeof this._compositeRect.top === 'number' ? this._compositeRect.top : (typeof this._compositeRect.y === 'number' ? this._compositeRect.y : 0);
    const compositeWidth = this._compositeRect.width || 428;
    const compositeHeight = this._compositeRect.height || 834;
    
    const relX = touchX - compositeLeft;
    const relY = touchY - compositeTop;

    if (relX < 0 || relX > compositeWidth || 
        relY < 0 || relY > compositeHeight) {
      callback(null);
      return;
    }
    
    wx.createSelectorQuery()
      .select('#compositeCanvas')
      .node()
      .exec((res) => {
        if (!res || !res[0]) {
          callback(null);
          return;
        }
        
        const canvas = res[0].node;
        const ctx = canvas.getContext('2d');
        
        try {
          const imageData = ctx.getImageData(Math.floor(relX), Math.floor(relY), 1, 1);
          const data = imageData.data;
          const r = data[0];
          const g = data[1];
          const b = data[2];
          const color = '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
          callback(color);
        } catch (err) {
          diagnostics.error('从合成 Canvas 读取颜色失败:', err);
          callback(null);
        }
      });
  },

  _getCanvasVisibleRect() {
    if (!this._canvasRect) return null;
    const rect = this._canvasRect;
    return {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height
    };
  },

  _getBackgroundVisibleRect() {
    // 背景图的可见区域需要查询
    // 暂时返回 null，后续通过 query 获取
    return null;
  },

  _captureMagnifierArea(touchX, touchY) {
    const magnifierSize = 100;
    const captureSize = 70;
    const renderSeq = (this._magnifierRenderSeq || 0) + 1;
    this._magnifierRenderSeq = renderSeq;

    if (!this._cachedCompositeCanvas || !this._compositeRect) {
      return;
    }

    this._drawMagnifierFromComposite(this._cachedCompositeCanvas, touchX, touchY, magnifierSize, captureSize, renderSeq);
  },

  _drawMagnifierFromComposite(compositeCanvas, touchX, touchY, magnifierSize, captureSize, renderSeq) {
    // 从合成 Canvas 中裁剪放大镜区域
    wx.createSelectorQuery()
      .select('#magnifierCanvas')
      .node()
      .exec((res) => {
        if (!res || !res[0] || renderSeq !== this._magnifierRenderSeq) return;
        
        const canvas = res[0].node;
        const ctx = canvas.getContext('2d');
        const dpr = wx.getSystemInfoSync().pixelRatio || 1;
        
        canvas.width = magnifierSize * dpr;
        canvas.height = magnifierSize * dpr;
        ctx.scale(dpr, dpr);
        
        ctx.clearRect(0, 0, magnifierSize, magnifierSize);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        
        // 计算在合成 Canvas 中的位置
        const compositeRect = this._compositeRect;
        if (!compositeRect) return;

        const compositeLeft = typeof compositeRect.left === 'number' ? compositeRect.left : (typeof compositeRect.x === 'number' ? compositeRect.x : 0);
        const compositeTop = typeof compositeRect.top === 'number' ? compositeRect.top : (typeof compositeRect.y === 'number' ? compositeRect.y : 0);
        const compositeWidth = compositeRect.width || Math.max(0, (compositeRect.right || 0) - compositeLeft);
        const compositeHeight = compositeRect.height || Math.max(0, (compositeRect.bottom || 0) - compositeTop);
        
        const relX = touchX - compositeLeft;
        const relY = touchY - compositeTop;

        // 从合成 Canvas 中裁剪
        const scale = magnifierSize / captureSize;
        const halfCapture = captureSize / 2;
        const srcX = Math.max(0, relX - halfCapture);
        const srcY = Math.max(0, relY - halfCapture);
        const srcW = Math.min(captureSize, compositeWidth - srcX);
        const srcH = Math.min(captureSize, compositeHeight - srcY);
        
        try {
          ctx.drawImage(
            compositeCanvas,
            srcX, srcY, srcW, srcH,
            0, 0, srcW * scale, srcH * scale
          );
        } catch (err) {
          diagnostics.error('从合成 Canvas 裁剪失败:', err);
        }
        
        this._drawMagnifierGrid(ctx, magnifierSize);
      });
  },

  _createCompositeCanvas(touchX, touchY, callback) {
    wx.createSelectorQuery()
      .select('.canvas-area').boundingClientRect()
      .select('.canvas-wrapper').boundingClientRect()
      .select('.background-layer').boundingClientRect()
      .select('.background-image').boundingClientRect()
      .exec((res) => {
        const containerRect = this._normalizeRect(res && res[0] ? res[0] : null);
        const canvasWrapperRect = this._normalizeRect(res && res[1] ? res[1] : null);
        const bgWrapperRect = this._normalizeRect(res && res[2] ? res[2] : null);
        const bgImageRect = this._normalizeRect(res && res[3] ? res[3] : null);

        if (!containerRect) {
          diagnostics.error('无法获取 canvas-area');
          callback(null);
          return;
        }

        this._compositeRect = containerRect;

        wx.createSelectorQuery()
          .select('#compositeCanvas')
          .node()
          .exec((res2) => {
            if (!res2 || !res2[0]) {
              diagnostics.error('无法获取 compositeCanvas');
              callback(null);
              return;
            }

            const canvas = res2[0].node;
            const ctx = canvas.getContext('2d');
            const width = Math.max(1, Math.floor(containerRect.width));
            const height = Math.max(1, Math.floor(containerRect.height));
            canvas.width = width;
            canvas.height = height;

            
            ctx.clearRect(0, 0, canvas.width, canvas.height);

            const drawCanvasLayer = () => {
              if (this.data.showCanvas && canvasWrapperRect) {
                this._drawCanvasToComposite(ctx, containerRect, canvasWrapperRect);
              }
              callback(canvas);
            };

            if (this.data.backgroundImage && this.data.showBackground && (bgWrapperRect || bgImageRect)) {
              this._drawBackgroundToComposite(ctx, containerRect, bgWrapperRect, bgImageRect, drawCanvasLayer);
            } else {
              drawCanvasLayer();
            }
          });
      });
  },

  _drawBackgroundToComposite(ctx, containerRect, bgWrapperRect, bgImageRect, callback) {
    const draw = (img) => {
      if (img) {
        this._drawBackgroundImageToComposite(ctx, img, containerRect, bgWrapperRect || bgImageRect, bgImageRect);
      }
      callback();
    };

    if (this._magnifierBgImage) {
      draw(this._magnifierBgImage);
      return;
    }

    wx.createSelectorQuery()
      .select('#tempCanvas2d')
      .node()
      .exec((res) => {
        if (!res || !res[0]) {
          diagnostics.error('无法获取 tempCanvas2d');
          callback();
          return;
        }

        const tempCanvas = res[0].node;
        this._getMagnifierBackgroundImage(tempCanvas, draw);
      });
  },

  _drawBackgroundImageToComposite(ctx, img, containerRect, targetRect, bgImageRect) {
    if (!targetRect) return;

    const dx = targetRect.left - containerRect.left;
    const dy = targetRect.top - containerRect.top;
    const dw = targetRect.width;
    const dh = targetRect.height;

    if (dw <= 0 || dh <= 0) return;

    const imageWidth = this.data.backgroundImageWidth || img.width;
    const imageHeight = this.data.backgroundImageHeight || img.height;
    if (!imageWidth || !imageHeight) return;

    // 如果拿到了 image 实际 rect，优先按它直接拉伸绘制（最贴近真实布局）
    if (bgImageRect) {
      const ix = bgImageRect.left - containerRect.left;
      const iy = bgImageRect.top - containerRect.top;
      const iw = bgImageRect.width;
      const ih = bgImageRect.height;
      if (iw > 0 && ih > 0) {
        ctx.save();
        if (this.data.backgroundMirror) {
          ctx.translate(ix + iw, iy);
          ctx.scale(-1, 1);
          ctx.drawImage(img, 0, 0, imageWidth, imageHeight, 0, 0, iw, ih);
        } else {
          ctx.drawImage(img, 0, 0, imageWidth, imageHeight, ix, iy, iw, ih);
        }
        ctx.restore();
        return;
      }
    }

    // 回退：在 wrapper rect 内按 aspectFit
    const imgRatio = imageWidth / imageHeight;
    const boxRatio = dw / dh;
    let fitW;
    let fitH;
    if (imgRatio > boxRatio) {
      fitW = dw;
      fitH = dw / imgRatio;
    } else {
      fitH = dh;
      fitW = dh * imgRatio;
    }
    const fitX = dx + (dw - fitW) / 2;
    const fitY = dy + (dh - fitH) / 2;

    ctx.save();
    if (this.data.backgroundMirror) {
      ctx.translate(fitX + fitW, fitY);
      ctx.scale(-1, 1);
      ctx.drawImage(img, 0, 0, imageWidth, imageHeight, 0, 0, fitW, fitH);
    } else {
      ctx.drawImage(img, 0, 0, imageWidth, imageHeight, fitX, fitY, fitW, fitH);
    }
    ctx.restore();
  },

  _drawCanvasToComposite(ctx, containerRect, canvasWrapperRect) {
    if (!this._canvas || !canvasWrapperRect) {
      diagnostics.error('_drawCanvasToComposite 失败:', { hasCanvas: !!this._canvas, hasRect: !!canvasWrapperRect });
      return;
    }

    const dx = canvasWrapperRect.left - containerRect.left;
    const dy = canvasWrapperRect.top - containerRect.top;
    const dw = canvasWrapperRect.width;
    const dh = canvasWrapperRect.height;

    const sourceCanvasWidth = this._canvas.width || this.data.canvasWidth;
    const sourceCanvasHeight = this._canvas.height || this.data.canvasHeight;

    if (dw <= 0 || dh <= 0 || sourceCanvasWidth <= 0 || sourceCanvasHeight <= 0) {
      diagnostics.error('合成画布尺寸无效:', { dw, dh, sourceCanvasWidth, sourceCanvasHeight });
      return;
    }

    const clipLeft = Math.max(0, -dx);
    const clipTop = Math.max(0, -dy);
    const clipRight = Math.max(0, dx + dw - containerRect.width);
    const clipBottom = Math.max(0, dy + dh - containerRect.height);

    const visibleDx = dx + clipLeft;
    const visibleDy = dy + clipTop;
    const visibleDw = dw - clipLeft - clipRight;
    const visibleDh = dh - clipTop - clipBottom;

    if (visibleDw <= 0 || visibleDh <= 0) {
      diagnostics.error('合成画布可见区域无效:', { visibleDw, visibleDh });
      return;
    }

    const srcX = (clipLeft / dw) * sourceCanvasWidth;
    const srcY = (clipTop / dh) * sourceCanvasHeight;
    const srcW = (visibleDw / dw) * sourceCanvasWidth;
    const srcH = (visibleDh / dh) * sourceCanvasHeight;

    try {
      ctx.drawImage(
        this._canvas,
        srcX, srcY, srcW, srcH,
        visibleDx, visibleDy, visibleDw, visibleDh
      );
    } catch (err) {
      diagnostics.error('绘制画布到合成图失败:', err);
    }
  },

  _getMagnifierBackgroundImage(canvas, callback) {
    if (!this.data.backgroundImage) {
      callback(null);
      return;
    }

    if (this._magnifierBgImage && this._magnifierBgSrc === this.data.backgroundImage) {
      callback(this._magnifierBgImage);
      return;
    }

    const img = canvas.createImage();
    img.onload = () => {
      this._magnifierBgImage = img;
      this._magnifierBgSrc = this.data.backgroundImage;
      if ((!this.data.backgroundImageWidth || !this.data.backgroundImageHeight) && img.width && img.height) {
        this.setData({
          backgroundImageWidth: img.width,
          backgroundImageHeight: img.height
        });
      }
      callback(img);
    };
    img.onerror = () => callback(null);
    img.src = this.data.backgroundImage;
  },

  _drawBackgroundToMagnifier(ctx, img, centerX, centerY, captureSize, magnifierSize) {
    try {
      const fit = this._getBackgroundAspectFitRect(img);
      if (!fit) return;

      const scale = magnifierSize / captureSize;
      const halfCapture = captureSize / 2;
      const captureLeft = centerX - halfCapture;
      const captureTop = centerY - halfCapture;
      const captureRight = centerX + halfCapture;
      const captureBottom = centerY + halfCapture;

      const interLeft = Math.max(captureLeft, fit.left);
      const interTop = Math.max(captureTop, fit.top);
      const interRight = Math.min(captureRight, fit.left + fit.width);
      const interBottom = Math.min(captureBottom, fit.top + fit.height);
      if (interRight <= interLeft || interBottom <= interTop) return;

      let sx = (interLeft - fit.left) / fit.width * fit.imageWidth;
      const sy = (interTop - fit.top) / fit.height * fit.imageHeight;
      const sw = (interRight - interLeft) / fit.width * fit.imageWidth;
      const sh = (interBottom - interTop) / fit.height * fit.imageHeight;
      if (this.data.backgroundMirror) {
        sx = fit.imageWidth - sx - sw;
      }
      const dx = (interLeft - captureLeft) * scale;
      const dy = (interTop - captureTop) * scale;
      const dw = (interRight - interLeft) * scale;
      const dh = (interBottom - interTop) * scale;
      
      ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
    } catch (err) {
      diagnostics.error('绘制背景图到放大镜失败:', err);
    }
  },

  _getBackgroundAspectFitRect(img) {
    const canvasWidth = this.data.canvasWidth;
    const canvasHeight = this.data.canvasHeight;
    const imageWidth = this.data.backgroundImageWidth || img.width || canvasWidth;
    const imageHeight = this.data.backgroundImageHeight || img.height || canvasHeight;
    if (!imageWidth || !imageHeight || !canvasWidth || !canvasHeight) return null;

    const imageRatio = imageWidth / imageHeight;
    const canvasRatio = canvasWidth / canvasHeight;
    let width;
    let height;

    if (imageRatio > canvasRatio) {
      width = canvasWidth;
      height = canvasWidth / imageRatio;
    } else {
      height = canvasHeight;
      width = canvasHeight * imageRatio;
    }

    return {
      left: (canvasWidth - width) / 2,
      top: (canvasHeight - height) / 2,
      width,
      height,
      imageWidth,
      imageHeight
    };
  },

  _canvasPointToBackgroundImagePoint(canvasX, canvasY) {
    const fit = this._getBackgroundAspectFitRect(this._magnifierBgImage || {});
    if (!fit) return null;
    if (
      canvasX < fit.left ||
      canvasX > fit.left + fit.width ||
      canvasY < fit.top ||
      canvasY > fit.top + fit.height
    ) {
      return null;
    }

    const xRatio = (canvasX - fit.left) / fit.width;
    return {
      x: (this.data.backgroundMirror ? 1 - xRatio : xRatio) * fit.imageWidth,
      y: (canvasY - fit.top) / fit.height * fit.imageHeight,
      xRatio: this.data.backgroundMirror ? 1 - xRatio : xRatio,
      yRatio: (canvasY - fit.top) / fit.height
    };
  },

  _drawCanvasToMagnifier(ctx, centerX, centerY, captureSize, magnifierSize) {
    if (!this._canvas) return;
    
    try {
      const scale = magnifierSize / captureSize;
      const halfCapture = captureSize / 2;
      const canvasWidth = this.data.canvasWidth;
      const canvasHeight = this.data.canvasHeight;
      const boardInset = this.data.boardInset || 0;
      const contentSrcX = Math.max(0, Math.min(canvasWidth - 1, centerX - halfCapture));
      const contentSrcY = Math.max(0, Math.min(canvasHeight - 1, centerY - halfCapture));
      const srcX = boardInset + contentSrcX;
      const srcY = boardInset + contentSrcY;
      const srcW = Math.max(1, Math.min(captureSize, canvasWidth - contentSrcX));
      const srcH = Math.max(1, Math.min(captureSize, canvasHeight - contentSrcY));
      
      ctx.drawImage(
        this._canvas,
        srcX, srcY, srcW, srcH,
        0, 0, srcW * scale, srcH * scale
      );
    } catch (err) {
      diagnostics.error('绘制画布到放大镜失败:', err);
    }
  },

  _drawMagnifierGrid(ctx, size) {
    // 绘制放大镜中心的十字线
    ctx.strokeStyle = 'rgba(255, 152, 0, 0.8)';
    ctx.lineWidth = 2;
    
    const center = size / 2;
    const crossSize = 10;
    
    // 水平线
    ctx.beginPath();
    ctx.moveTo(center - crossSize, center);
    ctx.lineTo(center + crossSize, center);
    ctx.stroke();
    
    // 垂直线
    ctx.beginPath();
    ctx.moveTo(center, center - crossSize);
    ctx.lineTo(center, center + crossSize);
    ctx.stroke();
    
    // 中心圆
    ctx.beginPath();
    ctx.arc(center, center, 3, 0, Math.PI * 2);
    ctx.fillStyle = '#FF9800';
    ctx.fill();
  },

  _getMagnifierData(centerRow, centerCol) {
    // 获取中心点周围 5x5 的像素数据
    const size = 5;
    const half = Math.floor(size / 2);
    const data = [];
    
    for (let dy = -half; dy <= half; dy++) {
      const row = [];
      for (let dx = -half; dx <= half; dx++) {
        const r = centerRow + dy;
        const c = centerCol + dx;
        if (r >= 0 && r < (this.data.gridRows || this.data.gridSize) && c >= 0 && c < this.data.gridSize) {
          const cellColor = this._getPixelColor(r, c) || '#FFFFFF';
          row.push(cellColor);
        } else {
          row.push('#FFFFFF');
        }
      }
      data.push(row);
    }
    
    return data;
  },

  _getBackgroundColorForMagnifier(clientX, clientY, callback) {
    const query = wx.createSelectorQuery();
    query.select('.background-image').boundingClientRect();
    query.exec((res) => {
      if (!res || !res[0]) {
        callback(null);
        return;
      }
      
      const rect = res[0];
      const relativeX = clientX - rect.left;
      const relativeY = clientY - rect.top;
      if (relativeX < 0 || relativeX > rect.width || relativeY < 0 || relativeY > rect.height) {
        callback(null);
        return;
      }

      const canvasX = relativeX / rect.width * this.data.canvasWidth;
      const canvasY = relativeY / rect.height * this.data.canvasHeight;
      const imagePoint = this._canvasPointToBackgroundImagePoint(canvasX, canvasY);
      if (!imagePoint) {
        callback(null);
        return;
      }
      
      this._quickGetBackgroundColor(imagePoint.xRatio, imagePoint.yRatio, callback);
    });
  },

  _quickGetBackgroundColor(xRatio, yRatio, callback) {
    // 快速获取背景图颜色（用于放大镜实时显示）
    wx.createSelectorQuery()
      .select('#tempCanvas2d')
      .node()
      .exec((res) => {
        if (!res || !res[0]) {
          callback(null);
          return;
        }
        
        const canvas = res[0].node;
        const ctx = canvas.getContext('2d');
        
        // 使用小尺寸快速处理
        const size = 50;
        canvas.width = size;
        canvas.height = size;
        
        const img = canvas.createImage();
        img.onload = () => {
          try {
            ctx.drawImage(img, 0, 0, size, size);
            const x = Math.floor(xRatio * size);
            const y = Math.floor(yRatio * size);
            const imageData = ctx.getImageData(x, y, 1, 1);
            const data = imageData.data;
            const r = data[0];
            const g = data[1];
            const b = data[2];
            const color = '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
            callback(color);
          } catch (err) {
            callback(null);
          }
        };
        
        img.onerror = () => callback(null);
        img.src = this.data.backgroundImage;
      });
  },

  _paintPixel(row, col, options = {}) {
    if (this.data.activeLayer === 'background') {
      wx.showToast({ title: '背景图层无法绘制', icon: 'none' });
      return;
    }
    
    const { tool, currentColor, symmetry, gridSize, brushSize } = this.data;
    const gridRows = this.data.gridRows || gridSize;
    
    // 完美版：画笔和填充工具需要选择颜色，橡皮擦和吸色工具不需要
    if ((tool === 'pen' || tool === 'fill') && (!currentColor || currentColor === '')) {
      wx.showToast({ title: '请先选择色号', icon: 'none', duration: 1500 });
      return;
    }
    
    const { skipRender = false, skipStats = false, changedCells = null } = options;
    if (tool === 'picker') {
      const pickedColor = this._getPixelColor(row, col);
      if (pickedColor) {
        this.setData({
          currentColor: pickedColor,
          currentCode: this._getColorCode(pickedColor),
          tool: 'pen'
        });
      }
      return;
    }
    if (tool === 'fill') {
      // 精细撤回：填充前保存状态
      this._saveState();
      const changed = this._floodFill(row, col, currentColor);
      if (!changed) {
        this._discardPendingState();
        return;
      }
      this._rebuildColorStatsFromGrid();
      this._drawFullGrid();
      this._scheduleUsedColorsUpdate();
      this._updateHasPixels();
      this._commitState('fill');
      return;
    }
    const color = tool === 'eraser' ? null : currentColor; // 完美版：橡皮擦使用透明色
    const changed = changedCells || new Set();
    const isEraser = tool === 'eraser';

    // 增量更新颜色统计 + 记录到撤销栈
    const updateCell = (r, c) => {
      if (r < 0 || r >= gridRows || c < 0 || c >= gridSize) return;
      const oldValue = this._getPixelColor(r, c);
      const oldColor = this._normalizeColor(oldValue);
      const newColor = this._normalizeColor(color);
      if (oldColor !== newColor) {
        this._bumpColorCount(oldColor, -1);
        this._bumpColorCount(newColor, 1);
        this._setPixelColor(r, c, color);
        changed.add(`${r},${c}`);
        // 记录到笔画撤销集合（old 保持原始值，new 为新值）
        if (this._strokeUndoCells) {
          const key = `${r},${c}`;
          if (this._strokeUndoCells.has(key)) {
            // 同一笔再次画到同一格，保留最早的 old
            this._strokeUndoCells.set(key, { old: this._strokeUndoCells.get(key).old, new: color });
          } else {
            this._strokeUndoCells.set(key, { old: oldValue, new: color });
          }
        }
      }
    };

    updateCell(row, col);

    // 对称只对画笔工具生效
    if (symmetry && tool === 'pen') {
      const symCol = gridSize - 1 - col;
      if (symCol >= 0 && symCol < gridSize) {
        updateCell(row, symCol);
      }
    }

    const half = Math.floor(brushSize / 2);
    for (let dy = -half; dy <= half; dy++) {
      for (let dx = -half; dx <= half; dx++) {
        const r = row + dy;
        const c = col + dx;
        if (r >= 0 && r < gridRows && c >= 0 && c < gridSize) {
          updateCell(r, c);
          // 对称只对画笔工具生效，橡皮擦和填充不参与对称
          if (symmetry && tool === 'pen') {
            const symC = gridSize - 1 - c;
            if (symC >= 0 && symC < gridSize) {
              updateCell(r, symC);
            }
          }
        }
      }
    }

    if (!skipRender) {
      this._queueRenderChangedPixels(changed);
    }
    if (!skipStats) {
      this._scheduleUsedColorsUpdate();
      this._updateHasPixels();
    }
  },

  _paintLine(r0, c0, r1, c1) {
    const changedCells = this._toolEngine
      ? this._toolEngine.paintLine(r0, c0, r1, c1)
      : new Set();

    this._queueRenderChangedPixels(changedCells);
    this._scheduleUsedColorsUpdate();
    this._updateHasPixels();
  },

  _floodFill(startRow, startCol, newColor) {
    if (this._toolEngine) {
      return this._toolEngine.floodFill(startRow, startCol, newColor).changed;
    }

    const targetColor = this._getPixelColor(startRow, startCol);

    // 修复：正确处理透明色块（null/undefined）的填充
    // null 和 undefined 视为相同的透明色
    const isSameColor = (targetColor === newColor) ||
                        (targetColor == null && newColor == null);
    if (isSameColor) return false;

    const { gridSize } = this.data;
    const gridRows = this.data.gridRows || gridSize;
    const stack = [[startRow, startCol]];
    const visited = new Set();
    this._ensurePixelStoreFromGrid();

    // 辅助函数：判断两个颜色是否相同（考虑透明色）
    const colorEquals = (color1, color2) => {
      if (color1 === color2) return true;
      if (color1 == null && color2 == null) return true;
      return false;
    };

    while (stack.length > 0) {
      const [r, c] = stack.pop();
      const key = r + ',' + c;
      if (visited.has(key)) continue;
      if (r < 0 || r >= gridRows || c < 0 || c >= gridSize) continue;

      // 修复：使用 colorEquals 判断颜色是否匹配
      if (!colorEquals(this._getPixelColor(r, c), targetColor)) continue;

      visited.add(key);
      this._setPixelColor(r, c, newColor);
      stack.push([r + 1, c], [r - 1, c], [r, c + 1], [r, c - 1]);
    }

    return visited.size > 0;
  },

  onUndo() {
    if (!this._history) this._history = new HistoryManager();
    const record = this._history.undo();
    if (!record) return;

    this._hasUnsavedChanges = true;
    this._syncNativeExitGuard();

    this._applyHistoryRecord(record);
    this._rebuildColorStatsFromGrid();
    this._drawFullGrid();
    this._updateUsedColors();
    this._updateHasPixels();

    this.setData(this._history.getState());
    this._scheduleLocalRecoveryDraft();
  },

  onRedo() {
    if (!this._history) this._history = new HistoryManager();
    const record = this._history.redo();
    if (!record) return;

    this._hasUnsavedChanges = true;
    this._syncNativeExitGuard();

    this._applyHistoryRecord(record);
    this._rebuildColorStatsFromGrid();
    this._drawFullGrid();
    this._updateUsedColors();
    this._updateHasPixels();

    this.setData(this._history.getState());
    this._scheduleLocalRecoveryDraft();
  },

  /**
   * 应用历史记录到像素存储
   */
  _applyHistoryRecord(record) {
    if (!record) return;

    if (record.pixelSnapshot && record.pixelSnapshot.gridSize) {
      this._ensurePixelStoreFromGrid();
      this._pixelStore.restoreSnapshot(record.pixelSnapshot);
      this._gridData = null;
    } else if (record.fullGridData) {
      this._gridData = record.fullGridData.map(row => [...row]);
      this._pixelStore = PixelStore.fromGridData(this._gridData);
    }

    if (record.meta) {
      this._applyHistoryMeta(record.meta);
    }

    if (record._cells) {
      this._ensurePixelStoreFromGrid();
      for (const [key, val] of Object.entries(record._cells)) {
        const [r, c] = key.split(',').map(Number);
        this._setPixelColor(r, c, val.new);
      }
    }
  },

  _applyHistoryMeta(meta) {
    if (!meta || typeof meta !== 'object') return;

    const nextGridSize = meta.gridSize || this.data.gridSize;
    const nextGridRows = meta.gridRows || meta.gridSize || this.data.gridRows || nextGridSize;
    const nextScale = meta.canvasScale == null ? this.data.canvasScale : meta.canvasScale;
    const updates = {
      canvasOffsetX: meta.canvasOffsetX == null ? this.data.canvasOffsetX : meta.canvasOffsetX,
      canvasOffsetY: meta.canvasOffsetY == null ? this.data.canvasOffsetY : meta.canvasOffsetY,
      canvasScale: nextScale,
      overlayScale: nextScale,
      currentZoomLabel: this._getZoomLabel(nextScale),
      ...this._getGridOverlayMetrics(nextScale),
      backgroundOffsetX: meta.backgroundOffsetX == null ? this.data.backgroundOffsetX : meta.backgroundOffsetX,
      backgroundOffsetY: meta.backgroundOffsetY == null ? this.data.backgroundOffsetY : meta.backgroundOffsetY,
      backgroundScale: meta.backgroundScale == null ? this.data.backgroundScale : meta.backgroundScale,
      backgroundMirror: meta.backgroundMirror == null ? this.data.backgroundMirror : meta.backgroundMirror,
      locked: meta.locked == null ? this.data.locked : meta.locked,
      showBackground: meta.showBackground == null ? this.data.showBackground : meta.showBackground,
      backgroundImage: meta.backgroundImage == null ? this.data.backgroundImage : meta.backgroundImage,
      backgroundImageWidth: meta.backgroundImageWidth == null ? this.data.backgroundImageWidth : meta.backgroundImageWidth,
      backgroundImageHeight: meta.backgroundImageHeight == null ? this.data.backgroundImageHeight : meta.backgroundImageHeight
    };

    if (nextGridSize !== this.data.gridSize || nextGridRows !== (this.data.gridRows || this.data.gridSize)) {
      const layout = this._getSnappedCanvasLayout(nextGridSize, nextGridRows);
      const canvasSize = layout.canvasSize;
      this._layoutRenderDpr = layout.renderDpr;
      this._renderResolutionKey = '';
      updates.gridSize = nextGridSize;
      updates.gridRows = nextGridRows;
      updates.canvasWidth = layout.canvasWidth;
      updates.canvasHeight = layout.canvasHeight;
      updates.coordinateCellSize = layout.coordinateCellSize;
      updates.boardInset = layout.boardInset;
      updates.boardCanvasWidth = layout.boardCanvasWidth;
      updates.boardCanvasHeight = layout.boardCanvasHeight;
      updates.gridCellSize = layout.cellSize;
      updates.maxCanvasScale = this._getMaxScale(layout.canvasWidth, layout.cellSize);
      updates.majorGridSizePx = layout.cellSize * 5;
      this._cellSize = layout.cellSize;
    }

    this.setData(updates);
    if (updates.gridSize) this._updateAxisLabels();
  },

  onGridSizeInput(e) {
    const value = parseInt(e.detail.value);
    if (value && value > 0 && value <= 100) {
      this.setData({ gridSize: value });
      this._updateAxisLabels();
    }
  },

  _updateBackgroundImageInfo(src) {
    if (!src) return;
    wx.getImageInfo({
      src,
      success: (info) => {
        if (this.data.backgroundImage !== src) return;
        this.setData({
          backgroundImageWidth: info.width || 0,
          backgroundImageHeight: info.height || 0
        });
      },
      fail: () => {
        if (this.data.backgroundImage !== src) return;
        this.setData({
          backgroundImageWidth: 0,
          backgroundImageHeight: 0
        });
      }
    });
  },

  onChooseBackground() {
    if (!patternOp.current(this) || this._patternVisible === false || this.data.editBlocked) return;
    const operation = { context: this._captureDrawSaveContext() };
    this._backgroundPickOperation = operation;
    const current = () => this._backgroundPickOperation === operation
      && this._patternVisible !== false && patternOp.current(this)
      && this._isDrawSaveContextCurrent(operation.context);
    const rejectImage = () => {
      if (!current()) return;
      this._backgroundPickOperation = null;
      wx.showToast({ title: '图片无法读取，原背景和画布已保留', icon: 'none' });
    };
    wx.chooseImage({
      count: 1,
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success: (res) => {
          if (!current()) return;
          const src = res && Array.isArray(res.tempFilePaths) && res.tempFilePaths[0];
          if (typeof src !== 'string' || !src) { rejectImage(); return; }
          // Native selection does not prove decoding succeeded. Stage metadata
          // before changing either the current background or its undo snapshot.
          wx.getImageInfo({
            src,
            success: (info) => {
              if (!current()) return;
              if (!info || !Number.isSafeInteger(info.width) || info.width <= 0
                  || !Number.isSafeInteger(info.height) || info.height <= 0) { rejectImage(); return; }
              this._saveState();
              this._magnifierBgImage = null;
              this._magnifierBgSrc = '';
              this.setData({ backgroundImage: src, backgroundImageWidth: info.width,
                backgroundImageHeight: info.height, showBackground: true, backgroundMirror: false }, () => {
                if (this._patternVisible !== false && patternOp.current(this)
                    && this._isDrawSaveContextCurrent(operation.context) && this.data.backgroundImage === src) this._drawFullGrid();
              });
              // setData updates this.data synchronously; commit dimensions and
              // image together, before a later native selection can intervene.
              this._commitState('background');
              this._backgroundPickOperation = null;
              wx.showToast({ title: '背景图已添加', icon: 'success' });
            },
            fail: rejectImage
        });
      },
      fail: (err) => {
          if (!current()) return;
          if (err && /cancel/i.test(String(err.errMsg || ''))) { this._backgroundPickOperation = null; return; }
          rejectImage();
      }
    });
  },

  onClearBackground() {
    this._backgroundPickOperation = null;
    this._saveState();
    this._magnifierBgImage = null;
    this._magnifierBgSrc = '';
    this.setData({ 
      backgroundImage: '',
      backgroundImageWidth: 0,
      backgroundImageHeight: 0,
      showBackground: false,
      locked: false,
      activeLayer: 'canvas'
    }, () => {
      this._drawFullGrid();
      this._commitState('background');
    });
    wx.showToast({ title: '背景图已清除', icon: 'success' });
  },

  _getColorCode(hex) {
    const code = this._getOverlayColorCodeMap()[String(hex).toUpperCase()];
    if (code) return code;
    // A missing historical code is unknown, not an arbitrary MARD A01/C01.
    // Keep distinct custom colours distinct through save/export/reopen.
    const rgb = String(hex || '').replace('#', '').toUpperCase();
    return /^[0-9A-F]{6}$/.test(rgb) ? `HEX_${rgb}` : '';
  },

  onOpenColorDetail() {
    const count = this._countColorUsage(this.data.currentColor);
    this.setData({ showColorModal: true, colorCount: count });
  },

  onCloseColorModal() {
    this.setData({ showColorModal: false });
  },

  _countColorUsage(color) {
    if (!color) return 0;
    this._ensurePixelStoreFromGrid();
    if (!this._pixelStore) return 0;
    const normalized = String(color).toUpperCase();
    return this._pixelStore.getColorUsageMap().get(normalized) || 0;
  },

  _canEditPalette() {
    return this.data.activeLayer === 'canvas' && !this.data.editBlocked && !this.data.patternAccountInvalid
      && !this.data.loading && !this.data.drawSessionExpired && !this.data.drawLoginVisible
      && !this._isDrawing && !this._pendingFullState && !this._flowBoardSaveBusy && !this._drawSaveIntent
      && this._patternVisible !== false && patternOp.current(this);
  },

  onRemoveRim() {
    const canEdit = () => this._canEditPalette() && !this.data.showColorReplaceModal && !this.data.showReplaceModal;
    if (!canEdit() || this._rimDialog) return;
    const store = this._pixelStore;
    if (!store) return;
    const offsets = store.exteriorOffsets();
    const byColor = new Map();
    for (const offset of offsets) {
      const hex = store.getPixelHexByOffset(offset);
      byColor.set(hex, (byColor.get(hex) || 0) + 1);
    }
    const summary = Array.from(byColor, ([hex, count]) => this._getColorCode(hex) + ' ' + count + ' 颗').join('、');
    let remaining = -offsets.length;
    store.getColorUsageMap().forEach(count => { remaining += count; });
    const signature = this._recoveryContentSignature();
    if (!offsets.length || remaining <= 0 || !signature) return;
    const context = this._captureDrawSaveContext();
    const dialog = {};
    this._rimDialog = dialog;
    const close = () => { if (dialog === this._rimDialog) this._rimDialog = null; };
    try {
      wx.showModal({
        title: '去掉外圈底色？',
        content: '移除与外边缘上下左右相连的 ' + summary + '。剩余 ' + remaining
          + ' 颗，封闭区域内的同色豆会保留。可撤销。',
        confirmText: '去掉底色',
        success: res => {
          if (dialog !== this._rimDialog) return;
          close();
          if (!res.confirm || !canEdit() || !this._isDrawSaveContextCurrent(context)) return;
          if (store !== this._pixelStore || signature !== this._recoveryContentSignature()) {
            wx.showToast({ title: '画布已变化，请重新确认', icon: 'none' });
            return;
          }
          this._saveState();
          for (const offset of offsets) {
            store.setPixelByOffset(offset, null);
            if (store.labelOverrides) delete store.labelOverrides[offset];
          }
          this._commitState('removeRim');
          this._rebuildColorStatsFromGrid();
          this._drawFullGrid();
          this._updateUsedColors();
          this._updateHasPixels();
          wx.showToast({ title: '已去底色，剩 ' + remaining + ' 颗', icon: 'none' });
        },
        complete: close
      });
    } catch (_) {
      close();
      wx.showToast({ title: '请重试，画布未更改', icon: 'none' });
    }
  },

  onClear() {
    if (this.data.activeLayer === 'background') {
      wx.showToast({ title: '背景图层不支持清空', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '清空画板',
      content: '确定要清空整个画布吗？',
      success: (res) => {
        if (res.confirm) {
          this._saveState();
          this._ensurePixelStoreFromGrid();
          if (this._pixelStore) {
            this._pixelStore.clear();
          }
          this._rebuildColorStatsFromGrid();
          this._drawFullGrid();
          this._updateUsedColors();
          this._updateHasPixels();
          this.setData({ mirror: false }, () => {
            this._commitState('clear');
          });
        }
      }
    });
  },

  onDrawLoginVisibilityChange(event) {
    const visible = !!(event.detail && event.detail.visible);
    if (this.data.drawLoginVisible === visible) return;
    // Keep mounted canvas nodes, PixelStore, history and viewport intact.
    this.setData({ drawLoginVisible: visible }, () => {
      if (!visible && patternOp.current(this) && this._patternVisible !== false) {
        this._updateCanvasAreaRect();
        this._updateCanvasRect();
        this._drawFullGrid({ skipResolutionSync: true });
      }
    });
  },

  _drawSaveDocumentIdentity() {
    return JSON.stringify(['source', 'sourceRecordType', 'storageKey', 'editingDraftId',
      'editingBoxId', 'editingSourceBoxId', 'editingHistoryId', 'editingTaskId']
      .map(key => String(this.data[key] || '')));
  },

  _captureDrawSaveContext() {
    return { owner: this._patternOwner,
      generation: this._drawDocumentGeneration || 0, identity: this._drawSaveDocumentIdentity() };
  },

  _isDrawSaveContextDocument(context) {
    return !!context && !this._patternDestroyed && context.owner === this._patternOwner
      && context.generation === (this._drawDocumentGeneration || 0)
      && context.identity === this._drawSaveDocumentIdentity();
  },

  _isDrawSaveContextCurrent(context) {
    return patternOp.current(this) && this._isDrawSaveContextDocument(context);
  },

  onSave() {
    if (this.data.editBlocked || this._flowBoardSaveBusy || this._drawSaveIntent || this._saveNameDialog || this._draftActionSheet) return;
    if (!storage.get(storage.KEYS.SESSION_ID, '')) { this._requestDrawSaveLogin('draft'); return; }
    this._checkpointDrawRecovery();
    const intent = this._captureDrawSaveContext();
    this._drawSaveIntent = intent;
    return ensureProfileComplete().then((ok) => {
      if (this._drawSaveIntent !== intent || !this._isDrawSaveContextDocument(intent)) return;
      if (!ok) { this._showExpiredDrawSession(); return; }
      if (!this._isDrawSaveContextCurrent(intent) || this._patternVisible === false) return;
      this._startSaveDraft();
    }).catch((err) => { if (this._isDrawSaveContextDocument(intent) && !this._showExpiredDrawSession() && patternOp.current(this)) showRequestErrorToast(err, '登录状态未读取，请重试'); }).finally(() => { if (this._drawSaveIntent === intent) this._drawSaveIntent = false; });
  },

  onSaveToBox() {
    if (this.data.editBlocked || this._flowBoardSaveBusy || this._drawSaveIntent || this._saveNameDialog || this._draftActionSheet) return;
    if (!storage.get(storage.KEYS.SESSION_ID, '')) { this._requestDrawSaveLogin('box'); return; }
    this._checkpointDrawRecovery();
    if (this._protocolPendingFor('box')) return this._runProtocolSave('box');
    if (this._boxSaveUncertain) { this._showBoxSaveRecovery('旧版保存结果尚未确认。请先核对我的图纸，不能生成新键重发。'); return; }
    const intent = this._captureDrawSaveContext();
    this._drawSaveIntent = intent;
    return ensureProfileComplete().then(async (ok) => {
      if (this._drawSaveIntent !== intent || !this._isDrawSaveContextDocument(intent)) return;
      if (!ok) { this._showExpiredDrawSession(); return; }
      if (!this._isDrawSaveContextCurrent(intent) || this._patternVisible === false) return;
      const directRevision = this.data.sourceRecordType === 'DIRECT_IMAGE';
      const aiRevision = saveProtocol.wireId(this.data.editingSourceBoxId) && ['AI', 'EDIT'].includes(this.data.sourceRecordType)
        && !this._boxOwnedSaveId && !this.data.editingBoxId;
      if (directRevision || aiRevision) {
        if (this._protocolPendingFor('draft')) {
          this._showBoxSaveRecovery('上次草稿保存尚待确认。请先核对原保存，再打开草稿预览。');
        } else if (this.data.editingDraftId && this._recoverySavedClean && !this._hasUnsavedChanges) {
          this._openRevisionPreview(this.data.editingDraftId);
        } else {
          this._promptNameAndSave('revision', directRevision && this.data.editingDraftId ? 'overwrite' : 'new');
        }
        return;
      }
      const confirmedReceipt = this._getConfirmedBoxReceipt();
      if (!confirmedReceipt && !this._protocolBoxReceipt && (this._boxOwnedSaveId || this.data.editingBoxId)) {
        const canCopy = !!this.data.editingDraftId && !this.data.editingSourceUrl;
        this._showBoxSaveRecovery(canCopy
          ? '此草稿未记录关联图纸的绘图版本，不能直接覆盖原图纸。可以另存新图纸，或继续保存草稿。'
          : '无法确认关联图纸的绘图版本。当前修改仍保留，请保存草稿或到我的图纸核对原件。', canCopy);
        return;
      }
      const boxName = confirmedReceipt ? confirmedReceipt.name : (this.data.editingName || '拼豆图纸');
      if ((this._protocolBoxReceipt && this._protocolBoxReceipt.signature === saveProtocol.drawingSignature(this._buildBoxSavePayload(boxName))) || (!this._protocolBoxReceipt && confirmedReceipt && confirmedReceipt.signature === boxReceipt.contentSignature(this._buildBoxSavePayload(boxName)))) {
        // Local content equality alone cannot prove that the remote box still exists.
        const cached = this._protocolBoxReceipt;
        if (!cached || !saveProtocol.wireId(cached.id)) {
          this._showBoxSaveRecovery('旧版回执缺少版本信息，请到我的图纸核对。画板仍保留。', true); return;
        }
        const live = await this._ownedRequest.get('/box/detail/' + cached.id);
        if (!this._isDrawSaveContextCurrent(intent) || this._patternVisible === false || this._protocolBoxReceipt !== cached) return;
        if (!live || String(live.id) !== cached.id || live.drawingRevision !== cached.revision
            || cached.signature !== saveProtocol.drawingSignature(this._buildBoxSavePayload(boxName))) {
          this._showBoxSaveRecovery('云端图纸已更新或无法确认。画板仍保留，请核对原件或另存副本。', true); return;
        }
        wx.showToast({ title: '已保存到图纸箱', icon: 'none' });
        return;
      }
      if (this._boxOwnedSaveId) {
        this._saveNameDialog = true;
        wx.showModal({ title: '更新当前图纸', content: `保存修改到「${boxName}」，不新增占位。草稿名称与原来源图纸仍保留。`, confirmText: '更新图纸',
          complete: () => { this._saveNameDialog = false; },
          success: (res) => { if (res.confirm && this._isDrawSaveContextCurrent(intent) && this._patternVisible !== false) this._saveToBox(boxName); } });
        return;
      }
      const status = await this._ownedRequest.get('/privilege/check/pattern-box');
      if (!this._isDrawSaveContextCurrent(intent) || this._patternVisible === false) return;
      if (!status || typeof status.canAdd !== 'boolean') throw new Error('图纸空间暂未读取，请稍后重试。');
      if (!status.canAdd) { this._showBoxSaveRecovery(`图纸箱已满（${status.current}/${status.limit}）。当前作品没有入箱，可以保存草稿或预览导出。`); return; }
      this._promptNameAndSave('box');
    }).catch((err) => { if (!this._isDrawSaveContextDocument(intent)) return; if (!this._showExpiredDrawSession() && patternOp.current(this)) showRequestErrorToast(err, '图纸空间检查失败'); }).finally(() => { if (this._drawSaveIntent === intent) this._drawSaveIntent = false; });
  },

  _showBoxSaveRecovery(message, allowCopy = false) {
    const saved = this._checkpointDrawRecovery();
    this.setData({ loading: false, boxSaveMessage: message, showBoxSaveRecovery: true, boxRecoverySaved: saved,
      canSaveBoxCopy: allowCopy && !this._protocolPendingFor('box') && !this.data.editingSourceUrl });
  },
  onBoxRecoveryCopy() {
    if (!this.data.canSaveBoxCopy || this._flowBoardSaveBusy || this._protocolPendingFor('box')) return;
    this._promptNameAndSave('box', 'copy');
  },
  onKeepDrawing() { this.setData({ showBoxSaveRecovery: false }); },
  onBoxRecoveryDraft() { this.setData({ showBoxSaveRecovery: false }); this.onSave(); },
  onBoxRecoveryExport() { this.setData({ showBoxSaveRecovery: false }); this.onExport(); },
  onManageDrawings() {
    if (!this._checkpointDrawRecovery()) {
      this.setData({ boxRecoverySaved: false, boxSaveMessage: '本机备份尚未成功，当前画板仍在。请先保存草稿或预览导出，暂时不要离开。' });
      return;
    }
    require('../../utils/flow-navigation').open('/pages/my-patterns/my-patterns', { fail: () => {
      if (patternOp.current(this)) this.setData({ boxSaveMessage: '我的图纸未打开，当前画板和本机备份仍保留。' });
    } });
  },

  _requestDrawSaveLogin(kind) {
    if (this._drawSaveLoginIntent || this._patternOwner !== '' || this._patternDestroyed || this._patternVisible === false) return;
    const intent = this._drawSaveLoginIntent = { kind };
    require('../../utils/login-trigger').showLogin(() => {
      if (this._drawSaveLoginIntent !== intent || this._patternDestroyed || this._patternVisible === false) return;
      this._drawSaveLoginIntent = null;
      // The public handler performs the existing explicit guest claim first.
      // No account-owned server draft is transferred by this continuation.
      if (intent.kind === 'box') this.onSaveToBox(); else this.onSave();
    });
  },
  onDrawLoginClosed() { this._drawSaveLoginIntent = null; },

  // These recovery-only controls intentionally do not claim an expired owner.
  // A new board resolves its own authenticated profile ID before reading a cache.
  dismissDrawLogin() { this._drawSaveLoginIntent = null; this._drawRecoveryLoginPending = false; },

  _checkpointDrawRecovery(allowExpired = false) {
    this._drawRecoveryCheckpoint = false;
    const expiredOwner = allowExpired && this.data.drawSessionExpired && this._patternOwner
      && !storage.get(storage.KEYS.SESSION_ID, '');
    if ((!patternOp.current(this) && !expiredOwner) || this._patternDestroyed || !this._recoveryStorageKey) return false;
    try {
      const payload = this._buildLocalRecoverySnapshot();
      if (!payload || !payload.state) return false;
      // Use the throwing native API: storage.set deliberately swallows full-disk errors.
      this._writeLocalRecoveryPayload(payload);
      this._drawRecoveryCheckpoint = true;
    } catch (error) { this._setLocalRecoveryFeedback({localRecoveryError: error && error.code === 'RECOVERY_CONFLICT' ? '其他画板的备份已保留。请先导出当前作品，再返回恢复并处理原备份。' : '本机备份未保存，请先导出当前作品后再退出。'}); }
    return this._drawRecoveryCheckpoint;
  },

  _showExpiredDrawSession() {
    if (!this._patternOwner || storage.get(storage.KEYS.SESSION_ID, '') || this._patternDestroyed || this._patternVisible === false) return false;
    this._patternSetData({ loading: false, drawSessionExpired: true,
      drawRecoverySaved: this._drawRecoveryCheckpoint === true, drawSessionRecoveryError: '' });
    return true;
  },

  retryExpiredDrawingRecovery() {
    if (!this.data.drawSessionExpired || this._patternDestroyed || this._patternVisible === false) return;
    const saved = this._checkpointDrawRecovery(true);
    this._patternSetData({ drawRecoverySaved: saved, drawSessionRecoveryError: saved ? ''
      : '暂存未成功。当前内容仍保留在此页，返回或重新打开前请确认是否放弃。' });
  },

  resumeExpiredDrawing() {
    if (!this.data.drawSessionExpired || !this.data.drawRecoverySaved || this._patternDestroyed
        || this._patternVisible === false || this._drawRecoveryLoginPending) return;
    this._drawRecoveryLoginPending = true;
    const reopen = () => {
      if (!this._drawRecoveryLoginPending || this._patternDestroyed || this._patternVisible === false || !storage.get(storage.KEYS.SESSION_ID, '')) return;
      this._drawRecoveryLoginPending = false;
      this._setNativeExitGuard(false, () => {
        if (this._patternDestroyed || this._patternVisible === false) return;
        wx.redirectTo({ url: '/pages/draw/draw', fail: () => {
        this._syncNativeExitGuard();
        this._patternSetData({ drawSessionRecoveryError: '画板未重新打开，请重试。已暂存的内容仍保留。' });
        } });
      });
    };
    if (storage.get(storage.KEYS.SESSION_ID, '')) reopen();
    else require('../../utils/login-trigger').showLogin(reopen);
  },

  _startSaveDraft() {
    if (this._draftActionSheet || this._flowBoardSaveBusy) return;
    if (this._protocolPendingFor('draft')) return this._runProtocolSave('draft');
    const context = this._captureDrawSaveContext();
    const editingDraftId = this.data.editingDraftId;
    const editingBoxId = this.data.editingBoxId;
    if (editingDraftId) {
      this._draftActionSheet = true;
      wx.showActionSheet({
        complete: () => { this._draftActionSheet = false; },
        itemList: ['覆盖原草稿', '另存新草稿'],
        success: (res) => {
          if (!this._isDrawSaveContextCurrent(context) || this._patternVisible === false) return;
          if (res.tapIndex === 0) this._saveDraft('', 'overwrite');
          if (res.tapIndex === 1) this._promptNameAndSave('draft', 'new');
        }
      });
      return;
    }
    if (editingBoxId) {
      this._draftActionSheet = true;
      wx.showActionSheet({
        complete: () => { this._draftActionSheet = false; },
        itemList: ['关联当前图纸', '另存新草稿'],
        success: (res) => {
          if (!this._isDrawSaveContextCurrent(context) || this._patternVisible === false) return;
          if (res.tapIndex === 0) this._saveDraft('', 'link-box');
          if (res.tapIndex === 1) this._promptNameAndSave('draft', 'new');
        }
      });
      return;
    }
    this._promptNameAndSave('draft', 'new');
  },

  _promptNameAndSave(type, saveMode) {
    if (this._saveNameDialog || !patternOp.current(this) || this._patternVisible === false) return;
    this._saveNameDialog = true;
    const context = this._captureDrawSaveContext();
    const revision = type === 'revision';
    const updateRevision = revision && saveMode === 'overwrite';
    const title = updateRevision ? '更新修订草稿并预览' : revision ? '另存修订草稿并预览'
      : type === 'box' ? (saveMode === 'copy' ? '另存新图纸，不覆盖原件' : '保存到我的图纸') : '保存草稿';
    const defaultName = updateRevision && this.data.editingName || `拼豆图纸_${Date.now()}`;
    wx.showModal({
      title,
      editable: true,
      placeholderText: revision ? '输入草稿名，预览后可存入我的图纸' : '请输入名称',
      content: '',
      complete: () => { this._saveNameDialog = false; },
      success: (res) => {
        if (!res.confirm || !this._isDrawSaveContextCurrent(context) || this._patternVisible === false) return;
        const input = String((res.content || '')).trim();
        const name = input || defaultName;
        if (type === 'box') this._saveToBox(name, saveMode === 'copy');
        else if (revision) {
          Promise.resolve(this._saveDraft(name, saveMode)).then(id => {
            if (id && context.owner === this._patternOwner && context.generation === (this._drawDocumentGeneration || 0))
              this._openRevisionPreview(id);
          });
        }
        else this._saveDraft(name, saveMode);
      }
    });
  },

  _openRevisionPreview(id) {
    const draftId = saveProtocol.wireId(id);
    if (!draftId || String(this.data.editingDraftId) !== draftId || !patternOp.current(this)
        || this._patternVisible === false || !this._recoverySavedClean || this._hasUnsavedChanges) return;
    const context = this._captureDrawSaveContext();
    require('../../utils/flow-navigation').open('/pages/preview/preview?sourceType=DRAFT&draftId=' + draftId, {
      fail: () => {
        if (this._isDrawSaveContextCurrent(context))
          this._showBoxSaveRecovery('修订草稿已保存，预览未打开。请从我的草稿打开，再点「保存到我的图纸」。');
      }
    });
  },

  _getConfirmedBoxReceipt() {
    return boxReceipt.restore(this._boxSaveReceipt, this._recoveryStorageKey,
      this._boxOwnedSaveId, this._boxSavedPixelBaseline);
  },

  _buildBoxSavePayload(name) {
    const { gridSize, brand, sourceRecordType, editingDraftId, editingHistoryId, editingSourceUrl } = this.data;
    const colorStats = this._buildColorStats();
    const colorPalette = colorStats.map((s, index) => ({
      index, id: s.id, name: s.name, hex: s.hex, r: s.r, g: s.g, b: s.b, count: s.count
    }));
    const { mappedPixelData } = this._buildPersistencePixelData(colorStats, colorPalette);
    return { name, sourceType: sourceRecordType === 'AI' ? 'AI' : 'DRAW', brand: brand || 'MARD',
      colorCount: colorStats.length, gridSize: Math.max(gridSize, this.data.gridRows || gridSize),
      mappedPixelData: JSON.stringify(mappedPixelData), draftId: editingDraftId || null,
      historyId: editingHistoryId || null, taskId: this.data.editingTaskId || null, sourceUrl: editingSourceUrl || '',
      sourceBoxId: this.data.editingSourceBoxId || null };
  },

  _protocolPendingFor(channel) {
    return saveProtocol.restorePending(this._protocolPending && this._protocolPending[channel], this._recoveryStorageKey);
  },

  _setProtocolPending(channel, pending) {
    this._protocolPending = { ...(this._protocolPending || {}), [channel]: pending || null };
    this[channel === 'box' ? '_boxSaveUncertain' : '_draftSaveUncertain'] = !!pending;
    this.setData({ hasProtocolPending: !!(this._protocolPending.box || this._protocolPending.draft) });
  },

  _persistProtocolPending(channel, pending) {
    this._setProtocolPending(channel, pending);
    if (!this._checkpointDrawRecovery()) return false;
    try {
      const stored = recovery.readSlot(this._recoveryStorageKey);
      const value = stored && stored.provenance && stored.provenance.protocolPending;
      const saved = saveProtocol.restorePending(value && value[channel], this._recoveryStorageKey);
      return !!saved && saved.requestId === pending.requestId && saved.bodyText === pending.bodyText;
    } catch (_) { return false; }
  },

  _confirmCloudDrawingOnly(context) {
    if (!context.backgroundLocalOnly) return Promise.resolve(true);
    return new Promise(resolve => wx.showModal({
      title: '云端仅保存拼豆图纸',
      content: '背景照片和位置暂不支持保存到云端；会继续保留在本机备份，预览导出也可使用。是否仅保存拼豆图纸？',
      confirmText: '仅保存图纸',
      success: result => resolve(!!result.confirm && this._isDrawSaveContextCurrent(context)),
      fail: () => resolve(false)
    }));
  },

  onRetryProtocolSave() {
    const channel = this._protocolPendingFor('box') ? 'box' : 'draft';
    if (!this._protocolPendingFor(channel)) return;
    return this._runProtocolSave(channel);
  },

  _saveToBox(name, asCopy = false) {
    if (this.data.editBlocked || this._flowBoardSaveBusy || !patternOp.current(this) || this._patternVisible === false) return;
    if (this._protocolPendingFor('box')) return this._runProtocolSave('box');
    if (this._boxSaveUncertain) { this._showBoxSaveRecovery('旧版保存结果尚未确认。不能生成新请求重发，请先核对我的图纸；画板和备份保留。'); return; }
    if (!this._hasDrawableContent()) { wx.showToast({ title: '画板还没有内容', icon: 'none' }); return; }
    const payload = this._buildBoxSavePayload(name || this.data.editingName || '拼豆图纸');
    if (asCopy) payload.draftId = null;
    const id = asCopy ? null : this._boxOwnedSaveId || this.data.editingBoxId;
    if (id && !saveProtocol.wireId(id)) { this._showBoxSaveRecovery('图纸标识不能精确确认，当前修改保留，请重新打开原件。'); return; }
    if (id) {
      if (!saveProtocol.decimal(this._boxDrawingRevision, true)) {
        this._showBoxSaveRecovery('旧备份缺少绘图版本。当前修改已保留，不能覆盖原件。请保存草稿或到我的图纸核对原件。', true); return;
      }
      payload.id = String(id);
    }
    return this._runProtocolSave('box', payload);
  },

  async _runProtocolSave(channel, payload) {
    if (this.data.editBlocked || this._flowBoardSaveBusy || !patternOp.current(this) || this._patternVisible === false) return;
    const context = this._captureDrawSaveContext();
    // Bind the command's identity to its synchronous canvas snapshot, before any await.
    const submitted = { signature: this._recoveryContentSignature(), revision: this._boxDrawingRevision,
      displayName: payload && payload.name || this.data.editingName || '',
      boxId: this.data.editingBoxId || '', backgroundLocalOnly: !!this.data.backgroundImage };
    context.backgroundLocalOnly = submitted.backgroundLocalOnly;
    const current = () => this._drawSaveOperation === context && this._isDrawSaveContextCurrent(context);
    this._drawSaveOperation = context;
    this._flowBoardSaveBusy = true;
    this.setData({ loading: true, loadingText: '确认保存...' });
    let pending = this._protocolPendingFor(channel);
    let hadUnknown = !!(pending && pending.hadUnknown);
    let sent = false;
    try {
      if (!pending) {
        // Only an explicit manual-revision handoff may detach trusted provenance.
        // A live task/history/AI marker must never disappear through a legacy DTO projection.
        const sourceType = String(this.data.sourceRecordType || '').toUpperCase();
        const matchesSourceBox = payload.sourceBoxId && String(payload.sourceBoxId) === String(this.data.editingSourceBoxId);
        const matchesHistory = payload.sourceHistoryId && String(payload.sourceHistoryId) === String(this.data.editingHistoryId);
        const trustedDraft = channel === 'draft' && (matchesSourceBox && ['AI', 'EDIT', 'DIRECT_IMAGE'].includes(sourceType)
          || matchesHistory && sourceType === 'DIRECT_IMAGE');
        if (!trustedDraft && (this.data.editingTaskId || this.data.editingHistoryId
            || ['AI', 'EDIT', 'TASK', 'HISTORY', 'DIRECT_IMAGE'].includes(sourceType))) {
          throw new Error('此作品仍关联可信来源，请使用来源专用保存流程；当前画板保留，不会转为普通新增。');
        }
        if (channel === 'draft' && !trustedDraft && (this.data.editingSourceUrl || payload.sourceUrl)) {
          const error = new Error(saveProtocol.SOURCE_URL_MESSAGE); error.code = 'SOURCE_URL_NOT_SUPPORTED'; throw error;
        }
        if (this[channel === 'box' ? '_boxSaveUncertain' : '_draftSaveUncertain']) throw new Error('旧保存结果未确认，请先核对原件；不能换键重发。');
        const operation = channel === 'draft' ? (trustedDraft ? 'DRAFT_TRUSTED_CREATE_V1' : 'DRAFT_CREATE_V1') : payload.id ? 'BOX_DRAWING_UPDATE_V2' : 'BOX_CREATE_V1';
        const capability = await this._ownedRequest.get('/save-protocol-capability');
        if (!current()) return;
        if (!saveProtocol.supports(capability, operation)) throw new Error('当前服务尚未开放安全保存。修改已保留，请稍后重试或导出。');
        if (!await this._confirmCloudDrawingOnly(context) || !current()) return;
        const requestId = await saveProtocol.randomRequestId(wx);
        if (!current()) return;
        const cloudPayload = { ...payload }; // Consent above covers this explicit projection.
        delete cloudPayload.backgroundState;
        const body = saveProtocol.command(operation, requestId, cloudPayload, operation === 'BOX_DRAWING_UPDATE_V2' ? submitted.revision : undefined);
        pending = saveProtocol.makePending(operation, body, this._recoveryStorageKey, {
          signature: submitted.signature, displayName: submitted.displayName,
          boxId: submitted.boxId, backgroundLocalOnly: submitted.backgroundLocalOnly
        });
        if (!this._persistProtocolPending(channel, pending)) {
          this._setProtocolPending(channel, null);
          throw new Error('本机请求备份未成功，尚未发送。画板仍保留，请先导出。');
        }
      } else {
        // Recovery always resolves the frozen old command, never the current canvas.
        try {
          const receipt = await this._ownedRequest.get('/save-requests/' + pending.operation + '/' + pending.requestId, undefined, saveProtocol.requestHeaders(pending));
          if (!current()) return;
          const terminal = saveProtocol.validateReceipt(pending, receipt);
          if (terminal) return this._applyProtocolReceipt(channel, pending, terminal);
          throw new Error('查询回执不完整，原保存请求仍保留。');
        } catch (error) {
          const terminal = saveProtocol.validateReceipt(pending, error && error.data);
          if (terminal && current()) return this._applyProtocolReceipt(channel, pending, terminal);
          if (!current()) throw error;
          if (!(error.statusCode === 404 || error.errorKey === 'NOT_FOUND' || (error.data && error.data.errorKey === 'NOT_FOUND'))) throw error;
          // NOT_FOUND is not proof of no write; continue only with the original key/body.
        }
      }
      if (!current() || this._patternVisible === false) return;
      hadUnknown = pending.hadUnknown;
      pending = { ...pending, hadUnknown: true };
      if (!this._persistProtocolPending(channel, pending)) throw new Error('本机请求备份未成功，暂不重发；原请求仍保留。');
      sent = true;
      const result = await this._ownedRequest.post(saveProtocol.OPERATIONS[pending.operation].route, JSON.parse(pending.bodyText), saveProtocol.requestHeaders(pending));
      if (!current()) return;
      const terminal = saveProtocol.validateReceipt(pending, result);
      if (!terminal) throw new Error('保存回执不匹配，结果仍待确认；原请求和画板保留。');
      return this._applyProtocolReceipt(channel, pending, terminal);
    } catch (error) {
      const sameDocument = this._drawSaveOperation === context && this._isDrawSaveContextDocument(context);
      if (!sameDocument) return;
      const terminal = saveProtocol.validateReceipt(pending, error && error.data);
      if (current() && terminal) return this._applyProtocolReceipt(channel, pending, terminal);
      // A 401 on the first dispatch proves only that dispatch did not write.
      // Never clear an earlier UNKNOWN because a subsequent retry was denied.
      if (sent && !hadUnknown && saveProtocol.firstDispatchRefused(error)) this._setProtocolPending(channel, null);
      if (this._showExpiredDrawSession()) {
        const saved = this._checkpointDrawRecovery(true);
        this._patternSetData({ drawRecoverySaved: saved }); return;
      }
      if (!current()) return;
      this._checkpointDrawRecovery();
      const unresolved = this._protocolPendingFor(channel);
      this._showBoxSaveRecovery(unresolved
        ? '保存结果尚未确认，原请求和当前画板均已保留。可点“核对并重试原保存”；继续编辑不会改动原请求。'
        : (error.message || '保存未完成，当前画板保留。'));
    } finally {
      if (this._drawSaveOperation === context) {
        this._drawSaveOperation = null; this._flowBoardSaveBusy = false;
        if (patternOp.current(this)) this.setData({ loading: false });
      }
    }
  },

  _applyProtocolReceipt(channel, pending, terminal) {
    if (!patternOp.current(this) || pending.ownerKey !== this._recoveryStorageKey || !saveProtocol.validateReceipt(pending, terminal)) return;
    this._setProtocolPending(channel, null);
    if (terminal.outcome === 'REJECTED') {
      this._checkpointDrawRecovery();
      const conflict = ['DRAWING_VERSION_CONFLICT', 'DRAWING_NOT_EDITABLE', 'RESOURCE_NOT_AVAILABLE'].includes(terminal.errorKey);
      if (terminal.errorKey === 'PALETTE_MISMATCH') {
        this._showBoxSaveRecovery('色板与图纸不匹配，未保存。画板已保留，请核对品牌和色号后重试。'); return;
      }
      if (terminal.errorKey === 'CAPACITY_FULL') {
        this._showBoxSaveRecovery('图纸或草稿空间已满。请查看我的图纸与草稿，整理空间后再保存。当前画板保留。'); return;
      }
      this._showBoxSaveRecovery(terminal.errorKey === 'SOURCE_URL_NOT_SUPPORTED' ? saveProtocol.SOURCE_URL_MESSAGE : conflict
        ? '图纸版本已变化或原件不可覆盖。当前修改保留，请核对原件或明确另存；不会自动采用新版本覆盖。'
        : '本次保存未完成（' + terminal.errorKey + '）。当前修改保留；再次确认保存会建立新的请求。', conflict && channel === 'box');
      return;
    }
    if (terminal.currentResourceState !== 'AVAILABLE') {
      this._checkpointDrawRecovery();
      this._showBoxSaveRecovery('原请求当时已保存，但该作品目前已删除、过期或状态未确认。不会重新绑定或自动重建，当前修改保留。', channel === 'box');
      return;
    }
    if (!saveProtocol.receiptStillCurrent(terminal)) {
      // Retain a link only, never adopt the newer revision as an edit baseline.
      // A second tap must not silently create a second resource.
      if (channel === 'box') {
        this._boxOwnedSaveId = ''; this._protocolBoxReceipt = null; this._boxSaveReceipt = null;
        this._boxDrawingRevision = null; this._boxSavedPixelBaseline = '';
        this.setData({ editingBoxId: terminal.id });
      } else {
        this._draftWriteToken = null; this.setData({ editingDraftId: terminal.id });
      }
      this._hasUnsavedChanges = true;
      this._showBoxSaveRecovery('原请求当时已保存，但云端版本已变化或无法确认。请先核对原件，当前画板仍保留。', channel === 'box');
      return;
    }
    const body = pending.body;
    if (channel === 'box') {
      this._boxOwnedSaveId = terminal.id;
      this._boxDrawingRevision = terminal.committedDrawingRevision;
      this._boxSavedPixelBaseline = body.drawing.mappedPixelData;
      this._protocolBoxReceipt = { id: terminal.id, revision: terminal.committedDrawingRevision,
        signature: JSON.stringify(body.drawing), ownerKey: this._recoveryStorageKey,
        name: pending.context.displayName };
      // Legacy receipt is for display only; V2 overwrite authority is the displayed revision.
      this._boxSaveReceipt = boxReceipt.confirmed(terminal.id,
        { name: pending.context.displayName, ...body.drawing }, this._recoveryStorageKey);
      this.setData({ editingBoxId: terminal.id, showBoxSaveRecovery: false });
    } else {
      // A first live response can carry its committed snapshot's edit baseline.
      // Lookup/replay receipts only confirm historical creation; never adopt a
      // current token from them. Older services without the token remain safe.
      this._draftWriteToken = terminal.replayed === false
        ? saveProtocol.writeToken(terminal.draftWriteToken) : null;
      this.setData({ editingDraftId: terminal.id, editingBoxId: body.boxId || '',
        editingName: body.name, source: 'draft', showBoxSaveRecovery: false });
    }
    // A successful save confirms the submitted drawing, never edits made while waiting.
    const clean = !pending.context.backgroundLocalOnly && this._markRecoverySaved(terminal.id, pending.context.signature);
    if (!clean) { this._hasUnsavedChanges = true; this._checkpointDrawRecovery(); }
    wx.showToast({ title: pending.context.backgroundLocalOnly ? '图纸已保存，背景仅保留本机'
      : clean ? (pending.operation === 'DRAFT_TRUSTED_CREATE_V1' ? '修订草稿已保存' : '已保存') : '已保存提交时版本，当前修改尚未保存', icon: 'none' });
    if (clean && pending.operation === 'DRAFT_TRUSTED_CREATE_V1') return terminal.id;
  },

  _saveDraft(name, saveMode) {
    if (this._protocolPendingFor('draft')) return this._runProtocolSave('draft');
    if (this.data.editBlocked || this._flowBoardSaveBusy || !patternOp.current(this) || this._patternVisible === false) return;
    if (this._draftSaveUncertain) { this._showBoxSaveRecovery('上次草稿保存结果尚未确认，请先查看草稿箱，暂不重复新增。'); return; }
    this._checkpointDrawRecovery();
    const editingDraftId = this.data.editingDraftId;
    this.setData({ loading: true, loadingText: '保存中...' });
    const { gridSize, brand, backgroundImage, backgroundImageWidth, backgroundImageHeight, backgroundOffsetX, backgroundOffsetY, backgroundScale, locked, editingBoxId } = this.data;
    const colorStats = this._buildColorStats();
    const colorPalette = colorStats.map((s, idx) => ({
      index: idx, id: s.id, name: s.name, hex: s.hex, r: s.r, g: s.g, b: s.b, count: s.count
    }));
    const { gridData, mappedPixelData } = this._buildPersistencePixelData(colorStats, colorPalette);
    const saveSignature = this._recoveryContentSignature();

    // 保存背景图层状态
    const backgroundState = backgroundImage ? {
      backgroundImage,
      backgroundImageWidth,
      backgroundImageHeight,
      backgroundOffsetX,
      backgroundOffsetY,
      backgroundScale,
      locked
    } : null;

    const directHistoryId = this.data.sourceRecordType === 'DIRECT_IMAGE' && !this.data.editingSourceBoxId
      ? saveProtocol.wireId(this.data.editingHistoryId) : null;
    const payload = {
      name: name || this.data.editingName || '拼豆图纸_' + Date.now(),
      sourceType: this.data.editingSourceBoxId || directHistoryId ? 'EDIT' : 'DRAW',
      sourceBoxId: this.data.editingSourceBoxId || null,
      brand: brand || 'MARD',
      colorCount: colorStats.length,
      gridSize: Math.max(gridSize, this.data.gridRows || gridSize),
      mappedPixelData: JSON.stringify(mappedPixelData),
      backgroundState: backgroundState ? JSON.stringify(backgroundState) : null
    };
    const overwriteId = editingDraftId && saveMode === 'overwrite' ? saveProtocol.wireId(editingDraftId) : null;
    const linkedBoxId = editingBoxId && (overwriteId || !editingDraftId && saveMode === 'link-box') ? saveProtocol.wireId(editingBoxId) : null;
    const sourceBoxId = this.data.editingSourceBoxId ? saveProtocol.wireId(this.data.editingSourceBoxId) : null;
    if (editingDraftId && saveMode === 'overwrite' && !overwriteId
        || editingBoxId && (overwriteId || !editingDraftId && saveMode === 'link-box') && !linkedBoxId
        || this.data.editingSourceBoxId && !sourceBoxId) {
      this.setData({ loading: false });
      this._showBoxSaveRecovery('作品标识不能精确确认，当前修改保留，请重新打开原件。'); return Promise.resolve();
    }
    payload.sourceBoxId = sourceBoxId;
    if (overwriteId) {
      payload.id = overwriteId;
      if (linkedBoxId) payload.boxId = linkedBoxId;
      if (!saveProtocol.writeToken(this._draftWriteToken)) {
        this.setData({ loading: false });
        this._showBoxSaveRecovery('草稿缺少保存基线。当前修改和本机备份保留，请先导出或另存，再重新打开已保存草稿继续编辑。'); return Promise.resolve();
      }
      payload.expectedDraftWriteToken = this._draftWriteToken;
    } else if (!editingDraftId && editingBoxId && saveMode === 'link-box') {
      payload.boxId = linkedBoxId;
    }
    if (!payload.id) {
      // The cloud protocol has no background fields. Explicit consent is requested
      // by _runProtocolSave before sending, while the full local canvas stays intact.
      this.setData({ loading: false });
      return this._runProtocolSave('draft', {
        ...payload, sourceHistoryId: directHistoryId,
        sourceUrl: payload.sourceBoxId || directHistoryId ? '' : this.data.editingSourceUrl || ''
      });
    }
    if (backgroundState) {
      this.setData({ loading: false });
      this._showBoxSaveRecovery('该草稿保存入口不支持背景图层，尚未发送。背景与画板保留，请先导出，或另存普通草稿时明确选择仅保存图纸。');
      return Promise.resolve();
    }
    const saveContext = this._captureDrawSaveContext();
    this._drawSaveOperation = saveContext;
    const currentSave = () => this._drawSaveOperation === saveContext && this._isDrawSaveContextCurrent(saveContext);
    this._flowBoardSaveBusy = true;
    this._draftSaveUncertain = !payload.id;
    this._draftSaveAttemptId = !payload.id ? Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) : '';
    if (!this._checkpointDrawRecovery() && !payload.id) {
      this._draftSaveUncertain = false; this._draftSaveAttemptId = ''; this._flowBoardSaveBusy = false; this._drawSaveOperation = null;
      this._showBoxSaveRecovery('本机备份未成功，暂不发送新增草稿。请先预览导出，再重试暂存。'); return Promise.resolve();
    }
    let operation;
    try { operation = this._ownedRequest.post('/draft/save', payload); } catch (error) { operation = Promise.reject(error); }
    return operation.then((savedDraft) => {
      if (!currentSave()) return;
      const draftData = (savedDraft && savedDraft.draft) ? savedDraft.draft : savedDraft;
      const savedId = saveProtocol.wireId(savedDraft && savedDraft.id ? savedDraft.id : (draftData && draftData.id ? draftData.id : null));
      const savedToken = saveProtocol.writeToken(savedDraft && savedDraft.draftWriteToken || draftData && draftData.draftWriteToken);
      if (!savedId || !savedToken) throw new Error('保存回执不完整，结果尚未确认；当前画板和本机备份保留。');
      if (overwriteId && savedId !== overwriteId) throw new Error('草稿更新回执不匹配，请先查看草稿箱。');
      if (draftData && draftData.boxId != null && saveProtocol.wireId(draftData.boxId) !== linkedBoxId)
        throw new Error('草稿关联图纸回执不匹配，当前修改保留。');
      this._draftWriteToken = savedToken;
      this._draftSaveUncertain = false;
      this._draftSaveAttemptId = '';
      this.setData({
        loading: false,
        editingDraftId: savedId || '',
        editingBoxId: linkedBoxId || '',
        editingName: payload.name,
        source: 'draft'
      });
      const clean = this._markRecoverySaved(savedId, saveSignature);
      wx.showToast({ title: !clean ? '已保存提交时版本，当前修改尚未保存' : (saveMode === 'overwrite' ? '已覆盖原草稿' : (saveMode === 'link-box' ? '已关联保存' : '已保存')), icon: 'success' });
      analytics.track('draw_save_result', {
        result: 'success',
        pattern_id: savedId || '',
        pattern_source: 'draw'
      }, { immediate: true });
      analytics.track('draft_save_result', {
        result: 'success',
        pattern_id: savedId || '',
        pattern_source: 'draw'
      });
      showCapacityFullIfNeeded(savedDraft, { type: 'draft' });
      return clean ? savedId : undefined;
    }).catch((err) => {
      if (!currentSave()) {
        if (this._drawSaveOperation === saveContext && !this._patternDestroyed
            && saveContext.owner === this._patternOwner
            && saveContext.generation === (this._drawDocumentGeneration || 0)
            && saveContext.identity === this._drawSaveDocumentIdentity()
            && this._showExpiredDrawSession()) {
          // A definite 401 did not save; keep the other channel's uncertainty.
          if (boxSave.definitiveRejection(err)) { this._draftSaveUncertain = false; this._draftSaveAttemptId = ''; }
          const saved = this._checkpointDrawRecovery(true);
          this._patternSetData({ drawRecoverySaved: saved });
        }
        return;
      }
      if (boxSave.definitiveRejection(err)) { this._draftSaveUncertain = false; this._draftSaveAttemptId = ''; }
      if (this._showExpiredDrawSession()) {
        const saved = this._checkpointDrawRecovery(true);
        this._patternSetData({ drawRecoverySaved: saved }); return;
      }
      this._checkpointDrawRecovery();
      this.setData({ loading: false });
      if (this._draftSaveUncertain) this._showBoxSaveRecovery('上次草稿保存结果尚未确认。当前画板保留，请先查看草稿箱，暂不重复新增。');
      else if (boxSave.full(err)) this._showBoxSaveRecovery(err.message + '。当前画板仍保留，可以预览导出。');
      else showRequestErrorToast(err, '保存失败');
      analytics.track('draw_save_result', {
        result: 'fail',
        fail_reason: 'server_error',
        pattern_source: 'draw'
      }, { immediate: true });
    }).finally(() => {
      if (this._drawSaveOperation === saveContext) {
        this._drawSaveOperation = null;
        this._flowBoardSaveBusy = false;
      }
    });
  },

  _hasDrawableContent() {
    this._ensurePixelStoreFromGrid();
    if (!this._pixelStore) return false;
    const usage = this._pixelStore.getColorUsageMap();
    return usage.size > 0;
  },

  _hasSourceRecord() {
    const { source, sourceRecordType, editingDraftId, editingBoxId, editingHistoryId, editingTaskId } = this.data;
    return !!(
      sourceRecordType ||
      editingDraftId ||
      editingBoxId ||
      editingHistoryId ||
      editingTaskId ||
      (source && source !== 'blank')
    );
  },

  _hasRecoverableCanvasContent() {
    return this._hasDrawableContent() || !!this.data.backgroundImage;
  },

  _shouldKeepLocalRecoveryDraft() {
    if (this._boxSaveUncertain || this._draftSaveUncertain) return true;
    if (this._recoverySavedClean && !this._hasUnsavedChanges) return false;
    return this._hasRecoverableCanvasContent() || (this._hasUnsavedChanges && this._hasSourceRecord());
  },

  _recoveryContentSignature() {
    const snapshot = this._buildLocalRecoverySnapshot();
    return snapshot ? JSON.stringify({ state: snapshot.state, materials: snapshot.materials }) : '';
  },

  _markRecoverySaved(id, signature) {
    if (!id || !signature) return false;
    if (signature !== this._recoveryContentSignature()) {
      // The receipt confirms the earlier snapshot, while newer edits remain
      // unsaved. Persist its confirmed identity before a process interruption.
      this._checkpointDrawRecovery(); return false;
    }
    if (this._boxSaveUncertain || this._draftSaveUncertain) {
      this._checkpointDrawRecovery(); return false;
    }
    this._recoverySavedClean = true;
    this._hasUnsavedChanges = false;
    if (this._localSaveTimer) { clearTimeout(this._localSaveTimer); this._localSaveTimer = null; }
    this._syncNativeExitGuard();
    this._clearLocalRecoveryDraft(signature);
    return true;
  },

  _recoveryStateHasContent(state) {
    if (!state || typeof state !== 'object') return false;
    if (state.backgroundImage) return true;

    const packed = state.pixelSnapshot && state.pixelSnapshot.indicesPacked;
    if (typeof packed === 'string') {
      for (let i = 0; i < packed.length; i++) {
        if (packed.charCodeAt(i) !== 0) return true;
      }
    }

    const indices = state.pixelSnapshot && state.pixelSnapshot.indices;
    if (indices && typeof indices.length === 'number') {
      for (let i = 0; i < indices.length; i++) {
        if (indices[i]) return true;
      }
    }

    if (Array.isArray(state.gridData)) {
      return state.gridData.some((row) => Array.isArray(row) && row.some((cell) => {
        if (cell === null || cell === undefined || cell === '' || cell === -1) return false;
        return true;
      }));
    }

    return false;
  },

  _shouldConfirmExit() {
    if (!this._hasUnsavedChanges) return false;
    if (this._hasRecoverableCanvasContent() || this._hasSourceRecord()) return true;

    this._hasUnsavedChanges = false;
    this._syncNativeExitGuard();
    this._clearLocalRecoveryDraft();
    return false;
  },

  _syncNativeExitGuard() {
    this._setNativeExitGuard(!!this._hasUnsavedChanges && !this.data.editBlocked
      && !this.data.patternAccountInvalid && !this._patternDestroyed);
  },

  _setNativeExitGuard(enabled, afterChange) {
    // This platform hint covers supported page-back actions, not swipes or app exit.
    if (typeof wx.enableAlertBeforeUnload !== 'function' || typeof wx.disableAlertBeforeUnload !== 'function'
        || !!this._nativeExitGuardEnabled === enabled) {
      if (afterChange) afterChange();
      return;
    }
    const previous = !!this._nativeExitGuardEnabled;
    const epoch = this._nativeExitGuardEpoch = (this._nativeExitGuardEpoch || 0) + 1;
    this._nativeExitGuardEnabled = enabled;
    let completed = false;
    const finish = () => { if (!completed) { completed = true; if (afterChange) afterChange(); } };
    const fail = () => { if (epoch === this._nativeExitGuardEpoch) this._nativeExitGuardEnabled = previous; };
    try {
      wx[enabled ? 'enableAlertBeforeUnload' : 'disableAlertBeforeUnload']({
        ...(enabled ? { message: '当前图纸有未保存修改，返回后可能丢失。' } : {}),
        fail,
        complete: finish
      });
    } catch (_) { fail(); finish(); }
  },

  _buildColorStats() {
    this._ensurePixelStoreFromGrid();
    const map = this._pixelStore ? this._pixelStore.getColorUsageMap() : new Map();
    const stats = [];

    map.forEach((count, hex) => {
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      const code = this._getColorCode(hex);
      stats.push({ id: code, name: code, hex, count, r, g, b, materialMatched: !isUnmatchedColorId(code) });
    });

    return stats.sort((a, b) => b.count - a.count || String(a.id).localeCompare(String(b.id)));
  },

  _buildPersistencePixelData(colorStats, colorPalette = null) {
    this._ensurePixelStoreFromGrid();
    const palette = colorPalette || (colorStats || []).map((s, idx) => ({
      index: idx,
      id: s.id,
      name: s.name,
      r: s.r,
      g: s.g,
      b: s.b,
      hex: s.hex,
      count: s.count
    }));
    const colorIndexMap = new Map();
    const names = savedMaterialNames(this._originalColorPalette);
    const mappedByIndex = palette.map((item, index) => {
      const r = Number(item.r ?? 255);
      const g = Number(item.g ?? 255);
      const b = Number(item.b ?? 255);
      const hex = '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
      colorIndexMap.set(hex, index);
      const code = item.id || item.name || item.code || hex.replace('#', '');
      return { id: code, name: names.get(code + '|' + hex) || item.name || code, r, g, b, hex, isExternal: false, materialMatched: !isUnmatchedColorId(code) };
    });
    const createTransparentCell = () => ({ id: 'ERASE', name: 'Transparent', r: 255, g: 255, b: 255, hex: '#FFFFFF', isExternal: true });

    const gridSize = this.data.gridSize;
    const gridRows = this.data.gridRows || gridSize;
    const gridData = Array.from({ length: gridRows }, () => Array(gridSize).fill(-1));
    const mappedPixelData = Array.from({ length: gridRows }, () => Array(gridSize));

    for (let row = 0; row < gridRows; row++) {
      for (let col = 0; col < gridSize; col++) {
        const offset = row * gridSize + col;
        const hex = this._pixelStore ? this._pixelStore.getPixelHexByOffset(offset) : null;
        if (!hex) {
          mappedPixelData[row][col] = createTransparentCell();
          continue;
        }
        const index = colorIndexMap.get(String(hex).toUpperCase());
        if (index == null) {
          mappedPixelData[row][col] = createTransparentCell();
          continue;
        }
        gridData[row][col] = index;
        const cell = mappedByIndex[index];
        const label = this._pixelStore.labelOverrides?.[offset];
        mappedPixelData[row][col] = label && label.id === cell.id && label.hex === cell.hex
          ? { ...cell, name: label.name } : cell;
      }
    }

    return { gridData, mappedPixelData };
  },

  async onExport() {
    if (this._drawExportFlight || this._patternVisible === false || !patternOp.current(this)) return;
    if (!this._hasDrawableContent()) {
      wx.showToast({ title: '画板还没有内容', icon: 'none' });
      return;
    }
    const flight = { owner: this._patternOwner, epoch: this._patternEpoch, signature: this._recoveryContentSignature() };
    this._drawExportFlight = flight;
    const aiGenerated = this.data.sourceRecordType === 'AI';
    let nativeStarted = false;
    const current = () => this._drawExportFlight === flight && patternOp.current(this)
      && (nativeStarted || (this._patternVisible !== false && flight.epoch === this._patternEpoch))
      && flight.owner === this._patternOwner && flight.signature === this._recoveryContentSignature();
    this.setData({ loading: true, loadingText: '生成中...' });
    try {
      const tempFilePath = await this._exportFullBoardTempFilePath(aiGenerated);
      if (!current()) return;
      this.setData({ loading: false });
      if (aiGenerated) {
        await require('../../utils/save-image').saveImage(tempFilePath, current, () => { nativeStarted = true; }, true);
        if (current()) wx.showToast({ title: '已保存到相册', icon: 'success' });
      } else {
        wx.previewImage({ urls: [tempFilePath], current: tempFilePath });
      }
    } catch (err) {
      if (!current()) return;
      diagnostics.error('预览生成失败:', err);
      this.setData({ loading: false });
      wx.showToast({ title: err && err.code === 'PATTERN_CANVAS_LAYOUT_LIMIT' ? '图纸过大，请减小尺寸后重试' : '预览失败，请重试', icon: 'none' });
    } finally {
      if (this._drawExportFlight === flight) {
        this._drawExportFlight = null;
        if (patternOp.current(this)) this.setData({ loading: false });
      }
    }
  },

  _getExportDpr() {
    const baseWidth = Math.max(1, Number(this.data.boardCanvasWidth || this.data.canvasWidth) || 1);
    const baseHeight = Math.max(1, Number(this.data.boardCanvasHeight || this.data.canvasHeight) || 1);
    const systemDpr = Math.max(1, this._dpr || this._getSystemPixelRatio());
    const maxExportSide = EXPORT_MAX_SIDE;
    return Math.max(1, Math.min(systemDpr * this._getInitialQualityScale(), maxExportSide / baseWidth, maxExportSide / baseHeight));
  },

  _getExportBoardLayout() {
    const gridSize = Math.max(1, Number(this.data.gridSize) || 1);
    const gridRows = this.data.gridRows || gridSize;
    const maxCellSize = Math.max(1, Math.floor(EXPORT_MAX_SIDE / (Math.max(gridSize, gridRows) + 2)));
    const cellSize = Math.max(
      EXPORT_MIN_CELL_SIZE,
      Math.min(EXPORT_TARGET_CELL_SIZE, EXPORT_MAX_CELL_SIZE, maxCellSize)
    );
    const canvasSize = cellSize * gridSize;
    const boardInset = cellSize;

    return {
      gridSize,
      gridRows,
      cellSize,
      canvasWidth: canvasSize,
      canvasHeight: cellSize * gridRows,
      boardInset,
      boardCanvasWidth: canvasSize + boardInset * 2,
      boardCanvasHeight: cellSize * gridRows + boardInset * 2
    };
  },

  _exportFullBoardTempFilePath(aiGenerated = false) {
    return new Promise((resolve, reject) => {
      wx.createSelectorQuery()
        .select('#tempCanvas2d')
        .node()
        .exec((res) => {
          let canvas;
          const release = () => { if (canvas) { canvas.width = 1; canvas.height = 1; } };
          try {
            if (!res || !res[0] || !res[0].node) {
              reject(new Error('预览画布未就绪'));
              return;
            }

            this._ensurePixelStoreFromGrid();
            canvas = res[0].node;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              release();
              reject(new Error('预览画布上下文不可用'));
              return;
            }

            const palette = this._buildColorStats();
            const { gridData } = this._buildPersistencePixelData(palette);
            const options = { maxCanvasSize: EXPORT_MAX_SIDE, appName: '拼豆魔法屋', aiGenerated };
            const boardSize = Math.min(EXPORT_MAX_SIDE, Math.max(this.data.gridSize, this.data.gridRows || this.data.gridSize) * 42);
            const layout = drawPatternWithAxes(ctx, gridData, palette, this.data.gridSize, boardSize, options);
            const width = layout.totalWidth, height = layout.totalHeight;
            resize2dCanvas({ canvas, ctx, width, height, dpr: 1 });
            drawPatternWithAxes(ctx, gridData, palette, this.data.gridSize, boardSize, options);

            exportCanvasToTempFilePath(canvas, {
              width,
              height,
              sourceWidth: width,
              sourceHeight: height,
              fileType: 'png',
              quality: 1,
              timeout: 15000
            }).then(value => { release(); resolve(value); }, err => { release(); reject(err); });
          } catch (err) {
            release();
            reject(err);
          }
        });
    });
  },

  _updateUsedColors() {
    let usageMap = this._colorUsageMap;
    if (this._pixelStore) {
      usageMap = this._pixelStore.getColorUsageMap();
      this._colorUsageMap = usageMap;
      this._nonWhiteCount = 0;
      usageMap.forEach((count) => {
        this._nonWhiteCount += count;
      });
    }

    const usedColors = Array.from(usageMap.entries()).map(([hex, count]) => ({
      hex,
      count,
      code: this._getColorCode(hex)
    })).sort((a, b) => b.count - a.count);
    this.setData({ hasUnmatchedColors: usedColors.some(item => isUnmatchedColorId(item.code)),
      canRemoveRim: !!(this._pixelStore && this._pixelStore.rimColors()) });

    // 动态调整颜色栏高度
    const compactHeight = this._getCompactColorbarHeight(usedColors);
    
    // 只在收起状态时更新高度
    if (!this.data.colorbarExpanded) {
      const heightChanged = this.data.colorbarHeight !== compactHeight;
      this.setData({
        usedColors,
        colorbarHeight: compactHeight
      }, () => { if (heightChanged) this._updateCanvasAreaRect(); });
    } else {
      this.setData({ usedColors }, () => this._syncColorbarFeedbackHeight());
    }
  },

  _updateColorRows() {
    const colors = this.data.colors || DEFAULT_COLORS;
    const mid = Math.ceil(colors.length / 2);
    
    // 为每个颜色添加色码
    const colorsWithCode = colors.map(color => ({
      hex: color,
      code: this._getColorCode(color)
    }));
    const currentColor = this.data.currentColor;
    const currentStillExists = currentColor && colors.some(color => String(color).toUpperCase() === String(currentColor).toUpperCase());
    const firstColor = colorsWithCode[0] || null;
    const updates = {
      colorsRow1: colorsWithCode.slice(0, mid),
      colorsRow2: colorsWithCode.slice(mid),
      colorsWithCode
    };

    if (!currentStillExists && firstColor) {
      updates.currentColor = firstColor.hex;
      updates.currentCode = firstColor.code;
    } else if (currentColor) {
      updates.currentCode = this._getColorCode(currentColor);
    }
    
    this.setData(updates, () => {
      const compactHeight = this._getCompactColorbarHeight();
      const targetHeight = this.data.colorbarExpanded ? this._getExpandedColorbarHeight() : compactHeight;
      this._refreshVirtualColors(0, targetHeight);
    });
  },

  _updateAxisLabels() {
    const gridSize = this.data.gridSize;
    const gridRows = this.data.gridRows || gridSize;
    const canvasWidth = this.data.canvasWidth || 0;
    const canvasHeight = this.data.canvasHeight || 0;
    const cellWidth = gridSize > 0 ? canvasWidth / gridSize : 0;
    const cellHeight = gridRows > 0 ? canvasHeight / gridRows : 0;
    const coordinateCellSize = cellWidth || cellHeight || 0;
    const boardInset = coordinateCellSize;
    const boardCanvasWidth = canvasWidth + boardInset * 2;
    const boardCanvasHeight = canvasHeight + boardInset * 2;
    const digitCount = String(Math.max(gridSize, gridRows)).length;
    const coordinateLabelFontSize = Math.max(3, Math.min(
      11,
      coordinateCellSize * 0.48,
      coordinateCellSize / Math.max(1.15, digitCount * 0.68)
    ));

    this.setData({
      coordinateCellSize,
      coordinateLabelFontSize,
      boardInset,
      boardCanvasWidth,
      boardCanvasHeight
    });
  },

  _updateHasPixels() {
    const hasPixels = this._nonWhiteCount > 0;
    if (this._lastHasPixelsValue === hasPixels && this.data.hasPixels === hasPixels) return;
    this._lastHasPixelsValue = hasPixels;
    this.setData({ hasPixels });
  },

  onSetActiveLayer(e) {
    const layer = e.currentTarget.dataset.layer;
    if (layer === 'background' && !this.data.backgroundImage) {
      wx.showToast({ title: '请先上传背景图', icon: 'none' });
      return;
    }
    
    // 选中背景时，自动切换到拖拽工具
    if (layer === 'background') {
      this.setData({ 
        activeLayer: layer,
        tool: 'drag'
      });
    } else {
      this.setData({ activeLayer: layer });
    }
    
    // 显示当前操作层提示
    const layerName = layer === 'canvas' ? '画布层' : '背景图层';
    wx.showToast({ 
      title: `已切换到${layerName}`, 
      icon: 'none',
      duration: 1500
    });
  },

  _refreshVirtualColors(scrollTopPx, containerHeightRpx) {
    if (!this._colorBarManager) return;
    const itemHeightPx = 92 * this._rpxToPx;
    const virtualResult = this._colorBarManager.getVisibleColors(
      this.data.colorsWithCode || [],
      Math.max(0, scrollTopPx || 0),
      Math.max(0, (containerHeightRpx || 0) * this._rpxToPx),
      itemHeightPx,
      8
    );
    this.setData({
      virtualColorsWithCode: virtualResult.visibleColors,
      virtualColorsOffsetTop: virtualResult.offsetTop / this._rpxToPx,
      virtualColorsTotalHeight: virtualResult.totalHeight / this._rpxToPx
    });
  },

  _getColorbarFeedbackHeightPx() {
    return this.data.localRecoveryError || this.data.localRecoveryNotice || this.data.hasUnmatchedColors
      ? this.data.colorbarFeedbackHeightPx : 0;
  },

  _setLocalRecoveryFeedback(patch) {
    this.setData(patch, () => this._syncColorbarFeedbackHeight());
  },

  _syncColorbarFeedbackHeight() {
    if (!patternOp.current(this) || this._patternVisible === false) return;
    const height = this.data.colorbarExpanded ? this._getExpandedColorbarHeight() : this._getCompactColorbarHeight();
    if (height === this.data.colorbarHeight) return;
    this.setData({ colorbarHeight: height }, () => this._updateCanvasAreaRect());
  },

  _getExpandedColorbarHeight() {
    return 700 + Math.ceil(this._getColorbarFeedbackHeightPx() / (Number(this._rpxToPx) || 0.5));
  },

  _getCompactColorbarHeight(usedColors = this.data.usedColors) {
    const hasUsedColors = usedColors && usedColors.length > 0;
    const rpxToPx = Number(this._rpxToPx) || 0.5;
    // Tile touch targets are fixed px; an rpx-only panel clips them on narrow screens.
    const minimumContentPx = hasUsedColors ? 210 : 170;
    const safeBottomPx = Math.max(0, Number(this._colorbarSafeBottomPx) || 0);
    return Math.max(hasUsedColors ? 400 : 340, Math.ceil(minimumContentPx / rpxToPx)) + Math.ceil(safeBottomPx / rpxToPx) + Math.ceil(this._getColorbarFeedbackHeightPx() / rpxToPx);
  },

  _isExpandedColorbarHeight(height) {
    const compactHeight = this._getCompactColorbarHeight();
    return height > (compactHeight + Math.max(this._getExpandedColorbarHeight(), compactHeight)) / 2;
  },

  _openSettingsPanel() {
    if (this._settingsCloseTimer) {
      clearTimeout(this._settingsCloseTimer);
      this._settingsCloseTimer = null;
    }
    this.setData({
      showSettings: true,
      settingsClosing: false
    });
  },

  _closeSettingsPanel() {
    if (!this.data.showSettings && !this.data.settingsClosing) return;
    if (this._settingsCloseTimer) clearTimeout(this._settingsCloseTimer);

    this.setData({
      showSettings: false,
      settingsClosing: true
    });

    this._settingsCloseTimer = setTimeout(() => {
      this._settingsCloseTimer = null;
      this.setData({ settingsClosing: false }, () => {
        if (patternOp.current(this) && this._patternVisible !== false && !this.data.drawLoginVisible && !this.data.showSettings) {
          this._updateCanvasAreaRect();
          this._updateCanvasRect();
          this._drawFullGrid({ skipResolutionSync: true });
        }
      });
    }, 180);
  },

  _closeColorbar() {
    const compactHeight = this._getCompactColorbarHeight();
    this.setData({
      colorbarExpanded: false,
      colorbarHeight: compactHeight
    }, () => {
      this._updateCanvasAreaRect();
      this._refreshVirtualColors(0, compactHeight);
    });
  },

  onToggleSettings() {
    if (this.data.showSettings) {
      this._closeSettingsPanel();
    } else {
      this._openSettingsPanel();
    }
  },

  onCloseSettings() {
    this._closeSettingsPanel();
  },

  onCanvasAreaTap(e) {
    // 如果面板展开，点击画板区域关闭
    if (this.data.colorbarExpanded || this.data.showSettings || this.data.settingsClosing) {
      this.onCloseAllPanels();
      return false;
    }
  },

  onToggleColorbar() {
    const nextExpanded = !this.data.colorbarExpanded;
    const compactHeight = this._getCompactColorbarHeight();
    const nextHeight = nextExpanded ? this._getExpandedColorbarHeight() : compactHeight;
    this.setData({
      colorbarExpanded: nextExpanded,
      colorbarHeight: nextHeight
    }, () => {
      this._updateCanvasAreaRect();
      this._refreshVirtualColors(0, nextHeight);
    });
  },

  // 颜色栏滑动手势
  onColorbarTouchStart(e) {
    this._colorbarTouchStartY = e.touches[0].clientY;
    const compactHeight = this._getCompactColorbarHeight();
    this._colorbarStartHeight = this.data.colorbarExpanded ? this._getExpandedColorbarHeight() : compactHeight;
  },

  onColorbarTouchMove(e) {
    if (!this._colorbarTouchStartY) return;
    
    const currentY = e.touches[0].clientY;
    const deltaY = this._colorbarTouchStartY - currentY; // 向上为正（px）
    
    // 计算新的高度（rpx）
    let newHeight = this._colorbarStartHeight + deltaY / this._rpxToPx;
    
    // 限制高度范围
    const minHeight = this._getCompactColorbarHeight();
    const maxHeight = this._getExpandedColorbarHeight();
    newHeight = Math.max(minHeight, Math.min(maxHeight, newHeight));

    if (this._colorBarManager) {
      this._refreshVirtualColors(
        Math.max(0, newHeight - minHeight) * this._rpxToPx,
        newHeight
      );
    }
    
    // 实时更新高度
    this.setData({ 
      colorbarHeight: newHeight,
      colorbarExpanded: this._isExpandedColorbarHeight(newHeight)
    });
  },

  onColorbarTouchEnd(e) {
    // 松手后，根据当前高度决定最终状态
    const finalExpanded = this._isExpandedColorbarHeight(this.data.colorbarHeight);
    const compactHeight = this._getCompactColorbarHeight();
    this.setData({ 
      colorbarExpanded: finalExpanded,
      colorbarHeight: finalExpanded ? this._getExpandedColorbarHeight() : compactHeight
    }, () => {
      this._updateCanvasAreaRect();
      this._refreshVirtualColors(0, finalExpanded ? this._getExpandedColorbarHeight() : compactHeight);
    });
    
    this._colorbarTouchStartY = null;
    this._colorbarStartHeight = null;
  },

  onExpandedColorsScroll(e) {
    if (!this._colorBarManager) return;

    const scrollTop = e && e.detail ? (e.detail.scrollTop || 0) : 0;
    const containerHeightRpx = this.data.colorbarExpanded ? this._getExpandedColorbarHeight() : this.data.colorbarHeight;
    this._refreshVirtualColors(scrollTop, containerHeightRpx);
  },

  onCloseColorbar() {
    this._closeColorbar();
  },

  onCloseAllPanels() {
    if (this.data.colorbarExpanded) this._closeColorbar();
    if (this.data.showSettings || this.data.settingsClosing) this._closeSettingsPanel();
  },

  stopPropagation() {},

  _clearColorDrag() {
    this._colorDrag = null;
    if (this.data.isDraggingColor || this.data.showReplaceModal || this.data.showColorReplaceModal) {
      this.setData({ isDraggingColor: false, disableColorScroll: false, draggingColor: '',
        draggingColorCode: '', dragTargetColor: '', showReplaceModal: false,
        showColorReplaceModal: false, replaceOptions: [], replaceCount: 0 });
    }
  },

  _isColorDragCurrent(drag) {
    return !!drag && this._colorDrag === drag && this._patternVisible !== false
      && !this.data.editBlocked && !this.data.patternAccountInvalid && this._isDrawSaveContextCurrent(drag.context);
  },

  onLongPressColor(e) {
    const color = e.currentTarget.dataset.color;
    const touch = e.touches && e.touches[0];
    if (!color || !touch || !Number.isFinite(touch.clientX) || !Number.isFinite(touch.clientY)
        || this.data.showReplaceModal || this.data.showColorReplaceModal || this._rimDialog || !this._canEditPalette()) return;
    this._colorDrag = { context: this._captureDrawSaveContext(), touchId: touch.identifier, color };
    wx.vibrateShort({ type: 'medium' });
    const item = this._getColorItemByHex(color);
    this.setData({ isDraggingColor: true, disableColorScroll: true, draggingColor: color,
      draggingColorCode: item ? item.code : '', dragX: touch.clientX, dragY: touch.clientY, dragTargetColor: '' });
  },

  onSelectColor(e) {
    const color = e.currentTarget.dataset.color;
    
    const colorItem = this._getColorItemByHex(color);
    const code = colorItem ? colorItem.code : '';
    
    this.setData({
      currentColor: color,
      currentCode: code
    });
  },

  onColorDragMove(e) {
    const drag = this._colorDrag;
    if (!this.data.isDraggingColor || !this._isColorDragCurrent(drag)) return;
    const touch = (e.touches || []).find(point => point.identifier === drag.touchId);
    if (!touch || !Number.isFinite(touch.clientX) || !Number.isFinite(touch.clientY)) return;
    const x = touch.clientX, y = touch.clientY;
    this.setData({ dragX: x, dragY: y });
    this._getColorAtPosition(x, y, color => {
      if (!this.data.isDraggingColor || !this._isColorDragCurrent(drag)
          || this.data.dragX !== x || this.data.dragY !== y || color === this.data.dragTargetColor) return;
      if (color) wx.vibrateShort({ type: 'light' });
      this.setData({ dragTargetColor: color });
    });
  },

  onColorDragEnd(e) {
    if (!this.data.isDraggingColor) return;
    const drag = this._colorDrag;
    if (!this._isColorDragCurrent(drag) || !e || e.type === 'touchcancel') { this._clearColorDrag(); return; }
    const changed = e.changedTouches || [];
    const touch = changed.find(point => point.identifier === drag.touchId);
    if (!touch && (e.touches || []).some(point => point.identifier === drag.touchId)) return;
    if (!touch || !Number.isFinite(touch.clientX) || !Number.isFinite(touch.clientY)) { this._clearColorDrag(); return; }
    const code = this.data.draggingColorCode;
    this.setData({ isDraggingColor: false, disableColorScroll: false, draggingColor: '', draggingColorCode: '', dragTargetColor: '' });
    // Hover feedback may still describe the preceding move. Hit-test the actual release.
    this._getColorAtPosition(touch.clientX, touch.clientY, color => {
      if (!this._isColorDragCurrent(drag)) return;
      const item = this.data.usedColors.find(c => c.hex === color);
      if (!item || color === drag.color) { this._colorDrag = null; return; }
      this._askColorReplacement(drag, item, code);
    });
  },

  _getColorAtPosition(x, y, callback) {
    const query = wx.createSelectorQuery().in(this);
    query.selectAll('.used-color-item').fields({ rect: true, dataset: true });
    query.select('.used-colors-scroll').boundingClientRect();
    query.exec(res => {
      const contains = rect => rect && x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
      const items = res && Array.isArray(res[0]) ? res[0] : [];
      const hit = res && contains(res[1]) && items.find(contains);
      // Geometry and the swatch color belong to the same rendered node even if the list reorders.
      callback(hit && hit.dataset && hit.dataset.color || '');
    });
  },

  _replaceColorInCanvas(oldColor, newColor) {
    this._saveState();
    
    this._ensurePixelStoreFromGrid();
    const replaceCount = this._pixelStore ? this._pixelStore.replaceColor(oldColor, newColor) : 0;

    if (replaceCount === 0) {
      this._discardPendingState();
      wx.showToast({ title: '没有可替换的色块', icon: 'none' });
      return;
    }
    
    this._rebuildColorStatsFromGrid();
    
    // 重绘画布
    this._drawFullGrid();
    
    // 更新已使用颜色
    this._updateUsedColors();
    this._commitState('replace');
    
    wx.showToast({ 
      title: `已替换 ${replaceCount} 个色块`, 
      icon: 'success',
      duration: 2000
    });
  },

  onChooseReplacement() {
    if (!this._canEditPalette() || this._rimDialog || this.data.isDraggingColor
        || this.data.showReplaceModal || this.data.showColorReplaceModal) return;
    const color = this.data.currentColor;
    const options = this.data.usedColors.filter(item => item.hex !== color)
      .sort((a, b) => a.count - b.count);
    if (!color || !options.length) {
      wx.showToast({ title: '请先在下方色板选择新颜色', icon: 'none' });
      return;
    }
    const signature = this._recoveryContentSignature();
    if (!signature) return;
    this._colorDrag = { context: this._captureDrawSaveContext(), color, signature, picker: true };
    this.setData({ showColorReplaceModal: true, replaceOptions: options, replaceTargetColor: color,
      replaceTargetCode: this._getColorCode(color) || color });
  },

  onReplaceColor(e) {
    const drag = this._colorDrag;
    if (!this.data.showColorReplaceModal || !drag || !drag.picker) return;
    const item = this.data.replaceOptions.find(row => row.hex === e.currentTarget.dataset.color);
    if (item) this._askColorReplacement(drag, item, this.data.replaceTargetCode);
  },

  _askColorReplacement(drag, item, code) {
    if (drag !== this._colorDrag) return;
    if (!this._isColorDragCurrent(drag) || !this._canEditPalette() || !item || item.hex === drag.color) {
      this._clearColorDrag();
      return;
    }
    const signature = this._recoveryContentSignature();
    const count = this._pixelStore && this._pixelStore.getColorUsageMap().get(item.hex);
    if (!signature || (drag.signature && signature !== drag.signature) || !count || count !== item.count) {
      this._clearColorDrag();
      wx.showToast({ title: '画布已变化，请重新选择颜色', icon: 'none' });
      return;
    }
    drag.signature = signature;
    drag.source = item.hex;
    this.setData({ showColorReplaceModal: false, replaceOptions: [], showReplaceModal: true, replaceCount: count,
      replaceSourceColor: item.hex, replaceSourceCode: item.code || item.hex,
      replaceTargetColor: drag.color, replaceTargetCode: code || drag.color });
  },

  onCloseColorReplaceModal() {
    if (this.data.showColorReplaceModal) this._clearColorDrag();
  },

  onConfirmReplaceColor() {
    const drag = this._colorDrag;
    if (!this.data.showReplaceModal || !drag || !drag.source) return;
    const current = this._isColorDragCurrent(drag) && this._canEditPalette()
      && drag.signature && drag.signature === this._recoveryContentSignature();
    this._clearColorDrag();
    if (current) this._replaceColorInCanvas(drag.source, drag.color);
    else wx.showToast({ title: '画布已变化，请重新选择颜色', icon: 'none' });
  },

  onCancelReplaceColor() {
    this._clearColorDrag();
  },

  onBack() {
    if (this._exitDialog || this._patternDestroyed || this._patternVisible === false) return;
    const owner = this._patternOwner;
    const leaveDraw = () => {
      this._setNativeExitGuard(false, () => {
        if (this._patternDestroyed || this._patternVisible === false) return;
        const openMake = () => require('../../utils/flow-navigation').open('/pages/convert/convert', {
          fail: () => this._syncNativeExitGuard()
        });
        if (getCurrentPages().length > 1) wx.navigateBack({ delta: 1, fail: openMake });
        else openMake();
      });
    };
    if (this.data.editBlocked || this.data.patternAccountInvalid) { leaveDraw(); return; }
    if (!this._shouldConfirmExit()) {
      leaveDraw();
      return;
    }
    this._exitDialog = true;
    wx.showModal({
      title: '退出编辑',
      content: '当前图纸有未保存修改，确定退出吗？',
      confirmText: '退出',
      cancelText: '继续编辑',
      complete: () => { this._exitDialog = false; },
      success: (res) => {
        if (res.confirm && (patternOp.current(this) || this.data.drawSessionExpired) && this._patternVisible !== false && owner === this._patternOwner) leaveDraw();
      }
    });
  },

  // ========== 设置面板相关方法 ==========
  
  onToggleSizeDropdown() {
    this.setData({ 
      sizeDropdownOpen: !this.data.sizeDropdownOpen,
      brandDropdownOpen: false,
      paletteDropdownOpen: false
    });
  },

  onToggleBrandDropdown() {
    this.setData({ 
      brandDropdownOpen: !this.data.brandDropdownOpen,
      sizeDropdownOpen: false,
      paletteDropdownOpen: false
    });
  },

  onTogglePaletteDropdown() {
    this.setData({ 
      paletteDropdownOpen: !this.data.paletteDropdownOpen,
      sizeDropdownOpen: false,
      brandDropdownOpen: false
    });
  },

  onSelectPresetSize(e) {
    const rawSize = e.detail != null ? e.detail : e.currentTarget.dataset.size;
    const size = this._clampGridSize(rawSize);
    if (!size) return;

    this.setData({ 
      sizeDropdownOpen: false,
      isPresetSize: true,
      customSize: ''
    });
    
    // 如果尺寸改变，直接应用新尺寸
    if (size !== this.data.gridSize || size !== (this.data.gridRows || this.data.gridSize)) {
      this._saveState();
      this._applyGridSize(size, true);
    }
  },

  onCustomSizeInput(e) {
    const value = e.detail.value;
    this.setData({ customSize: value });
  },

  onDrawSizeSelectOpen() {
    this.selectComponent('#drawBrandSelect')?.close();
    this.selectComponent('#drawPaletteSelect')?.close();
    this.setData({ brandDropdownOpen: false, paletteDropdownOpen: false });
  },

  onCustomSizeConfirm(e) {
    const rawValue = this.data.customSize;
    const parsed = parseInt(rawValue, 10);
    
    if (Number.isNaN(parsed)) {
      wx.showToast({ 
        title: `请输入${MIN_GRID_SIZE}-${MAX_GRID_SIZE}之间的数字`, 
        icon: 'none' 
      });
      return;
    }

    const value = this._clampGridSize(parsed);
    if (value !== parsed) {
      wx.showToast({ title: SIZE_LIMIT_TIP, icon: 'none' });
    }
    
    // 标记为自定义尺寸
    this.setData({ isPresetSize: false, customSize: String(value) });
    
    // 直接应用自定义尺寸
    if (value !== this.data.gridSize || value !== (this.data.gridRows || this.data.gridSize)) {
      this._saveState();
      this._applyGridSize(value, true);
    }
  },

  async onSelectBrand(e) {
    const brand = e.detail != null ? e.detail : e.currentTarget.dataset.brand;
    if (!brand || brand === this.data.brand || this._brandSwitchBusy) return;
    if (this._hasDrawableContent()) {
      wx.showToast({ title: '已有作品请保持原品牌，新建画布后可切换', icon: 'none' }); return;
    }
    const owner = this._patternOwner, epoch = this._beginPaletteLoad();
    // Fetch into an isolated view of the palette. The live board keeps its
    // previous brand/codes until the complete replacement is ready.
    const stage = Object.create(this);
    stage.data = { ...this.data, brand, selectedKitId: null, selectedKitName: '' };
    stage._hexCodeMap = {}; stage._originalColorPalette = []; stage._editSourceColorCount = 0;
    stage._patternOwner = owner; stage._canvasRenderer = null;
    stage.setData = patch => Object.assign(stage.data, patch);
    stage._updateColorRows = stage._updateUsedColors = stage._drawFullGrid = () => {};
    stage._paletteLoadCurrent = value => value === stage._paletteLoadEpoch && this._paletteLoadEpoch === epoch
      && owner === this._patternOwner && patternOp.current(this);
    this._brandSwitchBusy = true; this.setData({ brandDropdownOpen: false });
    try {
      const loaded = await stage.loadPaletteColors(brand);
      if (!loaded || !patternOp.current(this) || owner !== this._patternOwner || this._paletteLoadEpoch !== epoch) return;
      if (this._hasDrawableContent()) {
        wx.showToast({ title: '已开始绘制，保留原品牌；清空画布后可切换', icon: 'none' }); return;
      }
      this._hexCodeMap = stage._hexCodeMap; this._originalColorPalette = [];
      this._currentBrandId = stage._currentBrandId;
      const update = { brand };
      ['selectedKitId','selectedKitName','kitList','colors','colorsWithCode','currentColor','currentCode'].forEach(key => { update[key] = stage.data[key]; });
      this.setData(update); this._updateColorRows(); this._updateUsedColors(); this._drawFullGrid();
    } finally { this._brandSwitchBusy = false; }
  },

  onDrawBrandSelectOpen() {
    this.selectComponent('#drawSizeSelect')?.close();
    this.selectComponent('#drawPaletteSelect')?.close();
    this.setData({ sizeDropdownOpen: false, paletteDropdownOpen: false });
  },

  onDrawPaletteSelectOpen() {
    this.selectComponent('#drawSizeSelect')?.close();
    this.selectComponent('#drawBrandSelect')?.close();
    this.setData({ sizeDropdownOpen: false, brandDropdownOpen: false });
  },

  // ========== 工具栏相关方法 ==========
  
  onSelectTool(e) {
    const tool = e.currentTarget.dataset.tool;
    
    // 如果在背景图层，只允许拖拽工具
    if (this.data.activeLayer === 'background' && tool !== 'drag') {
      wx.showToast({ title: '背景图层只能使用拖拽工具', icon: 'none' });
      return;
    }
    
    this.setData({ tool: tool });
    analytics.track('draw_tool_use', {
      tool_name: tool,
      canvas_size: this.data.gridSize
    });
    
    // 切换到非画笔工具时，关闭对称功能
    if (tool !== 'pen' && this.data.symmetry) {
      this.setData({ symmetry: false });
    }
  },

  onToggleSymmetry() {
    // 只有画笔工具且在画布图层才能使用对称
    if (this.data.tool !== 'pen') {
      wx.showToast({ title: '对称功能仅在画笔工具下可用', icon: 'none' });
      return;
    }
    
    if (this.data.activeLayer === 'background') {
      wx.showToast({ title: '背景图层不支持对称', icon: 'none' });
      return;
    }
    
    this.setData({ symmetry: !this.data.symmetry });
  },

  onToggleMirror() {
    // 锁定模式：画布和背景一起镜像
    if (this.data.locked && this.data.backgroundImage) {
      if (!this.data.hasPixels) {
        wx.showToast({ title: '画布无笔迹时不可镜像', icon: 'none' });
        return;
      }
      
      this._saveState();
      
      this._ensurePixelStoreFromGrid();
      if (this._pixelStore) {
        this._pixelStore.mirrorHorizontal();
        if (this._canvasRenderer) this._canvasRenderer.invalidatePixelLayer();
      }
      this._drawFullGrid();
      this._updateUsedColors();
      this._updateHasPixels();
      
      // 背景也一起镜像
      this.setData({ 
        mirror: !this.data.mirror,
        backgroundMirror: !this.data.backgroundMirror
      }, () => {
        this._commitState('mirror');
      });

      wx.showToast({ title: '画布和背景已一起镜像', icon: 'success', duration: 1500 });
      return;
    }
    
    // 画布图层：需要有笔迹才能镜像
    if (this.data.activeLayer === 'canvas' && !this.data.hasPixels) {
      wx.showToast({ title: '画布无笔迹时不可镜像', icon: 'none' });
      return;
    }
    
    // 背景图层：需要有背景图才能镜像
    if (this.data.activeLayer === 'background' && !this.data.backgroundImage) {
      wx.showToast({ title: '无背景图时不可镜像', icon: 'none' });
      return;
    }
    
    this._saveState();
    
    if (this.data.activeLayer === 'canvas') {
      this._ensurePixelStoreFromGrid();
      if (this._pixelStore) {
        this._pixelStore.mirrorHorizontal();
        if (this._canvasRenderer) this._canvasRenderer.invalidatePixelLayer();
      }
      this._drawFullGrid();
      this._updateUsedColors();
      this._updateHasPixels();
      
      this.setData({ mirror: !this.data.mirror }, () => {
        this._commitState('mirror');
      });
    } else {
      // 背景图层镜像：翻转背景图
      this.setData({ backgroundMirror: !this.data.backgroundMirror }, () => {
        this._commitState('mirror');
      });
    }
  },

  onToggleLock() {
    if (!this.data.backgroundImage) {
      wx.showToast({ title: '无背景图时不可锁定', icon: 'none' });
      return;
    }
    
    const willLock = !this.data.locked;

    if (willLock) {
      // 锁定时同步背景与画布的 scale 和偏移，避免初始比例偏差导致联合缩放时不同步
      this.setData({
        locked: true,
        backgroundScale: this.data.canvasScale,
        backgroundOffsetX: this.data.canvasOffsetX,
        backgroundOffsetY: this.data.canvasOffsetY
      });
    } else {
      this.setData({ locked: false });
    }
    
    const lockStatus = willLock ? '已锁定' : '已解锁';
    wx.showToast({ 
      title: lockStatus, 
      icon: 'none',
      duration: 1500
    });
  },

  // ========== 背景图吸色功能 ==========
  
  _pickColorFromBackground(clientX, clientY) {
    const query = wx.createSelectorQuery();
    query.select('.background-image').boundingClientRect();
    query.exec((res) => {
      if (!res || !res[0]) {
        wx.showToast({ title: '无法获取背景图', icon: 'none' });
        return;
      }
      
      const rect = res[0];
      const relativeX = clientX - rect.left;
      const relativeY = clientY - rect.top;
      if (relativeX < 0 || relativeX > rect.width || relativeY < 0 || relativeY > rect.height) return;

      const canvasX = relativeX / rect.width * this.data.canvasWidth;
      const canvasY = relativeY / rect.height * this.data.canvasHeight;
      const imagePoint = this._canvasPointToBackgroundImagePoint(canvasX, canvasY);
      if (!imagePoint) return;
      
      this._getBackgroundPixelColorCanvas2D(imagePoint.xRatio, imagePoint.yRatio);
    });
  },

  _getBackgroundPixelColorCanvas2D(xRatio, yRatio) {
    // 创建临时 Canvas 2D 来读取背景图
    wx.createSelectorQuery()
      .select('#tempCanvas2d')
      .node()
      .exec((res) => {
        if (!res || !res[0]) {
          // 如果 Canvas 2D 不可用，使用颜色匹配估算
          this._estimateBackgroundColor();
          return;
        }
        
        const canvas = res[0].node;
        const ctx = canvas.getContext('2d');
        const dpr = wx.getSystemInfoSync().pixelRatio || 1;
        
        // 设置 Canvas 尺寸
        const size = 100;
        canvas.width = size * dpr;
        canvas.height = size * dpr;
        ctx.scale(dpr, dpr);
        
        // 创建图片对象
        const img = canvas.createImage();
        img.onload = () => {
          // 绘制图片
          ctx.drawImage(img, 0, 0, size, size);
          
          // 读取像素
          const x = Math.floor(xRatio * size);
          const y = Math.floor(yRatio * size);
          
          try {
            const imageData = ctx.getImageData(x, y, 1, 1);
            const data = imageData.data;
            const r = data[0];
            const g = data[1];
            const b = data[2];
            
            // 转换为 Hex
            const pickedColor = '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
            
            // 匹配相近色
            const nearestColor = this._findNearestColor(pickedColor);
            const colorItem = this._getColorItemByHex(nearestColor);
            this.setData({
              currentColor: nearestColor,
              currentCode: colorItem ? colorItem.code : this.data.currentCode,
              tool: 'pen'
            });
            
            wx.vibrateShort({ type: 'light' });
            wx.showToast({ title: '已从背景图选取颜色', icon: 'success', duration: 1000 });
          } catch (err) {
            diagnostics.error('读取像素失败:', err);
            this._estimateBackgroundColor();
          }
        };
        
        img.onerror = () => {
          diagnostics.error('图片加载失败');
          this._estimateBackgroundColor();
        };
        
        img.src = this.data.backgroundImage;
      });
  },

  _estimateBackgroundColor() {
    // 如果无法读取背景图像素，从当前颜色栏中选择一个颜色
    const colors = this.data.colors;
    if (colors && colors.length > 0) {
      // 选择一个中间的颜色
      const midIndex = Math.floor(colors.length / 2);
      const color = colors[midIndex];
      const colorItem = this._getColorItemByHex(color);
      this.setData({
        currentColor: color,
        currentCode: colorItem ? colorItem.code : this.data.currentCode,
        tool: 'pen'
      });
      
      wx.vibrateShort({ type: 'light' });
      wx.showToast({ title: '已选取颜色', icon: 'success', duration: 1000 });
    }
  },

  _findNearestColor(targetColor) {
    const colorRgbList = this._getColorRgbList();
    if (!colorRgbList.length) return '#FF6B35';
    
    let minDistance = Infinity;
    let nearestColor = colorRgbList[0].color;
    
    const targetRGB = this._hexToRGB(targetColor);
    if (!targetRGB) return nearestColor;
    
    colorRgbList.forEach(({ color, rgb }) => {
      const dr = rgb.r - targetRGB.r;
      const dg = rgb.g - targetRGB.g;
      const db = rgb.b - targetRGB.b;
      const distance = dr * dr + dg * dg + db * db;
      
      if (distance < minDistance) {
        minDistance = distance;
        nearestColor = color;
      }
    });
    
    return nearestColor;
  },

  _hexToRGB(hex) {
    if (!hex || typeof hex !== 'string') return null;
    // 移除 # 号
    const cleanHex = hex.replace('#', '');
    if (cleanHex.length < 6) return null;
    const r = parseInt(cleanHex.slice(0, 2), 16);
    const g = parseInt(cleanHex.slice(2, 4), 16);
    const b = parseInt(cleanHex.slice(4, 6), 16);
    if ([r, g, b].some(Number.isNaN)) return null;
    return { r, g, b };
  }
}, { allowGuestClaim: page => page.data.source === 'blank' && !page.data.storageKey && !page.data.editingDraftId && !page.data.editingBoxId && !page.data.editingHistoryId && !page.data.editingTaskId,
  onGuestClaim: page => {
    page._claimedGuestRecovery = recovery.GUEST_KEY;
    page._recoveryRestoreRequested = false; page._loadScopedRecoveryKey();
  } }));
