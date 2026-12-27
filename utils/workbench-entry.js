// One-use compatibility handoff. No account identifier or image is persisted.
const storage = require('./storage');
const identity = require('./account-identity');
let pending = null;
const owner = () => storage.get(storage.KEYS.SESSION_ID, '');
function queue(options = {}) {
  let imageUrl = options.imageUrl || '';
  try { imageUrl = decodeURIComponent(imageUrl); } catch (_) {}
  pending = { owner: owner(), identitySnapshot: identity.capture(), mode: options.mode === 'direct' ? 'direct' : 'ai',
    imageUrl, cropped: options.cropped === '1' || options.cropped === true };
  const queued = pending;
  // A delayed switchTab failure must not consume a later tap or another account's intent.
  return () => { if (pending === queued) pending = null; };
}
function consume() {
  const next = pending; pending = null;
  return next && next.owner === owner() && identity.matches(next.identitySnapshot) ? next : null;
}
module.exports = { queue, consume };
