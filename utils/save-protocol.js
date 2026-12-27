// BEAN_SAVE_HASH_V1 and durable request snapshots. No session token is persisted.
const accountIdentity = require('./account-identity');
const SOURCE_URL_MESSAGE = '找不到可验证的来源记录，暂不能另存。画稿和原图已保留；可从原历史或草稿入口重试。';
const OPERATIONS = {
  BOX_DRAWING_UPDATE_V2: { protocol: 'DRAWING_UPDATE_V2', route: '/box/drawing-update-v2', resource: 'BOX' },
  BOX_CREATE_V1: { protocol: 'BOX_CREATE_V1', route: '/box/create-v1', resource: 'BOX' },
  BOX_TRUSTED_CREATE_V1: { protocol: 'BOX_TRUSTED_CREATE_V1', route: '/box/trusted-create-v1', resource: 'BOX' },
  DRAFT_CREATE_V1: { protocol: 'DRAFT_CREATE_V1', route: '/draft/create-v1', resource: 'DRAFT' },
  DRAFT_TRUSTED_CREATE_V1: { protocol: 'DRAFT_TRUSTED_CREATE_V1', route: '/draft/trusted-create-v1', resource: 'DRAFT' }
};
const MAX_LONG = '9223372036854775807';
function decimal(value, zero) {
  return typeof value === 'string' && (zero ? /^(0|[1-9]\d*)$/ : /^[1-9]\d*$/).test(value)
    && (value.length < 19 || (value.length === 19 && value <= MAX_LONG));
}
function failure(message, code) { const e = new Error(message); e.code = code; return e; }
function requireDecimal(value, zero) {
  if (!decimal(value, zero)) throw failure('保存标识或版本未确认，请重新打开原件；当前修改保留。', 'DRAWING_BASELINE_REQUIRED');
  return value;
}
function wireId(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (typeof value === 'number' && (!Number.isSafeInteger(value) || value <= 0)) return null;
  const id = String(value);
  return decimal(id, false) ? id : null;
}
function writeToken(value) { return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) ? value : null; }
function associationId(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw failure('关联作品标识无法精确表示，请重新打开。','INVALID_PAYLOAD');
  return requireDecimal(String(value), false);
}
function incrementRevision(value) {
  requireDecimal(value, true);
  if (value === MAX_LONG) throw failure('图纸版本已达上限，当前修改保留。', 'REVISION_OVERFLOW');
  const chars = value.split(''); let carry = 1;
  for (let i = chars.length - 1; i >= 0 && carry; i--) { const n = Number(chars[i]) + carry; chars[i] = String(n % 10); carry = n > 9 ? 1 : 0; }
  return (carry ? '1' : '') + chars.join('');
}
function utf8(text) {
  const bytes = [];
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const low = text.charCodeAt(++i);
      if (!(low >= 0xdc00 && low <= 0xdfff)) throw failure('保存文字编码无效。', 'INVALID_PAYLOAD');
      c = 0x10000 + ((c - 0xd800) << 10) + low - 0xdc00;
    } else if (c >= 0xdc00 && c <= 0xdfff) throw failure('保存文字编码无效。', 'INVALID_PAYLOAD');
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | c >> 6, 0x80 | c & 63);
    else if (c < 0x10000) bytes.push(0xe0 | c >> 12, 0x80 | c >> 6 & 63, 0x80 | c & 63);
    else bytes.push(0xf0 | c >> 18, 0x80 | c >> 12 & 63, 0x80 | c >> 6 & 63, 0x80 | c & 63);
  }
  return bytes;
}
function sha256(text) {
  const bytes = utf8(text), bits = bytes.length * 8;
  bytes.push(128); while (bytes.length % 64 !== 56) bytes.push(0);
  const high = Math.floor(bits / 0x100000000), low = bits >>> 0;
  [high, low].forEach(n => { bytes.push(n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255); });
  const k = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  const h = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const rotr = (n, b) => n >>> b | n << (32 - b);
  for (let offset = 0; offset < bytes.length; offset += 64) {
    const w = [];
    for (let i = 0; i < 16; i++) { const p = offset + i * 4; w[i] = (bytes[p] << 24 | bytes[p+1] << 16 | bytes[p+2] << 8 | bytes[p+3]) >>> 0; }
    for (let i = 16; i < 64; i++) { const a = w[i-15], b = w[i-2]; w[i] = (w[i-16] + (rotr(a,7)^rotr(a,18)^a>>>3) + w[i-7] + (rotr(b,17)^rotr(b,19)^b>>>10)) >>> 0; }
    let [a,b,c,d,e,f,g,j] = h;
    for (let i = 0; i < 64; i++) { const t1 = (j + (rotr(e,6)^rotr(e,11)^rotr(e,25)) + ((e&f)^(~e&g)) + k[i] + w[i]) >>> 0; const t2 = ((rotr(a,2)^rotr(a,13)^rotr(a,22)) + ((a&b)^(a&c)^(b&c))) >>> 0; j=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0; }
    [a,b,c,d,e,f,g,j].forEach((n,i) => { h[i]=(h[i]+n)>>>0; });
  }
  return h.map(n => n.toString(16).padStart(8,'0')).join('');
}
function supports(capability, operation) {
  const op = OPERATIONS[operation];
  return !!op && !!capability && capability.enabled === true && capability.requestHashVersion === 1
    && capability.identityHeader === 'X-Account-Identity' && capability.identityBinding === 'ACCOUNT_IDENTITY_V1'
    && Array.isArray(capability.protocols) && capability.protocols.includes(op.protocol);
}
function command(operation, requestId, payload, expectedRevision) {
  const op = OPERATIONS[operation];
  const trustedDraft = operation === 'DRAFT_TRUSTED_CREATE_V1';
  if (!op || !/^[A-Za-z0-9_-]{16,80}$/.test(requestId || '')) throw failure('保存请求标识无效。', 'INVALID_REQUEST_ID');
  if (operation === 'BOX_TRUSTED_CREATE_V1') {
    if (!payload || Object.keys(payload).some(k => !['protocol','requestId','name','source'].includes(k)))
      throw failure('可信保存请求包含未支持字段，当前图纸保留。', 'INVALID_PAYLOAD');
    const name = String(payload.name || '').trim(), s = payload.source;
    if (!name || name.length > 128 || !s || Object.keys(s).some(k => !['type','id','version'].includes(k))
        || !['TASK','HISTORY','DRAFT'].includes(s.type)) throw failure('保存来源或名称未确认，请重新打开原件。', 'INVALID_PAYLOAD');
    const id = s.type === 'TASK' ? s.id : associationId(s.id);
    if (typeof id !== 'string' || (s.type === 'TASK' && !/^[A-Za-z0-9_-]{1,100}$/.test(id)))
      throw failure('保存来源标识无效。', 'INVALID_PAYLOAD');
    const version = s.version == null ? null : writeToken(s.version);
    if (s.version != null && !version || s.type !== 'HISTORY' && !version)
      throw failure('保存来源版本未确认，请重新打开原件；当前内容保留。', 'SOURCE_VERSION_REQUIRED');
    return { protocol: op.protocol, requestId, name, source: { type: s.type, id, version } };
  }
  if (!payload || (!trustedDraft && (payload.sourceBoxId != null || payload.sourceHistoryId != null)) || payload.historyId || payload.taskId || payload.sourceTaskId || payload.snapshotMeta || payload.saveKey || payload.processMeta || payload.privateSourceKey || payload.privatePreviewKey
      || (!trustedDraft && ['AI','EDIT','TASK','HISTORY'].includes(payload.sourceType))) throw failure('此来源需要专用保存流程，当前内容已保留。', 'UNSUPPORTED_SOURCE');
  if (payload.backgroundState) throw failure('云端不支持背景图层；请先明确选择仅保存图纸。', 'BACKGROUND_NOT_SUPPORTED');
  if (operation !== 'BOX_DRAWING_UPDATE_V2' && payload.sourceUrl) throw failure(SOURCE_URL_MESSAGE, 'SOURCE_URL_NOT_SUPPORTED');
  const source = payload.drawing || payload;
  const drawing = { brand: String(source.brand || '').trim(), colorCount: source.colorCount,
    gridSize: source.gridSize, mappedPixelData: source.mappedPixelData };
  if (!drawing.brand || !Number.isInteger(drawing.colorCount) || !Number.isInteger(drawing.gridSize)
      || typeof drawing.mappedPixelData !== 'string' || !drawing.mappedPixelData) throw failure('图纸数据未准备完成。', 'INVALID_PAYLOAD');
  const body = { protocol: op.protocol, requestId, drawing };
  if (operation === 'BOX_DRAWING_UPDATE_V2') {
    body.id = requireDecimal(payload.id, false);
    body.expectedDrawingRevision = requireDecimal(expectedRevision === undefined ? payload.expectedDrawingRevision : expectedRevision, true);
  } else {
    if (payload.id != null) throw failure('新增请求不能覆盖现有作品。', 'INVALID_PAYLOAD');
    body.name = String(payload.name || '').trim();
    if (!body.name || body.name.length > 128) throw failure('请输入 1 至 128 字的名称。', 'INVALID_PAYLOAD');
    if (operation === 'BOX_CREATE_V1') {
      body.sourceType = payload.sourceType || 'DRAW';
      if (!['DRAW','LOCAL'].includes(body.sourceType)) throw failure('此来源暂不支持普通保存。', 'UNSUPPORTED_SOURCE');
      body.draftId = payload.draftId == null ? null : associationId(payload.draftId);
      body.sourceUrl = payload.sourceUrl == null ? '' : payload.sourceUrl;
    } else if (trustedDraft) {
      if (payload.sourceType && payload.sourceType !== 'EDIT') throw failure('可信草稿需要保留编辑来源。', 'UNSUPPORTED_SOURCE');
      if ((payload.sourceBoxId == null) === (payload.sourceHistoryId == null)) {
        throw failure('请指定一个已验证的编辑来源。', 'UNSUPPORTED_SOURCE');
      }
      body.sourceType = 'EDIT';
      if (payload.sourceBoxId != null) body.sourceBoxId = associationId(payload.sourceBoxId);
      else body.sourceHistoryId = associationId(payload.sourceHistoryId);
      body.boxId = payload.boxId == null ? null : associationId(payload.boxId);
    } else {
      if (payload.sourceType && payload.sourceType !== 'DRAW') throw failure('此来源暂不支持普通草稿。', 'UNSUPPORTED_SOURCE');
      body.boxId = payload.boxId == null ? null : associationId(payload.boxId);
    }
  }
  return body;
}
function canonical(operation, body) {
  const normalized = command(operation, body.requestId, body);
  if (body.protocol !== normalized.protocol) throw failure('保存协议不匹配。', 'INVALID_PROTOCOL');
  if (operation === 'BOX_TRUSTED_CREATE_V1') {
    const s = normalized.source;
    return 'BEAN_SAVE_HASH_V1\n' + [normalized.protocol, operation, normalized.name, s.type, s.id, s.version]
      .map(value => value === null ? 'n;' : 's' + utf8(value).length + ':' + value).join('');
  }
  const d = normalized.drawing;
  let fields = [[normalized.protocol,'s'],[operation,'s']];
  if (operation === 'BOX_DRAWING_UPDATE_V2') fields.push([normalized.id,'s'],[normalized.expectedDrawingRevision,'s']);
  else fields.push([normalized.name,'s'],[operation === 'DRAFT_CREATE_V1' ? 'DRAW' : normalized.sourceType,'s']);
  fields.push([d.brand,'s'],[d.colorCount,'i'],[d.gridSize,'i'],[d.mappedPixelData,'s']);
  if (operation === 'BOX_CREATE_V1') fields.push([normalized.draftId,'s'],[normalized.sourceUrl,'s']);
  if (operation === 'DRAFT_CREATE_V1') fields.push([normalized.boxId,'s'],['DEFAULT_30_DAYS_V1','s']);
  if (operation === 'DRAFT_TRUSTED_CREATE_V1') {
    const source = normalized.sourceBoxId || 'HISTORY:' + normalized.sourceHistoryId;
    fields.push([source,'s'],[normalized.boxId,'s'],['DEFAULT_30_DAYS_V1','s']);
  }
  return 'BEAN_SAVE_HASH_V1\n' + fields.map(([value,type]) => value === null ? 'n;' : type + utf8(String(value)).length + ':' + String(value)).join('');
}
function drawingSignature(payload) {
  return JSON.stringify({ brand: payload.brand, colorCount: payload.colorCount, gridSize: payload.gridSize, mappedPixelData: payload.mappedPixelData });
}
function payloadHash(operation, body) { return sha256(canonical(operation, body)); }
function makePending(operation, body, ownerKey, context) {
  const identity = accountIdentity.parseOwnerKey(ownerKey);
  if (!identity) throw failure('账号身份备份尚未就绪；旧备份仍保留，请重新登录后重试。', 'ACCOUNT_IDENTITY_REQUIRED');
  const bodyText = JSON.stringify(body);
  return { version: 2, ownerKey, accountIdentity: identity.accountIdentity, operation, protocol: body.protocol, requestId: body.requestId,
    hashVersion: 1, payloadSha256: payloadHash(operation,body), body: JSON.parse(bodyText), bodyText,
    hadUnknown: false, context: context || {} };
}
function restorePending(value, ownerKey) {
  try {
    const identity = accountIdentity.parseOwnerKey(ownerKey);
    if (!identity || !value || value.version !== 2 || value.ownerKey !== ownerKey || value.accountIdentity !== identity.accountIdentity || value.hashVersion !== 1
        || !OPERATIONS[value.operation] || value.protocol !== OPERATIONS[value.operation].protocol
        || typeof value.bodyText !== 'string') return null;
    const body = JSON.parse(value.bodyText);
    if (JSON.stringify(value.body) !== value.bodyText || body.requestId !== value.requestId || body.protocol !== value.protocol
        || payloadHash(value.operation,body) !== value.payloadSha256) return null;
    return { ...value, body, context: { ...value.context }, hadUnknown: value.hadUnknown === true };
  } catch (_) { return null; }
}
// Transport errors and a 404 lookup are never proof that a write failed.
// Only release the first dispatch on a structured, pre-execution refusal.
function firstDispatchRefused(error) {
  if (!error || error.errorKey === 'ACCOUNT_IDENTITY_INVALID') return false;
  if (error.statusCode === 401 || error.message === 'UNAUTHORIZED') return true;
  const data = error.data;
  return !!(error.statusCode === 400 && data && data.terminal === false
    && error.errorKey === data.errorKey && ['INVALID_REQUEST', 'SOURCE_URL_NOT_SUPPORTED'].includes(data.errorKey));
}
function receiptStillCurrent(receipt) {
  const box = receipt.resourceType === 'BOX';
  const current = box ? receipt.currentDrawingRevision : receipt.currentDraftWriteRevision;
  // A draft starts at write_revision zero. Renaming/linking also advances this
  // revision, so keep the local copy if the earlier snapshot cannot be proven.
  if (current == null) return receipt.replayed !== true;
  return !!decimal(current, true) && current === (box ? receipt.committedDrawingRevision : '0');
}
function validateReceipt(pending, receipt) {
  const identity = accountIdentity.parseOwnerKey(pending && pending.ownerKey);
  if (!identity || pending.version !== 2 || identity.accountIdentity !== pending.accountIdentity || !receipt || receipt.accountIdentity !== pending.accountIdentity
      || receipt.terminal !== true || receipt.protocol !== pending.protocol
      || receipt.operation !== pending.operation || receipt.requestId !== pending.requestId
      || receipt.hashVersion !== 1 || receipt.payloadSha256 !== pending.payloadSha256) return null;
  if (receipt.outcome === 'REJECTED') {
    return typeof receipt.errorKey === 'string' && receipt.errorKey && typeof receipt.recordedAt === 'string' && receipt.recordedAt
      ? { ...receipt } : null;
  }
  if (receipt.outcome !== 'COMMITTED' || receipt.resourceType !== OPERATIONS[pending.operation].resource
      || !decimal(receipt.id, false) || typeof receipt.committedAt !== 'string' || !receipt.committedAt) return null;
  if (receipt.resourceType === 'BOX' && !decimal(receipt.committedDrawingRevision,true)) return null;
  if (pending.operation === 'BOX_DRAWING_UPDATE_V2' && pending.body.expectedDrawingRevision === MAX_LONG) return null;
  if (pending.operation === 'BOX_DRAWING_UPDATE_V2'
      && (receipt.id !== pending.body.id || receipt.committedDrawingRevision !== incrementRevision(pending.body.expectedDrawingRevision))) return null;
  if (pending.operation === 'BOX_CREATE_V1' && receipt.committedDrawingRevision !== '0') return null;
  return { ...receipt };
}
function requestHeaders(pending) {
  const identity = accountIdentity.parseOwnerKey(pending && pending.ownerKey);
  if (!identity || pending.version !== 2 || identity.accountIdentity !== pending.accountIdentity) throw failure('原保存请求的账号身份未确认，旧备份保留。', 'ACCOUNT_IDENTITY_REQUIRED');
  return { 'X-Account-Identity': pending.accountIdentity };
}
function randomRequestId(runtime) {
  return new Promise((resolve,reject) => {
    if (!runtime || typeof runtime.getRandomValues !== 'function') { reject(failure('当前微信版本无法生成安全保存标识，请升级后重试；画板仍保留。','SECURE_RANDOM_UNAVAILABLE')); return; }
    const fail = () => reject(failure('安全保存标识未生成，尚未发送。请重试或先导出。','SECURE_RANDOM_UNAVAILABLE'));
    const success = result => { try { const bytes = new Uint8Array(result.randomValues); if (bytes.length !== 16) return fail(); resolve(Array.from(bytes).map(n=>n.toString(16).padStart(2,'0')).join('')); } catch (_) { fail(); } };
    try { runtime.getRandomValues({ length:16, success, fail }); } catch (_) { fail(); }
  });
}
module.exports = { OPERATIONS, decimal, wireId, writeToken, incrementRevision, utf8, sha256, canonical, supports, command, payloadHash, drawingSignature,
  makePending, restorePending, validateReceipt, firstDispatchRefused, receiptStillCurrent, randomRequestId, requestHeaders, SOURCE_URL_MESSAGE };
