const { createCropGesture } = require('./crop-gesture');
const patternOp = require('./pattern-operation');
// Image URLs, user content and native paths are excluded from production logs.
const diagnostics = { log() {}, warn() {}, error() {} };
const { API_BASE_URL } = require('./config');
const request = require('./request');
const { ensureProfileComplete } = require('./profile-guard');
const previewGesture = require('../mixins/preview-gesture');
const { init2dCanvas, resize2dCanvas } = require('./canvas2d/core');
const { exportCanvasToTempFilePath } = require('./canvas2d/export');
const analytics = require('./analytics');

const MIN_GRID_SIZE = 24;
const MAX_GRID_SIZE = 200;
const SIZE_LIMIT_TIP = '超出阈值，数值范围 24~200';

module.exports = patternOp.withOwner({
  data: {
    imageUrl: '',
    loading: false,
    loadingText: '处理中...',
    resultReady: false,
    resultUrl: '',
    patternUrl: '',
    colorStats: [],
    mirrorOn: false,
    customMode: false,
    customConfirmed: false,
    customSizeVal: '',
    brandList: [], brandLoading: false, brandError: '',
    brandIndex: 0,
    brandDisplayTitle: 'MARD',
    colorCountLabel: '标准 291 色',
    colorCountValue: 0,
    colorCountOptions: [{ value: 0, label: '标准 291 色' }],
    gridSizeIndex: 5,
    gridSizeOptions: [
      { value: 24, label: '长边 24 格' },
      { value: 36, label: '长边 36 格' },
      { value: 50, label: '长边 50 格' },
      { value: 52, label: '长边 52 格' },
      { value: 64, label: '长边 64 格' },
      { value: 87, label: '长边 87 格' },
      { value: 104, label: '长边 104 格' }
    ],
    // AppSelect 下拉选项格式化（text + value）
    sizeOptionsSelect: [],
    brandOptionsSelect: [],
    colorCountOptionsSelect: [{ text: '标准 291 色', value: 0 }],
    pixelationMode: 'average',
    // 相似度阈值：28 在真实图片 A/B 测试中兼顾颜色层次和碎色控制。
    similarityThreshold: 28,
    previewX: 0,
    previewY: 0,
    previewScale: 1,
    previewBaseW: 0,
    previewBaseH: 0,
    previewLeft: 0,
    previewTop: 0,
    previewBoxPx: 0,
    scrollTop: 0,
  },

  noop() {},

  onBack() {
    require('./flow-navigation').backToWorkbench();
  },

  onLoad(options) {
    // 初始化?AppSelect 格式化的选项
    this._updateSizeOptionsSelect();
    this._updateBrandOptionsSelect();
    this._updateColorCountOptionsSelect();
    this.setData({ stablePatternV1: !!require('./config').USE_STABLE_PATTERN_V1 });
    if (options && options.imageUrl) {
      let url = options.imageUrl;
      try { url = decodeURIComponent(url); } catch (_) {}
      this.prepareSelectedImage(url);
    }
    this.loadBrandsFromServer();
    this.addScrollHintAnimation();
  },

  onShow() {
    const pending = this._pendingDirectSelection;
    this._pendingDirectSelection = null;
    if (pending && pending.owner === this._patternOwner) this._showDirectSelection(pending);
  },

  _showDirectSelection(selection) {
    if (selection.path) {
      this._acceptDirectSelection(selection.path);
      analytics.track('convert_image_upload_result', { result: 'success', source: 'generate' });
    } else {
      wx.showToast({ title: selection.message, icon: 'none' });
    }
  },

  _acceptDirectSelection(path) {
    this.setData({ resultReady: false, resultUrl: '', patternUrl: '', colorStats: [], previewX: 0, previewY: 0, previewScale: 1 });
    return this.prepareSelectedImage(path);
  },

  // ========== AppSelect Dropdown 选项格式化?==========
  _updateSizeOptionsSelect() {
    const opts = this.data.gridSizeOptions.map((item, index) => ({
      text: item.label,
      value: index
    }));
    this.setData({ sizeOptionsSelect: opts });
  },

  _updateBrandOptionsSelect() {
    const list = this.data.brandList;
    const opts = list.map((item, index) => ({
      text: item.name || item.label || item.id || item,
      value: index
    }));
    const title = list.length > 0
      ? (list[this.data.brandIndex] && (list[this.data.brandIndex].name || list[this.data.brandIndex].label || list[this.data.brandIndex].id || list[this.data.brandIndex])) || 'MARD'
      : 'MARD';
    this.setData({ brandOptionsSelect: opts, brandDisplayTitle: title });
  },

  _updateColorCountOptionsSelect() {
    const opts = this.data.colorCountOptions.map(item => ({
      text: item.label,
      value: item.value
    }));
    this.setData({ colorCountOptionsSelect: opts });
  },

  _buildColorCountOptions(kits, brand = 'MARD') {
    return [
      { value: 0, label: brand === 'MARD' ? '标准 291 色' : '全部色号' },
      ...Array.from(new Set((kits || []).map(k => typeof k === 'string' && /^\d+$/.test(k) ? Number(k) : k)))
        .filter(n => Number.isSafeInteger(n) && n > 0 && n <= 512)
        .map(value => ({ value, label: `${value}色` }))
    ];
  },

  // ========== AppSelect Dropdown 事件 ==========
  onSizeDropdownChange(e) {
    const index = e.detail;
    this.setData({ gridSizeIndex: index, customMode: false, customConfirmed: false, customSizeVal: '' });
  },

  onSizeDropdownOpen() {
    this.selectComponent('#genBrandSelect')?.close();
    this.selectComponent('#genColorSelect')?.close();
  },

  onBrandDropdownChange(e) {
    const index = e.detail;
    this.applyBrandIndex(index);
  },

  onBrandDropdownOpen() {
    this.selectComponent('#genSizeSelect')?.close();
    this.selectComponent('#genColorSelect')?.close();
  },

  onColorCountDropdownChange(e) {
    const value = Number(e.detail) || 0;
    const item = this.data.colorCountOptions.find(o => o.value === value);
    if (item) {
      this.setData({ colorCountLabel: item.label, colorCountValue: value });
    }
  },

  onColorCountDropdownOpen() {
    this.selectComponent('#genSizeSelect')?.close();
    this.selectComponent('#genBrandSelect')?.close();
  },

  addScrollHintAnimation() {},

  loadBrandsFromServer() {
    if (this.data.brandLoading || this.data.loading) return;
    this.setData({ brandLoading: true, brandError: '' });
    return this._ownedRequest.get('/bead/brands').then((data) => {
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('empty brands');
      const brandNames = Object.keys(data).filter(name => name.trim() && Array.isArray(data[name]));
      if (!brandNames.length) throw new Error('empty brands');

      const brandRows = brandNames.map((name) => ({ id: name, name }));
      const firstBrand = brandRows[0];
      const kits = data[firstBrand.name] || [];
      const colorCountOptions = this._buildColorCountOptions(kits, firstBrand.name);

      this.setData({
        brandLoading: false, brandList: brandRows,
        brandIndex: 0,
        brandDisplayTitle: firstBrand.name,
        colorCountOptions,
        colorCountLabel: colorCountOptions[0].label,
        colorCountValue: 0,
        _brandKitsMap: data
      });
      this._updateBrandOptionsSelect();
      this._updateColorCountOptionsSelect();
    }).catch(() => {
      this.setData({
        // The stable compiler bundles the complete MARD palette. Smaller kits
        // require actual catalog rows and must never be guessed during an outage.
        brandLoading: false, brandError: '套装列表暂未读取，目前仅可选 MARD 标准 291 色。',
        brandList: [{ id: 'MARD', name: 'MARD' }],
        brandIndex: 0, brandDisplayTitle: 'MARD',
        colorCountOptions: this._buildColorCountOptions([]),
        colorCountLabel: '标准 291 色', colorCountValue: 0,
        _brandKitsMap: { MARD: [] }
      });
      this._updateBrandOptionsSelect();
      this._updateColorCountOptionsSelect();
    });
  },

  onRetryBrands() { if (this.data.brandError) return this.loadBrandsFromServer(); },

  onBrandChange(e) {
    this.applyBrandIndex(parseInt(e.detail.value));
  },

  applyBrandIndex(idx) {
    const brandRow = this.data.brandList[idx];
    if (!brandRow || this.data.brandLoading || idx === this.data.brandIndex) return;
    const brandKey = brandRow && (brandRow.name || brandRow.id) ? String(brandRow.name || brandRow.id) : '';
    const kitsMap = this.data._brandKitsMap || {};
    const kits = kitsMap[brandKey] || [];

    const colorCountOptions = this._buildColorCountOptions(kits, brandKey);
    const title = brandRow ? (brandRow.name || brandRow.label || brandRow.id || 'MARD') : 'MARD';
    this.setData({
      brandIndex: idx,
      brandDisplayTitle: title,
      colorCountOptions,
      colorCountLabel: colorCountOptions[0].label,
      colorCountValue: 0
    });
    this._updateColorCountOptionsSelect();
  },

  onSamplingToggle() {
    if (this.data.loading) return;
    // The existing conversion URL uses 'dominant' for the nearest center sample.
    this.setData({ pixelationMode: this.data.pixelationMode === 'dominant' ? 'average' : 'dominant' });
  },

  onMirrorToggle() {
    this.setData({ mirrorOn: !this.data.mirrorOn });
  },

  onCustomMode() {
    if (this.data.customMode) {
      let val = parseInt(this.data.customSizeVal, 10);
      if (!this._applyCustomSize(val)) return;
    } else if (this.data.customConfirmed) {
      this.setData({ customMode: false, customConfirmed: false, customSizeVal: '' });
    } else {
      this.setData({ customMode: true, customSizeVal: '' });
    }
  },

  onEditCustom() {
    this.setData({ customMode: true });
  },

  onCustomSizeInput(e) {
    this.setData({ customSizeVal: e.detail.value, customMode: true, customConfirmed: true });
  },

  onCustomSizeBlur(e) {
    // Choosing a preset ends the edit before a delayed blur can restore it.
    if (!this.data.customMode) return;
    const value = e && e.detail && e.detail.value;
    const val = parseInt(value == null ? this.data.customSizeVal : value, 10);
    if (isNaN(val)) {
      this.setData({ customMode: false, customConfirmed: false, customSizeVal: '' });
      return;
    }
    this._applyCustomSize(val);
  },

  _applyCustomSize(value) {
    if (isNaN(value)) {
      this.setData({ customMode: false, customConfirmed: false, customSizeVal: '' });
      return false;
    }
    if (value < MIN_GRID_SIZE || value > MAX_GRID_SIZE) {
      wx.showToast({ title: SIZE_LIMIT_TIP, icon: 'none' });
      const clamped = Math.max(MIN_GRID_SIZE, Math.min(MAX_GRID_SIZE, value));
      this.setData({ customSizeVal: String(clamped), customMode: false, customConfirmed: true });
      return false;
    }
    this.setData({ customSizeVal: String(value), customMode: false, customConfirmed: true });
    return true;
  },

  onChooseImage() {
    if (this._patternVisible === false || this._directPicker || this._pendingDirectSelection
        || this.data.loading || this._directImageWork || this._directCropBusy) return;
    const owner = this._patternOwner;
    const picker = this._directPicker = {};
    const complete = selection => {
      if (this._directPicker !== picker) return;
      this._directPicker = null;
      if (!patternOp.current(this) || owner !== this._patternOwner || !selection) return;
      // Native picker completion can precede onShow on a device.
      if (this._patternVisible === false) this._pendingDirectSelection = { ...selection, owner };
      else this._showDirectSelection(selection);
    };
    const fail = err => {
      const cancelled = /cancel/i.test(String(err && err.errMsg || ''));
      complete(cancelled ? null : { message: '无法读取图片，请检查相册或相机权限' });
    };
    analytics.track('convert_image_upload_click', { source: 'generate' });
    try {
      wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sourceType: ['album', 'camera'],
        success: res => {
          const path = res?.tempFiles?.[0]?.tempFilePath;
          if (path) complete({ path });
          else complete({ message: '没有读到图片，请重新选择' });
        },
        fail
      });
    } catch (_) { fail(); }
  },

  async prepareSelectedImage(path) {
    if (this._cropGesture) this._cropGesture.cancel();
    if (this._directImageWork || this._directCropBusy) return;
    if (!patternOp.current(this) || this._patternVisible === false) return;
    const ticket = patternOp.begin(this);
    this._directImageWork = true;
    const selected = (this._directSelection || 0) + 1; this._directSelection = selected;
    this.setData({ loading: true, imageUrl: '', previewBaseW: 0, previewBaseH: 0 });
    try {
      const info = await patternOp.imageInfo(path);
      ticket.check();
      if (!(info.width > 0 && info.height > 0) || info.width * info.height > 16000000) throw new Error('图片尺寸超限');
      const source = await require('./beta-crop-source').normalizeCropSource(this, path, info, '#genCropCanvas');
      ticket.check();
      this.setData({ imageUrl: source.path }); await this.initPreviewMetrics(source.path, source.info, ticket);
    } catch (_) { if (ticket.valid()) { this.setData({ imageUrl: '' }); wx.showToast({ title: '图片读取失败，请重新选择', icon: 'none' }); } }
    finally { this._directImageWork = false; if (patternOp.current(this) && selected === this._directSelection) this.setData({ loading: false }); }
  },
  async initPreviewMetrics(imagePath, suppliedInfo, ticket) {
    if (!imagePath) return;
    const info = suppliedInfo || await patternOp.imageInfo(imagePath);
    const previewBoxPx = await patternOp.bounded(this._getPreviewViewportSize());
    if (ticket) ticket.check();
    if (!patternOp.current(this) || this.data.imageUrl !== imagePath) return;
    if (!(info.width > 0 && info.height > 0 && previewBoxPx > 0)) throw new Error('图片尺寸异常');
          const ratio = info.width / info.height;
          let baseW = previewBoxPx;
          let baseH = previewBoxPx;
          if (ratio >= 1) {
            baseW = previewBoxPx;
            baseH = previewBoxPx / ratio;
          } else {
            baseH = previewBoxPx;
            baseW = previewBoxPx * ratio;
          }
          this.setData({
            previewBaseW: baseW,
            previewBaseH: baseH,
            previewLeft: (previewBoxPx - baseW) / 2,
            previewTop: (previewBoxPx - baseH) / 2,
            previewBoxPx,
            previewX: 0,
            previewY: 0,
            previewScale: 1
          });
  },

  _getPreviewViewportSize() {
    return new Promise((resolve) => {
      const fallback = () => {
        const windowInfo = wx.getWindowInfo ? wx.getWindowInfo() : {};
        resolve(Math.round((windowInfo.windowWidth || 375) * 624 / 750));
      };

      try {
        const query = wx.createSelectorQuery();
        query.select('.preview-interact').boundingClientRect((rect) => {
          const width = rect && Number(rect.width);
          const height = rect && Number(rect.height);
          const size = Math.min(width || 0, height || 0);
          if (Number.isFinite(size) && size > 0) {
            resolve(size);
          } else {
            fallback();
          }
        }).exec();
      } catch (e) {
        fallback();
      }
    });
  },

  applyPreviewTransform(nextX, nextY, nextScale) {
    const box = this.data.previewBoxPx || 0;
    const baseW = this.data.previewBaseW || 0;
    const baseH = this.data.previewBaseH || 0;
    if (!box || !baseW || !baseH) return;

    let scale = nextScale;
    if (scale < 0.5) scale = 0.5;
    if (scale > 5) scale = 5;

    const scaledW = baseW * scale;
    const scaledH = baseH * scale;

    let x = nextX;
    let y = nextY;

    const maxX = scaledW > box ? (scaledW - box) / 2 : (box + scaledW) / 2;
    if (x > maxX) x = maxX;
    if (x < -maxX) x = -maxX;

    const maxY = scaledH > box ? (scaledH - box) / 2 : (box + scaledH) / 2;
    if (y > maxY) y = maxY;
    if (y < -maxY) y = -maxY;

    this.setData({ previewX: x, previewY: y, previewScale: scale });
  },


  onSimilarityThresholdChange(e) {
    this.setData({ similarityThreshold: parseInt(e.detail.value) || 0 });
  },

  _getCropGesture() {
    if (!this._cropGesture) this._cropGesture = createCropGesture(this, {
      selector: '.preview-interact',
      read: () => ({ x: this.data.previewX, y: this.data.previewY, scale: this.data.previewScale,
        originX: this.data.previewLeft + this.data.previewBaseW / 2,
        originY: this.data.previewTop + this.data.previewBaseH / 2 }),
      apply: (x, y, scale) => this.applyPreviewTransform(x, y, scale),
      valid: () => !this.data.loading && !this._patternDestroyed && this._patternVisible !== false && !!this.data.imageUrl
    });
    return this._cropGesture;
  },
  onPreviewTouchStart(e) { this._getCropGesture().start(e); },
  onPreviewTouchMove(e) { this._getCropGesture().move(e); },
  onPreviewTouchEnd(e) { if (this._cropGesture) this._cropGesture.end(e); },
  onHide() { if (this._cropGesture) this._cropGesture.cancel(); },
  onUnload() {
    this._directPicker = null;
    this._pendingDirectSelection = null;
    if (this._cropGesture) this._cropGesture.cancel();
  },


  exportVisibleImage() { return require('./direct-crop').cropVisible(this); },

  onGenerate() {
    if (this.data.loading || this._directImageWork || this._directCropBusy) return;
    if (this.data.brandLoading) { wx.showToast({ title: '正在读取色卡，请稍候', icon: 'none' }); return; }
    this.setData({ loading: true });
    ensureProfileComplete().then((ok) => {
      if (!ok) { this.setData({ loading: false }); return; }
      if (!patternOp.current(this)) return;
      if (!this.data.imageUrl) {
        this.setData({ loading: false });
        this.onChooseImage();
        return;
      }

      const {
        imageUrl,
        gridSizeOptions,
        gridSizeIndex,
        brandList,
        brandIndex,
        colorCountValue,
        similarityThreshold,
        customConfirmed,
        customSizeVal
      } = this.data;

      let gridSize = gridSizeOptions[gridSizeIndex].value;
      if (customConfirmed) {
        const customGridSize = parseInt(customSizeVal, 10);
        if (!this._applyCustomSize(customGridSize)) { this.setData({ loading: false }); return; }
        gridSize = customGridSize;
      }
      let brand = 'MARD';
      const brandRow = brandList[brandIndex];
      if (brandRow && typeof brandRow === 'object') {
        brand = brandRow.name || brandRow.label || brand;
      } else if (typeof brandRow === 'string' && brandRow) {
        brand = brandRow;
      }
      const algo = 'standard';
      const colorCount = colorCountValue || 0;
      const pixelationMode = this.data.pixelationMode === 'dominant' ? 'dominant' : 'average';
      const mirrorOn = !!this.data.mirrorOn;

      this._flowId = 'flow_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      analytics.track('convert_param_confirm', {
        size: gridSize,
        bead_brand: brand,
        color_count: colorCount,
        source: 'generate'
      }, { immediate: true });

      this.exportVisibleImage()
        .then((visibleImageUrl) => {
          if (!patternOp.current(this) || !this._patternVisible) return;
          const finalImageUrl = visibleImageUrl;

          diagnostics.log('[generate] onGenerate export result', {
            visibleImageUrl: visibleImageUrl ? visibleImageUrl.slice(0, 100) : '',
            imageUrl: imageUrl ? imageUrl.slice(0, 100) : '',
            finalImageUrl: finalImageUrl ? finalImageUrl.slice(0, 100) : ''
          });

          if (!finalImageUrl) {
            this.setData({ loading: false });
            wx.showToast({ title: '图片处理失败，请重新选择', icon: 'none' });
            return;
          }

          const flowSource = require('./flow-source');
          const shared = flowSource.read();
          flowSource.remember({ ...(shared && shared.imageUrl === finalImageUrl ? shared : {}),
            imageUrl: finalImageUrl, cropped: true }, this._patternOwner);

          const navigate = this._workbenchHost ? wx.navigateTo : wx.redirectTo;
          navigate({
            fail: () => { if (patternOp.current(this)) this.setData({ loading: false }); },
            url: '/pages/result/result?generateNow=1&mode=image' +
                 '&imageUrl=' + encodeURIComponent(finalImageUrl) +
                 '&gridSize=' + gridSize +
                 '&brand=' + encodeURIComponent(brand) +
                 '&colorCount=' + colorCount +
                 '&pixelationMode=' + encodeURIComponent(pixelationMode) +
                 '&similarityThreshold=' + similarityThreshold +
                 '&mirrorOn=' + (mirrorOn ? 1 : 0) +
                 '&flowId=' + encodeURIComponent(this._flowId || '')
          });
        })
        .catch((err) => {
          diagnostics.error('[generate] onGenerate error', err);
          this.setData({ loading: false });
          if (patternOp.current(this) && this._patternVisible) wx.showToast({ title: '裁剪失败，请调整后重试', icon: 'none' });
        });
    }).catch(() => { if (patternOp.current(this)) this.setData({ loading: false }); });
  },
}, { allowGuestClaim: page => !page.data.historyId && !page.data.taskId && !page._stableDocument });
