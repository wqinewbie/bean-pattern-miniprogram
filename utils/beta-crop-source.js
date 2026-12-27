const core = require('./canvas2d/core');

const TIMEOUT_MS = 15000;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_SIDE = 2048;
const ORIENTATIONS = ['up', 'up-mirrored', 'down', 'down-mirrored', 'left-mirrored', 'right', 'right-mirrored', 'left'];
let temporarySequence = 0;

function invalidImage() { return new Error('图片方向无法处理，请在相册重新保存后选择'); }

function bytesOf(data) {
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (Object.prototype.toString.call(data) === '[object ArrayBuffer]') return new Uint8Array(data);
  throw invalidImage();
}

// Strip APP1 before decoding, so native EXIF handling cannot rotate twice.
// Once SOS is reached, preserve the entire remaining scan stream byte-for-byte.
function stripJpegApp1(data) {
  const input = bytesOf(data);
  if (input.length < 4 || input.length > MAX_BYTES || input[0] !== 0xff || input[1] !== 0xd8) throw invalidImage();
  const chunks = [input.subarray(0, 2)];
  let cursor = 2;
  while (cursor < input.length) {
    const start = cursor;
    if (input[cursor] !== 0xff) throw invalidImage();
    while (cursor < input.length && input[cursor] === 0xff) cursor += 1;
    if (cursor >= input.length) throw invalidImage();
    const marker = input[cursor++];
    if (marker === 0x00 || marker === 0xd8 || marker === 0xd9) throw invalidImage();
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      chunks.push(input.subarray(start, cursor));
      continue;
    }
    if (cursor + 2 > input.length) throw invalidImage();
    const length = input[cursor] * 256 + input[cursor + 1];
    if (length < 2 || cursor + length > input.length) throw invalidImage();
    if (marker === 0xda) {
      chunks.push(input.subarray(start));
      const output = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
      let offset = 0;
      chunks.forEach((chunk) => { output.set(chunk, offset); offset += chunk.length; });
      return output.buffer;
    }
    if (marker !== 0xe1) chunks.push(input.subarray(start, cursor + length));
    cursor += length;
  }
  throw invalidImage();
}

function orientationTransform(orientation, width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw invalidImage();
  const matrices = {
    up: [1, 0, 0, 1, 0, 0],
    'up-mirrored': [-1, 0, 0, 1, width, 0],
    down: [-1, 0, 0, -1, width, height],
    'down-mirrored': [1, 0, 0, -1, 0, height],
    'left-mirrored': [0, 1, 1, 0, 0, 0],
    right: [0, 1, -1, 0, height, 0],
    'right-mirrored': [0, -1, -1, 0, height, width],
    left: [0, -1, 1, 0, 0, width],
  };
  if (!Object.prototype.hasOwnProperty.call(matrices, orientation)) throw invalidImage();
  const swap = ['left-mirrored', 'right', 'right-mirrored', 'left'].includes(orientation);
  return { width: swap ? height : width, height: swap ? width : height, matrix: matrices[orientation] };
}

function bounded(register, message) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (success, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      success ? resolve(value) : reject(new Error(message));
    };
    const timer = setTimeout(() => finish(false), TIMEOUT_MS);
    try { register((value) => finish(true, value), () => finish(false)); }
    catch (_) { finish(false); }
  });
}

function fsCall(fs, method, options, message) {
  return bounded((success, fail) => fs[method](Object.assign({}, options, { success, fail })), message);
}

async function normalizeCropSource(page, path, info, selector = '#cropCanvas') {
  const orientation = info && info.orientation;
  if (!orientation || orientation === 'up') return { path, info };
  if (!ORIENTATIONS.includes(orientation) || !['jpg', 'jpeg'].includes(String(info.type || '').toLowerCase())) throw invalidImage();
  let fs;
  let strippedPath;
  try {
    fs = wx.getFileSystemManager();
    const root = wx.env && wx.env.USER_DATA_PATH;
    if (!root) throw invalidImage();
    const source = await fsCall(fs, 'readFile', { filePath: path }, '读取图片失败，请重试');
    const stripped = stripJpegApp1(source.data);
    strippedPath = `${root}/beta-exif-${Date.now()}-${++temporarySequence}-${Math.random().toString(36).slice(2, 10)}.jpg`;
    await fsCall(fs, 'writeFile', { filePath: strippedPath, data: stripped }, '准备图片失败，请重试');
    const target = await bounded((success, fail) => core.init2dCanvas(page, selector).then(success, fail), '图片画布初始化超时，请重试');
    const { canvas, ctx } = target;
    const image = canvas.createImage();
    try {
      await bounded((success, fail) => {
        image.onload = success;
        image.onerror = fail;
        image.src = strippedPath;
      }, '图片解码失败或超时，请重试');
    } finally {
      image.onload = null;
      image.onerror = null;
    }
    const rawWidth = Number(image.width), rawHeight = Number(image.height);
    const transform = orientationTransform(orientation, rawWidth, rawHeight);
    const ratio = Math.min(1, MAX_SIDE / Math.max(transform.width, transform.height));
    const width = Math.max(1, Math.round(transform.width * ratio));
    const height = Math.max(1, Math.round(transform.height * ratio));
    core.resize2dCanvas({ canvas, ctx, width, height, dpr: 1 });
    const scaleX = width / transform.width, scaleY = height / transform.height;
    const [a, b, c, d, e, f] = transform.matrix;
    ctx.setTransform(a * scaleX, b * scaleY, c * scaleX, d * scaleY, e * scaleX, f * scaleY);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 0, 0, rawWidth, rawHeight);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const output = await bounded((success, fail) => wx.canvasToTempFilePath({
      canvas, x: 0, y: 0, width, height, destWidth: width, destHeight: height,
      fileType: 'png', success, fail,
    }, page), '图片导出失败或超时，请重试');
    if (!output || !output.tempFilePath) throw invalidImage();
    const normalizedInfo = await bounded((success, fail) => wx.getImageInfo({
      src: output.tempFilePath, success, fail,
    }), '图片方向校验失败，请重试');
    if (normalizedInfo.width !== width || normalizedInfo.height !== height ||
        String(normalizedInfo.type || '').toLowerCase() !== 'png' ||
        (normalizedInfo.orientation && normalizedInfo.orientation !== 'up')) throw invalidImage();
    return { path: output.tempFilePath, info: normalizedInfo };
  } catch (error) {
    // Native errors can contain paths or other private data. Keep public errors fixed.
    const safeMessages = ['读取图片失败，请重试', '准备图片失败，请重试', '图片画布初始化超时，请重试',
      '图片解码失败或超时，请重试', '图片导出失败或超时，请重试', '图片方向校验失败，请重试'];
    throw new Error(safeMessages.includes(error && error.message) ? error.message : invalidImage().message);
  } finally {
    if (fs && strippedPath) {
      await fsCall(fs, 'unlink', { filePath: strippedPath }, '临时图片清理失败，请重试');
    }
  }
}

module.exports = { normalizeCropSource, stripJpegApp1, orientationTransform };
