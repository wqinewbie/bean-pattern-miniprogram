const core = require('./canvas2d/core');
const { exportCanvasToTempFilePath } = require('./canvas2d/export');
const op = require('./pattern-operation');

async function performCrop(page) {
  const ticket = op.begin(page);
  const d = { ...page.data };
  if (!d.imageUrl) throw new Error('请先选择图片');
  const info = await op.imageInfo(d.imageUrl); ticket.check();
  if (info.orientation && info.orientation !== 'up') throw new Error('请重新选择图片以校正方向');
  const box = await op.bounded(page._getPreviewViewportSize()); ticket.check();
  const baseW = Number(d.previewBaseW), baseH = Number(d.previewBaseH), scale = Number(d.previewScale) || 1;
  if (!(box > 0 && baseW > 0 && baseH > 0 && info.width > 0 && info.height > 0)) throw new Error('裁剪区域尚未就绪');
  const left = Number(d.previewLeft) + baseW * (1 - scale) / 2 + Number(d.previewX || 0);
  const top = Number(d.previewTop) + baseH * (1 - scale) / 2 + Number(d.previewY || 0);
  const sx = Math.max(0, -left * info.width / (baseW * scale));
  const sy = Math.max(0, -top * info.height / (baseH * scale));
  const ex = Math.min(info.width, (box - left) * info.width / (baseW * scale));
  const ey = Math.min(info.height, (box - top) * info.height / (baseH * scale));
  const sw = ex - sx, sh = ey - sy;
  if (!(sw > 0 && sh > 0)) throw new Error('图片不在裁剪框内，请重新调整');
  // A genuinely square source uses the visible square frame. Keep transparent
  // space exposed by dragging/zooming instead of shrinking unequal clipped
  // edges into an accidental rectangle. Rectangular sources retain their
  // existing intersection aspect ratio; no near-square guessing is applied.
  const squareFrame = info.width === info.height;
  const frameSize = box * info.width / (baseW * scale);
  const viewportX = -left * info.width / (baseW * scale);
  const viewportY = -top * info.height / (baseH * scale);
  const fullSource = sx === 0 && sy === 0 && ex === info.width && ey === info.height;
  if (fullSource && (!squareFrame || (Math.abs(left) < 1e-6 && Math.abs(top) < 1e-6 && Math.abs(frameSize - info.width) < 1e-6))) return info.path || d.imageUrl;
  const factor = Math.min(1, 2048 / (squareFrame ? frameSize : Math.max(sw, sh)));
  const width = Math.max(1, Math.round((squareFrame ? frameSize : sw) * factor));
  const height = squareFrame ? width : Math.max(1, Math.round(sh * factor));
  const { canvas, ctx } = await op.bounded(core.init2dCanvas(page, '#genCropCanvas')); ticket.check();
  try {
    core.resize2dCanvas({ canvas, ctx, width, height, dpr: 1 });
    const image = await op.loadImage(canvas, info.path || d.imageUrl); ticket.check();
    ctx.clearRect(0, 0, width, height);
    if (squareFrame) {
      const outputScale = width / frameSize;
      ctx.drawImage(image, sx, sy, sw, sh, (sx - viewportX) * outputScale, (sy - viewportY) * outputScale, sw * outputScale, sh * outputScale);
    } else ctx.drawImage(image, sx, sy, sw, sh, 0, 0, width, height);
    const result = await exportCanvasToTempFilePath(canvas, { width, height, sourceWidth: width, sourceHeight: height,
      fileType: 'png', timeout: 15000, maxRetry: 0 }, page);
    ticket.check(); if (!result) throw new Error('裁剪导出失败'); return result;
  } finally { core.resize2dCanvas({ canvas, ctx, width: 1, height: 1, dpr: 1 }); }
}
async function cropVisible(page) {
  if (page._directCropBusy || page._directImageWork) throw new Error('图片正在处理，请稍候');
  page._directCropBusy = true;
  try { return await performCrop(page); } finally { page._directCropBusy = false; }
}
module.exports = { cropVisible };
