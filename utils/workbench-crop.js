// Shared local crop behavior, extracted without changing crop geometry.
const { createCropGesture } = require('./crop-gesture');
const core = require('./canvas2d/core');
module.exports = {
  initAdjustMetrics(url, options = {}) {
    if (this._adjustGesture) this._adjustGesture.cancel();
    const apply = (info) => {
        const imgW = info.width || 1;
        const imgH = info.height || 1;
        const box = options.box || 340;
        const ratio = Math.min(box / imgW, box / imgH);
        const baseW = imgW * ratio;
        const baseH = imgH * ratio;
        const left = (box - baseW) / 2;
        const top = (box - baseH) / 2;
        this.setData({
          adjustBaseW: baseW,
          adjustBaseH: baseH,
          adjustLeft: left,
          adjustTop: top,
          adjustBoxPx: box,
          adjustX: 0,
          adjustY: 0,
          adjustScale: 1
        });
    };
    if (options.info) apply(options.info);
    else wx.getImageInfo({ src: url, success: apply });
  },

  _getAdjustGesture() {
    if (!this._adjustGesture) this._adjustGesture = createCropGesture(this, {
      // The guide matches the image viewport; the outer frame adds a 2px border.
      selector: '.adjust-grid-overlay',
      read: () => ({ x: this.data.adjustX, y: this.data.adjustY, scale: this.data.adjustScale,
        originX: this.data.adjustLeft + this.data.adjustBaseW / 2,
        originY: this.data.adjustTop + this.data.adjustBaseH / 2 }),
      apply: (x, y, scale) => this.applyAdjustTransform(x, y, scale),
      valid: () => !this.data.cropProcessing && !this._betaDestroyed && !!this.data.tempImage
    });
    return this._adjustGesture;
  },
  onAdjustTouchStart(e) { this._getAdjustGesture().start(e); },
  onAdjustTouchMove(e) { this._getAdjustGesture().move(e); },
  onAdjustTouchEnd(e) { if (this._adjustGesture) this._adjustGesture.end(e); },

  applyAdjustTransform(nextX, nextY, nextScale) {
    const box = this.data.adjustBoxPx || 0;
    const baseW = this.data.adjustBaseW || 0;
    const baseH = this.data.adjustBaseH || 0;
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

    this.setData({ adjustX: x, adjustY: y, adjustScale: scale });
  },

  async cropImageToSquare() {
    const { tempImage, adjustX, adjustY, adjustScale, adjustBaseW, adjustBaseH, adjustLeft, adjustTop, adjustBoxPx, previewBoxPx } = this.data;
    const canvasSize = previewBoxPx || 640;

    try {
      const { canvas, ctx, dpr } = await core.init2dCanvas(this, '#cropCanvas');
      const adaptiveCrop = this.data.tempAiBeta;
      if (!adaptiveCrop) core.resize2dCanvas({ canvas, ctx, width: canvasSize, height: canvasSize, dpr });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      if (!adaptiveCrop) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvasSize, canvasSize);
      }

      const imgInfo = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('读取图片超时，请重试')), 15000);
        wx.getImageInfo({
          src: tempImage,
          success: info => { clearTimeout(timer); resolve(info); },
          fail: () => { clearTimeout(timer); reject(new Error('图片读取失败，请重试')); }
        });
      });

      const imgW = imgInfo.width;
      const imgH = imgInfo.height;

      // CSS transform: translate3d(adjustX, adjustY, 0) scale(adjustScale)
      const baseW = adjustBaseW;
      const baseH = adjustBaseH;
      const displayW = baseW * adjustScale;
      const displayH = baseH * adjustScale;

      // 缩放前中心位置
      const centerXBefore = adjustLeft + baseW / 2;
      const centerYBefore = adjustTop + baseH / 2;

      // translate 后的中心位置
      const centerXFinal = centerXBefore + adjustX;
      const centerYFinal = centerYBefore + adjustY;

      const displayX = centerXFinal - displayW / 2;
      const displayY = centerYFinal - displayH / 2;

      const cropLeftInImg = -displayX;
      const cropTopInImg = -displayY;
      const cropWidthInImg = adjustBoxPx;
      const cropHeightInImg = adjustBoxPx;

      // 转换到原图坐标系
      const scaleRatio = imgW / adjustBaseW;
      const srcXRaw = (cropLeftInImg / adjustScale) * scaleRatio;
      const srcYRaw = (cropTopInImg / adjustScale) * scaleRatio;
      const srcWRaw = (cropWidthInImg / adjustScale) * scaleRatio;
      const srcHRaw = (cropHeightInImg / adjustScale) * scaleRatio;

      // 处理边界：裁剪区域可能超出原图
      let srcX = Math.max(0, srcXRaw);
      let srcY = Math.max(0, srcYRaw);
      let srcRight = Math.min(imgW, srcXRaw + srcWRaw);
      let srcBottom = Math.min(imgH, srcYRaw + srcHRaw);
      let srcW = srcRight - srcX;
      let srcH = srcBottom - srcY;
      if (![srcX, srcY, srcW, srcH, srcWRaw, srcHRaw].every(Number.isFinite) || srcW <= 0 || srcH <= 0) throw new Error('请将图片拖回裁剪框内');

      // 计算目标区域：按比例将源有效区域映射到画布
      let destX = srcXRaw < 0 ? (-srcXRaw / srcWRaw) * canvasSize : 0;
      let destY = srcYRaw < 0 ? (-srcYRaw / srcHRaw) * canvasSize : 0;
      let destW = (srcW / srcWRaw) * canvasSize;
      let destH = (srcH / srcHRaw) * canvasSize;
      if (adaptiveCrop) {
        // Keep only the visible source intersection. White viewport margins must
        // not become image pixels or silently force the uploaded image square.
        const factor = Math.min(1, 1024 / Math.max(srcW, srcH));
        destW = Math.round(srcW * factor);
        destH = Math.round(srcH * factor);
        if (Math.min(destW, destH) < 64) throw new Error('裁剪内容过窄或过小，请缩小图片或扩大可见范围');
        destX = 0; destY = 0;
        core.resize2dCanvas({ canvas, ctx, width: destW, height: destH, dpr: 1 });
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
      }

      // 加载图片
      const image = canvas.createImage();
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('图片加载超时，请重试')), 15000);
        image.onload = () => { clearTimeout(timer); resolve(); };
        image.onerror = () => { clearTimeout(timer); reject(new Error('图片读取失败，请重试')); };
        image.src = tempImage;
      });

      // 从原图裁剪并绘制到 Canvas
      ctx.drawImage(
        image,
        srcX, srcY, srcW, srcH,
        destX, destY, destW, destH
      );

      const tempFilePath = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('裁剪导出超时，请重试')), 15000);
        wx.canvasToTempFilePath({
          canvas,
          fileType: 'png', destWidth: canvas.width, destHeight: canvas.height,
          success: (res) => { clearTimeout(timer); resolve(res.tempFilePath); },
          fail: () => { clearTimeout(timer); reject(new Error('裁剪导出失败，请重试')); }
        }, this);
      });

      return tempFilePath;

    } catch (err) {
      throw err;
    }
  },

};
