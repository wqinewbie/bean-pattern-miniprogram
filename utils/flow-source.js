// Selected images are shared between creation modes only in this session.
const storage = require('./storage');
const identity = require('./account-identity');
let entry = null;
const owner = () => storage.get(storage.KEYS.SESSION_ID, '');
function read() {
  if (!entry || entry.owner !== owner() || !identity.matches(entry.identitySnapshot)) { entry = null; return null; }
  return { ...entry.source, original: entry.source.original && { ...entry.source.original,
    info: { ...entry.source.original.info } } };
}
function remember(source, expectedOwner = owner()) {
  if (expectedOwner !== owner() || !source || !source.imageUrl) return false;
  entry = { owner: expectedOwner, identitySnapshot: identity.capture(), source: {
    imageUrl: String(source.imageUrl), cropped: source.cropped === true,
    width: Number(source.width) || 0, height: Number(source.height) || 0,
    original: source.original && source.original.path ? {
      path: String(source.original.path), info: { ...source.original.info }
    } : null
  } };
  return true;
}
function clear() { entry = null; }
module.exports = { read, remember, clear };
