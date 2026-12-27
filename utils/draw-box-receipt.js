// A BOX receipt describes a submitted snapshot. It never grants update ownership.
const validId = value => /^[1-9]\d{0,18}$/.test(String(value || ''));
function contentSignature(payload) {
  if (!payload || typeof payload.name !== 'string' || typeof payload.brand !== 'string'
      || typeof payload.mappedPixelData !== 'string' || !payload.mappedPixelData
      || !Number.isInteger(payload.colorCount) || !Number.isInteger(payload.gridSize)) return '';
  return JSON.stringify({ name: payload.name, brand: payload.brand,
    colorCount: payload.colorCount, gridSize: payload.gridSize,
    mappedPixelData: payload.mappedPixelData });
}
function confirmed(id, payload, recoveryKey) {
  const signature = contentSignature(payload);
  return validId(id) && signature && recoveryKey
    ? { version: 1, id: String(id), name: payload.name, signature, recoveryKey } : null;
}
function restore(value, recoveryKey, ownedId, rawBaseline) {
  if (!value || value.version !== 1 || !validId(value.id) || !recoveryKey
      || value.recoveryKey !== recoveryKey || typeof value.name !== 'string'
      || typeof value.signature !== 'string') return null;
  if (ownedId && String(value.id) !== String(ownedId)) return null;
  try {
    const payload = JSON.parse(value.signature);
    if (payload.name !== value.name || contentSignature(payload) !== value.signature) return null;
    if (ownedId && payload.mappedPixelData !== rawBaseline) return null;
    return { version: 1, id: String(value.id), name: value.name,
      signature: value.signature, recoveryKey };
  } catch (_) { return null; }
}
module.exports = { contentSignature, confirmed, restore };
