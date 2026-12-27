// Identity is confirmed by the authenticated endpoint on each open. In
// particular, never reuse an id-only key after an account has been recreated.
const identity = require('./account-identity');
const codec = require('./drawing-storage-codec');
const GUEST_KEY = 'draw_local_recovery_v2_guest';
async function resolveKey(scopedRequest, owner) {
  if (!owner) return GUEST_KEY;
  const before = identity.capture();
  const profile = await scopedRequest.get('/user/profile');
  if (!identity.matches(before) || before.session !== owner) throw new Error('SESSION_CHANGED');
  const binding = identity.acceptProfile(profile, owner);
  if (!identity.matches(before)) throw new Error('ACCOUNT_IDENTITY_MISMATCH');
  return identity.ownerKey(binding);
}
function nativeValue(key) {
  const value = wx.getStorageSync(key);
  if (value === '' || value == null) {
    const info = wx.getStorageInfoSync();
    if (info && Array.isArray(info.keys) && !info.keys.includes(key)) return null;
  } else {
    return value;
  }
  throw new Error('RECOVERY_UNREADABLE');
}

function validate(payload) {
  if (!payload || !payload.state || typeof payload.state !== 'object' || Array.isArray(payload.state)) {
    throw new Error('RECOVERY_UNREADABLE');
  }
  return payload;
}

function readEntry(key) {
  const compact = nativeValue(key + '_packed_v1');
  if (compact === null) {
    const plain = nativeValue(key);
    return { value: plain === null ? null : validate(plain), compact: false };
  }
  if (compact.version !== 1 || compact.ownerKey !== key
      || !(compact.previousHash === '' || /^[0-9a-f]{64}$/.test(compact.previousHash))) throw new Error('RECOVERY_UNREADABLE');
  return { value: validate(JSON.parse(codec.unpack(compact.data))), compact: true, previousHash: compact.previousHash };
}

function readSlot(key) { return readEntry(key).value; }

function plainHash(value) {
  return value === null ? '' : require('./save-protocol').sha256(JSON.stringify(value));
}

// Keep the original slot readable by earlier clients. A newer write from an
// earlier client is a separate recovery and survives cleanup of this one.
function writeSlot(key, payload, previous) {
  const data = codec.pack(JSON.stringify(payload));
  if (!previous.compact && typeof data === 'string') {
    wx.setStorageSync(key, payload);
  } else {
    const previousHash = previous.compact ? previous.previousHash : plainHash(previous.value);
    wx.setStorageSync(key + '_packed_v1', { version: 1, ownerKey: key, previousHash, data });
  }
}

function hasOtherCopy(key, entry) {
  if (!entry.compact) return false;
  try {
    const plain = nativeValue(key);
    return plain !== null && plainHash(plain) !== entry.previousHash;
  } catch (_) {
    // Still offer the verified dense checkpoint when its sibling cannot be read.
    return true;
  }
}

function removeSlot(key, expected) {
  const entry = readEntry(key);
  if (!entry.value || signature(entry.value) !== expected) return;
  if (entry.compact) {
    // Delete a superseded plain copy first. An interrupted cleanup still
    // leaves the newer checkpoint and its original pending request available.
    const plain = nativeValue(key);
    if (plain !== null && plainHash(plain) === entry.previousHash) {
      wx.removeStorageSync(key);
      if (nativeValue(key) !== null) return;
    }
    wx.removeStorageSync(key + '_packed_v1');
  } else {
    wx.removeStorageSync(key);
  }
}

function signature(value) {
  return value ? JSON.stringify({ state: value.state, materials: value.materials, provenance: value.provenance || {} }) : '';
}

module.exports = { resolveKey, GUEST_KEY, readSlot, readEntry, writeSlot, removeSlot, hasOtherCopy, signature };
