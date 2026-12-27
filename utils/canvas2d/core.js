const DEFAULT_DPR = 1;
const DEFAULT_MAX_PHYSICAL_SIZE = 3072;
const INIT_MAX_RETRY = 5;
const INIT_RETRY_DELAY = 60;
const INIT_TIMEOUT = 8000;

function getDpr() {
  // pixelRatio belongs to window information, not getDeviceInfo(). Use the
  // legacy API only when the window API is unavailable or returns no valid DPR.
  for (const name of ['getWindowInfo', 'getSystemInfoSync']) {
    try {
      if (typeof wx[name] !== 'function') continue;
      const info = wx[name]();
      const ratio = Number(info && info.pixelRatio);
      if (Number.isFinite(ratio) && ratio >= DEFAULT_DPR) return ratio;
    } catch (_) { /* Try the compatible information API before using DPR 1. */ }
  }
  return DEFAULT_DPR;
}

function selectCanvasNode(component, selector, timeout) {
  const limit = Number(timeout) || INIT_TIMEOUT;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('selectCanvasNode timeout: ' + selector));
    }, limit);

    try {
      component
        .createSelectorQuery()
        .select(selector)
        .fields({ node: true, size: true })
        .exec((res) => {
          clearTimeout(timer);
          const item = res && res[0];
          if (!item || !item.node) {
            reject(new Error('canvas node not found: ' + selector));
            return;
          }
          resolve(item);
        });
    } catch (err) {
      clearTimeout(timer);
      reject(err);
    }
  });
}

function _initOnce(component, selector) {
  return selectCanvasNode(component, selector).then((item) => {
    const canvas = item.node;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('2d context unavailable');
    }
    const dpr = getDpr();
    return { canvas, ctx, dpr, size: { width: item.width || 0, height: item.height || 0 } };
  });
}

async function init2dCanvas(component, selector, options) {
  const maxRetry = (options && options.maxRetry != null) ? options.maxRetry : INIT_MAX_RETRY;
  const retryDelay = (options && options.retryDelay != null) ? options.retryDelay : INIT_RETRY_DELAY;
  let lastErr;
  for (let attempt = 0; attempt <= maxRetry; attempt++) {
    try {
      return await _initOnce(component, selector);
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetry) {
        await new Promise((r) => setTimeout(r, retryDelay * (attempt + 1)));
      }
    }
  }
  throw lastErr || new Error('init2dCanvas failed after retries');
}

function resize2dCanvas({ canvas, ctx, width, height, dpr, maxPhysicalSize }) {
  if (!canvas || !ctx) return;
  const w = Math.max(1, Math.floor(Number(width) || 1));
  const h = Math.max(1, Math.floor(Number(height) || 1));
  const requestedRatio = Math.max(1, Number(dpr) || 1);
  const physicalLimit = maxPhysicalSize === 0
    ? 0
    : Math.max(1, Number(maxPhysicalSize) || DEFAULT_MAX_PHYSICAL_SIZE);
  const maxRatio = physicalLimit
    ? Math.max(1, Math.min(physicalLimit / w, physicalLimit / h))
    : requestedRatio;
  const ratio = Math.max(1, Math.min(requestedRatio, maxRatio));

  canvas.width = Math.max(1, Math.floor(w * ratio));
  canvas.height = Math.max(1, Math.floor(h * ratio));

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.scale(ratio, ratio);
  ctx.imageSmoothingEnabled = false;
  ctx.imageSmoothingQuality = 'low';

  return {
    width: w,
    height: h,
    dpr: ratio,
    physicalWidth: canvas.width,
    physicalHeight: canvas.height
  };
}

function clear2dCanvas(ctx, width, height) {
  if (!ctx) return;
  const w = Math.max(1, Math.floor(Number(width) || 1));
  const h = Math.max(1, Math.floor(Number(height) || 1));
  ctx.clearRect(0, 0, w, h);
}

module.exports = {
  DEFAULT_MAX_PHYSICAL_SIZE,
  getDpr,
  init2dCanvas,
  resize2dCanvas,
  clear2dCanvas
};
