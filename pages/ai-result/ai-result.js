const request = require('../../utils/request');
const { wireId } = require('../../utils/save-protocol');
const { ensureProfileComplete } = require('../../utils/profile-guard');
const { drawPatternWithAxes } = require('../../utils/pattern-canvas');
const storage = require('../../utils/storage');
const { waitCanvas2dReady } = require('../../utils/canvas2d/controller');
const { renderResult, experienceEffectLayout, renderExperienceEffect } = require('../../utils/canvas2d/renderers/resultRenderer');
const colorMatcher = require('../../utils/color-matcher');
const { patternBoardSize } = require('../../utils/canvas2d/size-strategies');
const { getWatermarkConfig } = require('../../utils/watermark-helper');
const { showCapacityFullIfNeeded, showRequestErrorToast } = require('../../utils/capacity-toast');

Page(require('../../mixins/temp-beta-result')({
  data: {
    taskId: '',
    aiImageUrl: '',
    aiStyleTag: 'AI',
    originalImageUrl: '',
    displayOriginalUrl: '',
    resultImageUrl: '',
    colorNumberImageUrl: '',
    sizeMode: 'default',
    gridSize: 48,
    gridWidth: 48,
    gridHeight: 48,
    refinedBeta: false,
    colorCount: 0,
    brand: 'MARD',
    mirror: false,
    mappedPixelData: null,
    colorList: [],
    gridData: [],
    colorPalette: [],
    totalBeads: 0,
    isGenerating: false,
    showNamingModal: false,
    patternName: '',

    statusBarHeight: 0,
    navBarHeight: 0,
    menuButtonInfo: null,

    activeImageTab: 0,

    mirroredAiImageUrl: '',

    isSaved: false,
    historyId: null,
    boxId: null,
    savingToAlbum: false,

    showCanvas: true,
    qualityGate: null,
    sourceQualityLevel: '',
    recommendedAction: '',
    qualityReasons: [],
    qualityNoticeVisible: false,
    qualityNoticeText: '',
  },

  onLoad(options) {
    this.initSystemInfo();

    const taskId = options.taskId || '';
    const historyId = wireId(options.historyId);
    const sizeMode = options.sizeMode || 'default';
    const brand = options.brand || 'MARD';
    const mirror = options.mirror === '1';
    const aiImageUrl = decodeURIComponent(options.aiImageUrl || '');
    const originalImageUrl = decodeURIComponent(options.originalImageUrl || '');
    const displayOriginalUrl = this.resolveDisplayOriginalUrl(originalImageUrl, aiImageUrl);

    const aiStyleTag = options.aiStyle ? decodeURIComponent(options.aiStyle) : 'AI';
    this.setData({ taskId, historyId, sizeMode, brand, mirror, aiImageUrl, originalImageUrl, displayOriginalUrl, aiStyleTag });

    // 1. 优先从 globalData 读取（generating 页面预加载）
    const resultToken = options.resultToken || '';
    if (resultToken && this.loadPreparedResult(resultToken, { taskId, historyId, aiImageUrl, originalImageUrl, sizeMode, brand, mirror })) {
      return;
    }

    // 2. 兜底：查询任务状态
    if (taskId) {
      this.loadFromTask(taskId);
    } else {
      wx.showToast({ title: '参数缺失', icon: 'none' });
      this.setData({ isGenerating: false });
    }
  },

  loadPreparedResult(resultToken, meta) {
    if (!require('../../utils/pattern-operation').currentHandoff(resultToken)) return false;
    const app = getApp();
    const map = app && app.globalData ? (app.globalData.resultDataMap || {}) : {};
    const prepared = map[resultToken];

    if (!prepared || !prepared.mappedPixelData || !prepared.mappedPixelData.length) {
      return false;
    }

    const mappedGridHeight = prepared.mappedPixelData.length;
    const mappedGridWidth = (prepared.mappedPixelData[0] && prepared.mappedPixelData[0].length) || 0;
    const gridWidth = Number(prepared.gridWidth || mappedGridWidth || 0);
    const gridHeight = Number(prepared.gridHeight || mappedGridHeight || 0);
    const gridSize = Math.max(Number(prepared.gridSize || 0), gridWidth, gridHeight, 48);

    this.setData({
      taskId: prepared.taskId || meta.taskId,
      historyId: wireId(prepared.historyId || meta.historyId),
      aiImageUrl: prepared.aiImageUrl || meta.aiImageUrl,
      aiStyleTag: prepared.aiStyle || prepared.style || meta.aiStyle || 'AI',
      originalImageUrl: prepared.originalImageUrl || meta.originalImageUrl || '',
      displayOriginalUrl: this.resolveDisplayOriginalUrl(prepared.originalImageUrl || meta.originalImageUrl, prepared.aiImageUrl || meta.aiImageUrl),
      sizeMode: prepared.sizeMode || meta.sizeMode,
      gridSize,
      gridWidth: gridWidth || gridSize,
      gridHeight: gridHeight || gridSize,
      refinedBeta: prepared.sizePreset === 'refined_beta_v1',
      brand: prepared.brand || meta.brand,
      colorCount: prepared.colorCount || 0,
      mirror: prepared.mirror !== undefined ? prepared.mirror : meta.mirror,
      isGenerating: true
    });
    this.applyQualityMeta(prepared);

    this.renderFromMappedData(prepared.mappedPixelData, gridSize);

    delete map[resultToken];
    return true;
  },

  async loadFromTask(taskId) {
    this.setData({ isGenerating: true });
    try {
      const data = await request.get(`/ai/task/${taskId}`);
      const taskData = data && data.data ? data.data : data;

      if (!taskData || taskData.status !== 'SUCCESS') {
        wx.showToast({ title: '任务未完成', icon: 'none' });
        this.setData({ isGenerating: false });
        return;
      }

      const mappedPixelData = taskData.mappedPixelData || [];
      const gridWidth = Number(taskData.finalGridWidth || 0);
      const gridHeight = Number(taskData.finalGridHeight || 0);
      const gridSize = Math.max(gridWidth, gridHeight, 48);
      const historyId = wireId(taskData.historyId);
      const aiImageUrl = taskData.aiImageUrl || '';
      const aiStyleTag = taskData.aiStyle || taskData.style || 'AI';
      const originalImageUrl = taskData.originalImageUrl || taskData.imageUrl || taskData.sourceUrl || taskData.inputImageUrl || '';

      this.setData({
        taskId,
        historyId,
        aiImageUrl,
        aiStyleTag,
        originalImageUrl,
        displayOriginalUrl: this.resolveDisplayOriginalUrl(originalImageUrl, aiImageUrl),
        sizeMode: taskData.sizeMode || 'default',
        gridSize,
        gridWidth: gridWidth || gridSize,
        gridHeight: gridHeight || gridSize,
        refinedBeta: taskData.sizePreset === 'refined_beta_v1',
        brand: taskData.brand || 'MARD',
        colorCount: taskData.colorCount || 0,
        mirror: !!(taskData.mirror),
      });
      this.applyQualityMeta(taskData);

      if (mappedPixelData.length) {
        this.renderFromMappedData(mappedPixelData, gridSize);
      } else {
        wx.showToast({ title: '数据尚未就绪，请稍后重试', icon: 'none' });
        this.setData({ isGenerating: false });
      }
    } catch (err) {
      console.error('[ai-result] 加载任务失败');
      wx.showToast({ title: '加载失败', icon: 'none' });
      this.setData({ isGenerating: false });
    }
  },

  getQualityMeta(source) {
    const safeSource = source || {};
    const processMeta = safeSource.processMeta || {};
    const qualityGate = safeSource.qualityGate || processMeta.qualityGate || null;
    const sourceQualityLevel = safeSource.sourceQualityLevel
      || processMeta.sourceQualityLevel
      || (qualityGate && qualityGate.level)
      || '';
    const recommendedAction = safeSource.recommendedAction
      || processMeta.recommendedAction
      || (qualityGate && qualityGate.recommendedAction)
      || '';
    const qualityReasons = Array.isArray(safeSource.qualityReasons)
      ? safeSource.qualityReasons
      : (qualityGate && Array.isArray(qualityGate.reasons) ? qualityGate.reasons : []);

    return {
      qualityGate,
      sourceQualityLevel,
      recommendedAction,
      qualityReasons
    };
  },

  buildQualityNotice(meta) {
    const level = String(meta.sourceQualityLevel || '').toUpperCase();
    const action = String(meta.recommendedAction || '').toUpperCase();

    if (level === 'LOW_QUALITY' || action === 'REVIEW_OR_LIMITED_RETRY') {
      return {
        visible: true,
        text: '\u8fd9\u5f20\u539f\u56fe\u7ec6\u8282\u8f83\u590d\u6742\uff0c\u6210\u54c1\u53ef\u80fd\u6709\u6742\u8272\uff0c\u5236\u4f5c\u524d\u5148\u770b\u6548\u679c\u56fe\u548c\u8272\u53f7\u56fe\u3002'
      };
    }

    if (level === 'CAUTION' || action === 'SHOW_WITH_CAUTION') {
      return {
        visible: true,
        text: '\u5df2\u5b8c\u6210\u751f\u6210\uff0c\u7ec6\u8282\u8868\u73b0\u53ef\u80fd\u4f1a\u53d7\u539f\u56fe\u590d\u6742\u5ea6\u5f71\u54cd\u3002'
      };
    }

    return { visible: false, text: '' };
  },

  applyQualityMeta(source) {
    const meta = this.getQualityMeta(source);
    const notice = this.buildQualityNotice(meta);

    this.setData({
      qualityGate: meta.qualityGate,
      sourceQualityLevel: meta.sourceQualityLevel,
      recommendedAction: meta.recommendedAction,
      qualityReasons: meta.qualityReasons,
      qualityNoticeVisible: notice.visible,
      qualityNoticeText: notice.text
    });
  },

  async renderFromMappedData(mappedPixelData, gridSize, isCurrent = () => true) {
    try {
      const gridHeight = mappedPixelData.length;
      const gridWidth = (mappedPixelData[0] && mappedPixelData[0].length) || 0;
      if (this.data.tempAiBeta && (!gridWidth || gridWidth > 200 || gridHeight > 200
          || mappedPixelData.some(row => !Array.isArray(row) || row.length !== gridWidth))) throw new Error('图纸尺寸异常');
      // Legacy professional routes keep their historical 48-cell minimum.  The
      // beta experience preserves the server-selected dimensions.
      const minimumGridSize = this.data.tempAiBeta && this.data.experiencePatternReady ? 0 : 48;
      const effectiveGridSize = Math.max(Number(gridSize || 0), gridWidth, gridHeight, minimumGridSize);
      const colorList = colorMatcher.calcColorStats(mappedPixelData);
      const gridData = mappedPixelData.map(row => row.map(cell => (cell && cell.isExternal) ? -1 : cell.id));
      const colorPalette = colorList.map(s => ({ id: s.id, name: s.name, hex: s.hex, r: s.r, g: s.g, b: s.b }));
      const totalBeads = colorList.reduce((sum, item) => sum + (item.count || 0), 0);

      const { patternUrl, resultUrl } = await this._renderImages(mappedPixelData, gridData, colorPalette, effectiveGridSize, isCurrent);

      if (!isCurrent()) return;
      if (this.data.tempAiBeta && (!patternUrl || !resultUrl)) {
        this.setData({ isGenerating: false, showCanvas: false });
        return false;
      }

      // The native template renders exported images and color totals. Keep the
      // full Beta cells in the logic layer instead of sending a >1 MiB grid to it.
      if (this.data.tempAiBeta) this._betaMappedPixelData = mappedPixelData;
      this.setData({
        mappedPixelData: this.data.tempAiBeta ? null : mappedPixelData,
        ...(this.data.tempAiBeta ? { patternGridWidth: gridWidth, patternGridHeight: gridHeight } : {}),
        gridSize: effectiveGridSize,
        gridWidth: gridWidth || effectiveGridSize,
        gridHeight: gridHeight || effectiveGridSize,
        colorList,
        colorPalette,
        gridData,
        totalBeads,
        colorCount: colorList.length,
        resultImageUrl: resultUrl,
        colorNumberImageUrl: patternUrl,
        isGenerating: false,
        showCanvas: false
      });

      this.ensureMirroredAiImageUrl();
      return true;
    } catch (error) {
      if (!isCurrent()) return;
      console.error('[ai-result] 渲染失败');
      wx.showToast({ title: '图片渲染失败', icon: 'none' });
      this.setData({ isGenerating: false });
      return false;
    }
  },

  initSystemInfo() {
    const systemInfo = wx.getSystemInfoSync();
    const menuButtonInfo = wx.getMenuButtonBoundingClientRect();
    const navBarHeight = menuButtonInfo.bottom + 8;
    this.setData({
      statusBarHeight: systemInfo.statusBarHeight,
      navBarHeight: navBarHeight,
      menuButtonInfo: menuButtonInfo
    });
  },

  onImageTabChange(e) {
    const index = e.currentTarget.dataset.index;
    this.setData({ activeImageTab: index });
  },

  resolveDisplayOriginalUrl(originalImageUrl, aiImageUrl) {
    return originalImageUrl || '';
  },

  getDisplayOriginalUrl() {
    return this.resolveDisplayOriginalUrl(this.data.originalImageUrl, this.data.aiImageUrl);
  },

  getSourceUrlForExport() {
    const displayOriginalUrl = this.getDisplayOriginalUrl();
    return (this.data.mirror && this.data.mirroredAiImageUrl) ? this.data.mirroredAiImageUrl : displayOriginalUrl;
  },

  ensureMirroredAiImageUrl() {
    const displayOriginalUrl = this.getDisplayOriginalUrl();
    const { mirror } = this.data;
    if (!mirror || !displayOriginalUrl) return;
    if (this.data.mirroredAiImageUrl) return;

    if (/^https?:\/\//i.test(displayOriginalUrl)) {
      const mirrored = displayOriginalUrl + (displayOriginalUrl.includes('?') ? '&' : '?') + 'imageMogr2/flip/horizontal';
      this.setData({ mirroredAiImageUrl: mirrored });
    }
  },

  async _renderImages(mappedPixelData, gridData, colorPalette, gridSize, isCurrent = () => true) {
    // Hide/show can re-authorize a task while its previous native export is
    // still running. Both renders share canvas components: an old completion
    // must finish its clear/1x1 cleanup before a new document draws on them.
    const previous = this._aiImageRender;
    const pending = (previous ? previous.catch(() => {}) : Promise.resolve()).then(async () => {
      if (!isCurrent()) return { patternUrl: '', resultUrl: '' };
      const actualRows = mappedPixelData.length;
      const actualCols = mappedPixelData.length > 0 ? mappedPixelData[0].length : 0;
      const resultUrl = await this._exportResultImage(mappedPixelData, actualRows, actualCols, isCurrent);
      if (!isCurrent() || !resultUrl) return { patternUrl: '', resultUrl };
      const patternUrl = await this._exportPatternImage(gridData, colorPalette, gridSize, isCurrent);
      return { patternUrl, resultUrl };
    });
    this._aiImageRender = pending;
    try { return await pending; }
    finally { if (this._aiImageRender === pending) this._aiImageRender = null; }
  },

  async _exportResultImage(mappedPixelData, actualRows, actualCols, isCurrent = () => true) {
    const canvasSize = 1024;

    return waitCanvas2dReady(this, 'resultCanvas2dComp', {
      label: 'result-export',
      maxCompRetry: 15,
      maxCtxRetry: 20
    }).then(({ comp, ctx }) => {
      if (!isCurrent()) return '';
      const experience = this.data.tempAiBeta && this.data.experiencePatternReady;
      const layout = experience ? experienceEffectLayout(actualRows, actualCols) : null;
      const outputWidth = layout ? layout.width : canvasSize;
      const outputHeight = layout ? layout.height : canvasSize;
      if (typeof comp.resizeWithDpr === 'function') comp.resizeWithDpr(outputWidth, outputHeight, 1);
      else if (typeof comp.resizeSync === 'function') comp.resizeSync(outputWidth, outputHeight);
      if (experience) {
        renderExperienceEffect(ctx, { mappedPixelData }, layout);
      } else {
        renderResult(ctx, { mappedPixelData }, { width: canvasSize, height: canvasSize, background: '#ffffff' });
      }

      return comp.exportTempFilePath({ width: outputWidth, height: outputHeight }).finally(() => {
        ctx.clearRect(0, 0, outputWidth, outputHeight);
        if (typeof comp.resizeSync === 'function') comp.resizeSync(1, 1);
      });
    }).catch((err) => {
      console.error('[ai-result] 效果图导出失败');
      return '';
    });
  },

  async _exportPatternImage(gridData, colorPalette, gridSize, isCurrent = () => true) {
    return waitCanvas2dReady(this, 'patternCanvas2dComp', {
      label: 'pattern-export',
      maxCompRetry: 15,
      maxCtxRetry: 20
    }).then(async ({ comp, ctx }) => {
      if (!isCurrent()) return '';
      const gridRows = gridData.length || Number(gridSize) || 0;
      const gridCols = (gridData[0] && gridData[0].length) || gridRows;
      const boardSize = patternBoardSize(gridRows, gridCols);
      const { appName, watermarkConfig } = this.data.tempAiBeta
        ? { appName: '拼豆魔法屋', watermarkConfig: null }
        : await getWatermarkConfig();
      if (!isCurrent()) return '';
      const drawOptions = { maxCanvasSize: 4096, appName, watermark: watermarkConfig, aiGenerated: this.data.tempAiBeta === true };

      const layoutPreview = drawPatternWithAxes(ctx, gridData, colorPalette, gridRows, boardSize, drawOptions);

      if (typeof comp.resizeSync === 'function') {
        comp.resizeSync(layoutPreview.totalWidth, layoutPreview.totalHeight);
      }

      const context2 = comp.getContext();
      const drawCtx = context2 && context2.ctx ? context2.ctx : ctx;
      drawCtx.clearRect(0, 0, layoutPreview.totalWidth, layoutPreview.totalHeight);
      const layout = drawPatternWithAxes(drawCtx, gridData, colorPalette, gridRows, boardSize, drawOptions);

      return comp.exportTempFilePath({ width: layout.totalWidth, height: layout.totalHeight }).finally(() => {
        drawCtx.clearRect(0, 0, layout.totalWidth, layout.totalHeight);
        if (typeof comp.resizeSync === 'function') comp.resizeSync(1, 1);
      });
    }).catch((err) => {
      console.error('[ai-result] 色号图导出失败');
      return '';
    });
  },

  onBack() {
    wx.navigateBack();
  },

  onPreviewImage() {
    const { mirroredAiImageUrl, mirror, resultImageUrl, colorNumberImageUrl, activeImageTab } = this.data;
    let imageUrl = '';
    if (activeImageTab === 0) {
      imageUrl = (mirror && mirroredAiImageUrl) ? mirroredAiImageUrl : this.getDisplayOriginalUrl();
    } else if (activeImageTab === 1) {
      imageUrl = resultImageUrl;
    } else {
      imageUrl = colorNumberImageUrl;
    }

    if (!imageUrl) {
      wx.showToast({ title: '暂无图片可预览', icon: 'none' });
      return;
    }

    wx.previewImage({ urls: [imageUrl], current: imageUrl });
  },

  onEnterEditMode() {
    const { mappedPixelData, gridData, colorPalette, gridSize, brand, colorCount, taskId, historyId, boxId, patternName } = this.data;

    if (!mappedPixelData || !mappedPixelData.length) {
      wx.showToast({ title: '暂无可编辑图纸', icon: 'none' });
      return;
    }

    if (!gridData || !gridData.length || !colorPalette || !colorPalette.length) {
      wx.showToast({ title: '图纸数据不完整', icon: 'none' });
      return;
    }

    const storageKey = 'draw_edit_' + Date.now();
    storage.setJSON(storageKey, {
      gridSize,
      gridData,
      colorPalette,
      brand: brand || 'MARD',
      colorCount: colorCount || 0,
      editSourceType: boxId ? 'BOX' : 'AI',
      boxId: boxId || null,
      historyId: historyId || null,
      taskId: taskId || null,
      sourceUrl: this.getSourceUrlForExport(),
      name: patternName || ''
    });

    wx.navigateTo({
      url: '/pages/draw/draw?source=ai-result&storageKey=' + storageKey
    });
  },

  onEnterImmersive() {
    const { isSaved, boxId } = this.data;

    if (!isSaved || !boxId) {
      wx.showToast({ title: '请先保存到图纸箱', icon: 'none' });
      return;
    }

    wx.navigateTo({
      url: '/pages/focus-mode/focus-mode?boxId=' + (boxId || '')
    });
  },

  async onSaveToAlbum() {
    const { mirroredAiImageUrl, mirror, resultImageUrl, colorNumberImageUrl, activeImageTab, savingToAlbum } = this.data;
    if (savingToAlbum) return;
    let imageUrl = '';
    if (activeImageTab === 0) {
      imageUrl = (mirror && mirroredAiImageUrl) ? mirroredAiImageUrl : this.getDisplayOriginalUrl();
    } else if (activeImageTab === 1) {
      imageUrl = resultImageUrl;
    } else {
      imageUrl = colorNumberImageUrl;
    }
    if (!imageUrl) {
      wx.showToast({ title: '暂无图片可保存', icon: 'none' });
      return;
    }

    this.setData({ savingToAlbum: true });

    try {
      let filePath = imageUrl;
      if (imageUrl.startsWith('http://') || imageUrl.startsWith('https://')) {
        const res = await new Promise((resolve, reject) => {
          wx.downloadFile({ url: imageUrl, success: resolve, fail: reject });
        });
        filePath = res.tempFilePath;
      }

      await new Promise((resolve, reject) => {
        wx.saveImageToPhotosAlbum({ filePath, success: resolve, fail: reject });
      });

      wx.showToast({ title: '已保存到相册', icon: 'success' });
    } catch (err) {
      console.error('[保存相册失败]');
      if (err.errMsg && err.errMsg.includes('auth deny')) {
        wx.showModal({
          title: '需要相册权限',
          content: '请在设置中开启相册权限',
          confirmText: '去设置',
          success: (res) => {
            if (res.confirm) wx.openSetting();
          }
        });
      } else {
        wx.showToast({ title: '保存失败', icon: 'error' });
      }
    } finally {
      this.setData({ savingToAlbum: false });
    }
  },

  onSaveToBox() {
    this.setData({ showNamingModal: true });
  },

  onCloseModal() {
    this.setData({ showNamingModal: false, patternName: '' });
  },

  onModalContentTap() {
  },

  onNameInput(e) {
    this.setData({ patternName: e.detail.value });
  },

  async onConfirmSave() {
    const ok = await ensureProfileComplete();
    if (!ok) return;

    const finalName = this.data.patternName.trim() || 'AI作品-' + Date.now();
    const { taskId, aiImageUrl, resultImageUrl, colorNumberImageUrl, gridSize, brand, colorList, totalBeads, mappedPixelData, historyId, aiStyleTag } = this.data;
    const sourceUrl = this.getSourceUrlForExport();

    wx.showLoading({ title: '保存中...', mask: true });

    try {
      const saveData = {
        name: finalName,
        taskId: taskId,
        sourceType: 'AI',
        sourceUrl,
        coverUrl: resultImageUrl || colorNumberImageUrl || aiImageUrl,
        gridSize: gridSize,
        brand: brand,
        colorCount: colorList.length,
        totalBeads: totalBeads,
        mappedPixelData: JSON.stringify(mappedPixelData),
        colorList: colorList,
        aiStyle: aiStyleTag && aiStyleTag !== 'AI' ? aiStyleTag : '',
        historyId: historyId || null
      };

      const res = await request.post('/box/save', saveData);

      wx.hideLoading();

      const newBoxId = res && res.id ? res.id : (res && res.boxId ? res.boxId : (res && res.box && res.box.id ? res.box.id : null));
      if (newBoxId) {
        this.setData({
          showNamingModal: false,
          patternName: '',
          isSaved: true,
          boxId: newBoxId
        });

        wx.showToast({ title: '已保存到图纸箱', icon: 'success', duration: 2000 });
        showCapacityFullIfNeeded(res, { type: 'box' });
      } else {
        throw new Error('保存失败');
      }
    } catch (err) {
      wx.hideLoading();
      console.error('[保存到图纸箱失败]');
      showRequestErrorToast(err, '保存失败');
    }
  },

  _showCapacityFullIfNeeded(result) {
    showCapacityFullIfNeeded(result, { type: 'box' });
  }
}));
