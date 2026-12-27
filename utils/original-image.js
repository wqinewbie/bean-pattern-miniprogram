const { wireId } = require('./save-protocol');

function savedSource(data) {
  const box = data.sourceType === 'BOX';
  const id = wireId(box ? data.boxId : data.sourceType === 'HISTORY' ? data.historyId : null);
  if (!id) return null;
  return {
    box, id, original: data.originalUrl || '', private: data.privateOriginal === true,
    task: String(data.sourceTaskId || ''), history: wireId(data.sourceHistoryId || data.originalHistoryId)
  };
}

// Read the authorized image for this record only. A renewed URL is not a new
// drawing revision and must never replace a grid, task or save baseline.
async function renew(page, source) {
  if (!source) throw new Error('ORIGINAL_UNAVAILABLE');
  const { box, id, original } = source;
  const data = await page._ownedRequest.get((box ? '/box/detail/' : '/history/detail/') + id);
  if (!data || wireId(data.id) !== id || (data.privateOriginal === true) !== source.private
      || (box && String(data.sourceTaskId || '') !== source.task)
      || (box && source.history && wireId(data.sourceHistoryId || data.historyId) !== source.history)) {
    throw new Error('ORIGINAL_SOURCE_CHANGED');
  }
  const url = source.private ? data.sourceUrl : data.originalImageUrl || data.inputImageUrl || data.sourceUrl;
  if (typeof url !== 'string' || !url) throw new Error('ORIGINAL_UNAVAILABLE');
  if (original ? url.split(/[?#]/, 1)[0] !== original.split(/[?#]/, 1)[0]
    : !source.private || !/^https:\/\//i.test(url)) throw new Error('ORIGINAL_SOURCE_CHANGED');
  return url;
}

async function forAlbum(page, original) {
  // A freshly converted local file does not need a second network round trip.
  if (!page.data.privateOriginal || /^(?:wxfile:\/\/|https?:\/\/(?:tmp|usr)\/|\/|[a-z]:[\\/])/i.test(original || '')) return original;
  return renew(page, savedSource(page.data));
}
module.exports = { savedSource, renew, forAlbum };
