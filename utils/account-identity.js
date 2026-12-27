// Only login/profile responses authorize an identity. Stored metadata is used
// to detect a boundary, never to authorize a request or adopt an old drawing.
const storage = require('./storage');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const META_KEY = 'account_identity_v1';
let verifiedSession = '', binding = null, generation = 0;
let previous = storage.get(META_KEY, null);
function error() {
  const e = new Error('账号身份尚未确认，暂不能云端保存。画稿和旧备份仍保留，请重新登录后重试。');
  e.code = 'ACCOUNT_IDENTITY_REQUIRED'; return e;
}
function profileBinding(profile) {
  if (!profile || typeof profile.id === 'number' && !Number.isSafeInteger(profile.id)) throw error();
  const id = String(profile && profile.id || '');
  if (!/^[1-9]\d{0,18}$/.test(id) || id.length === 19 && id > '9223372036854775807'
      || typeof profile.accountIdentity !== 'string' || !UUID.test(profile.accountIdentity)) throw error();
  return { id, accountIdentity: profile.accountIdentity };
}
function same(a, b) { return !!a && !!b && a.id === b.id && a.accountIdentity === b.accountIdentity; }
function current() {
  return binding && verifiedSession && verifiedSession === storage.get(storage.KEYS.SESSION_ID, '') ? { ...binding } : null;
}
function epoch() { return generation; }
function capture() { return { session: storage.get(storage.KEYS.SESSION_ID, ''), epoch: generation }; }
function matches(snapshot) {
  return !!snapshot && snapshot.session === storage.get(storage.KEYS.SESSION_ID, '') && snapshot.epoch === generation;
}
function clear() { verifiedSession = ''; binding = null; generation++; }
function clearMemoryCaches() {
  try {
    const app = typeof getApp === 'function' ? getApp() : null;
    if (!app || !app.globalData) return;
    if (typeof app.clearProfilePrefetch === 'function') app.clearProfilePrefetch();
    app.globalData.resultDataMap = {}; app.globalData.pendingResultData = null;
    delete app.globalData.tempBetaRetry;
  } catch (_) {}
}
function acceptProfile(profile, expectedSession) {
  const session = storage.get(storage.KEYS.SESSION_ID, '');
  if (!session || expectedSession !== session) throw new Error('SESSION_CHANGED');
  let next;
  try { next = profileBinding(profile); }
  catch (e) {
    if (binding) clear(); else verifiedSession = '';
    clearMemoryCaches(); throw e;
  }
  if (previous && !same(previous, next)) { generation++; clearMemoryCaches(); }
  binding = next; verifiedSession = session; previous = next;
  storage.set(META_KEY, next);
  return { ...next };
}
function acceptLogin(result, session) {
  const profile = { ...result, ...(result && result.profile || {}) };
  profileBinding(profile); // Reject a legacy response before publishing its token.
  if (!session) throw error();
  storage.set(storage.KEYS.SESSION_ID, session);
  if (storage.get(storage.KEYS.SESSION_ID, '') !== session) throw error();
  return acceptProfile(profile, session);
}
function ownerKey(value) {
  const valid = profileBinding(value);
  return 'draw_local_recovery_v3_user_' + valid.id + '_identity_' + valid.accountIdentity;
}
function parseOwnerKey(key) {
  const match = /^draw_local_recovery_v3_user_([1-9]\d{0,18})_identity_([0-9a-f-]{36})(?:_guest_claim)?$/.exec(key || '');
  if (!match) return null;
  try { return profileBinding({ id: match[1], accountIdentity: match[2] }); } catch (_) { return null; }
}
function hasIsolatedRecovery(key) {
  try {
    const keys = wx.getStorageInfoSync().keys || [];
    return keys.some(name => /^draw_local_recovery_v[123](?:_|$)/.test(name)
      && name !== 'draw_local_recovery_v2_guest' && name !== key && name !== key + '_guest_claim'
      && !name.startsWith(key + '_'));
  } catch (_) { return false; }
}
module.exports = { profileBinding, current, epoch, capture, matches, clear, clearMemoryCaches,
  acceptProfile, acceptLogin, ownerKey, parseOwnerKey, hasIsolatedRecovery };
