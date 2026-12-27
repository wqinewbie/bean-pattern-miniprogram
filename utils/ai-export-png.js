const { randomRequestId, utf8 } = require('./save-protocol');

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const XMP_KEYWORD = 'XML:com.adobe.xmp';
const SERVICE_NAME = '拼豆魔法屋';
const MARK_ERROR = 'AI_EXPORT_LABEL_FAILED';

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function aiPng(buffer, id) {
  if (!/^[a-f0-9]{32}$/.test(id)) throw new Error(MARK_ERROR);
  let view;
  try {
    // WeChat file APIs may create the buffer in another JS realm. Use the
    // intrinsic brand check, which still rejects views, shims and shared buffers.
    Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get.call(buffer);
    view = new DataView(buffer);
  } catch (_) {
    throw new Error(MARK_ERROR);
  }
  const bytes = new Uint8Array(buffer);
  if (!PNG_SIGNATURE.every((value, index) => bytes[index] === value)) throw new Error(MARK_ERROR);
  let offset = 8, dataStart = -1, ended = false;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const next = offset + length + 12;
    if (next > bytes.length || (offset === 8 && (type !== 'IHDR' || length !== 13))) throw new Error(MARK_ERROR);
    if (type === 'IDAT' && dataStart < 0) dataStart = offset;
    if (type === 'IEND' && !length && next === bytes.length) ended = true;
    // These are freshly drawn canvas files. Preserve any other chunks byte for byte.
    // A pre-existing XMP packet requires merging and must never be duplicated or discarded.
    if (type === 'iTXt' && length > XMP_KEYWORD.length && bytes[offset + 8 + XMP_KEYWORD.length] === 0
        && XMP_KEYWORD === String.fromCharCode(...bytes.subarray(offset + 8, offset + 8 + XMP_KEYWORD.length))) {
      throw new Error(MARK_ERROR);
    }
    offset = next;
  }
  if (dataStart < 0 || !ended) throw new Error(MARK_ERROR);

  const label = JSON.stringify({
    Label: '1', ContentProducer: SERVICE_NAME, ProduceID: id, ReservedCode1: '',
    ContentPropagator: SERVICE_NAME, PropagateID: id, ReservedCode2: ''
  });
  const xml = '<x:xmpmeta xmlns:x="adobe:ns:meta/">' +
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    '<rdf:Description rdf:about="" xmlns:TC260="http://www.tc260.org.cn/ns/AIGC/1.0/">' +
    '<TC260:AIGC>' + label + '</TC260:AIGC></rdf:Description></rdf:RDF></x:xmpmeta>';
  const payload = utf8(XMP_KEYWORD + '\0\0\0\0\0' + xml);
  const chunk = new Uint8Array(payload.length + 12);
  const header = new DataView(chunk.buffer);
  header.setUint32(0, payload.length);
  chunk.set([105, 84, 88, 116], 4); // iTXt
  chunk.set(payload, 8);
  header.setUint32(chunk.length - 4, crc32(chunk.subarray(4, chunk.length - 4)));

  const marked = new Uint8Array(bytes.length + chunk.length);
  marked.set(bytes.subarray(0, dataStart));
  marked.set(chunk, dataStart);
  marked.set(bytes.subarray(dataStart), dataStart + chunk.length);
  return marked.buffer;
}

function fsCall(fs, method, options) {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error(MARK_ERROR));
    const timer = setTimeout(fail, 15000);
    const finish = cb => value => { clearTimeout(timer); cb(value); };
    try { fs[method]({ ...options, success: finish(resolve), fail: finish(fail) }); }
    catch (_) { finish(fail)(); }
  });
}

async function markedExport(runtime, source, check) {
  const root = runtime.env && runtime.env.USER_DATA_PATH;
  if (!root || typeof runtime.getFileSystemManager !== 'function') throw new Error(MARK_ERROR);
  const fs = runtime.getFileSystemManager();
  const id = await randomRequestId(runtime);
  check();
  const raw = await fsCall(fs, 'readFile', { filePath: source });
  check();
  const filePath = root + '/bean-ai-export-' + id + '.png';
  const cleanup = () => {
    try { fs.unlink({ filePath, fail() {} }); } catch (_) {}
  };
  const data = aiPng(raw.data, id);
  try {
    await fsCall(fs, 'writeFile', { filePath, data });
    check();
    return { filePath, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

module.exports = { aiPng, markedExport };
