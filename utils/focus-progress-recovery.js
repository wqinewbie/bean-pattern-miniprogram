const protocol = require('./save-protocol');
const accountIdentity = require('./account-identity');

const SCHEMA = 'FOCUS_PROGRESS_RECOVERY_V1';
const copy = value => JSON.parse(JSON.stringify(value));
const text = value => JSON.stringify(value);
function failure(code) { const error = new Error(code); error.code = code; return error; }
function sameIdentity(a, b) { return !!a && !!b && a.id === b.id && a.accountIdentity === b.accountIdentity; }
function key(identity, boxId) {
  const owner = accountIdentity.profileBinding(identity), id = protocol.wireId(boxId);
  if (!id) throw failure('PROGRESS_RECOVERY_INVALID');
  return 'focus_progress_recovery_v1_user_' + owner.id + '_identity_' + owner.accountIdentity + '_box_' + id;
}
function validate(record, identity, boxId) {
  try {
    if (!record || record.schema !== SCHEMA || !Number.isSafeInteger(record.revision) || record.revision < 1
        || !sameIdentity(accountIdentity.profileBinding(record.identity), identity) || record.boxId !== boxId
        || !protocol.writeToken(record.progressWriteToken)) throw Error();
    const view = record.view, grid = view && view.mappedPixelData;
    if (!view || protocol.wireId(view.boxId) !== boxId || !protocol.decimal(view.drawingRevision, true)
        || !Array.isArray(grid) || !grid.length || grid.length > 200 || !Array.isArray(grid[0])
        || !grid[0].length || grid[0].length > 200 || !grid.every(row => Array.isArray(row) && row.length === grid[0].length)
        || !Array.isArray(view.colorStats)) throw Error();
    const snapshot = value => {
      if (!value || value.boxId !== boxId || value.expectedDrawingRevision !== view.drawingRevision
          || typeof value.focusProgress !== 'string' || value.progressData !== value.focusProgress) throw Error();
      const progress = JSON.parse(value.focusProgress), map = progress && progress.completedMap;
      if (!map || typeof map !== 'object' || Array.isArray(map) || Object.keys(progress).length !== 1
          || Object.keys(map).some(k => map[k] !== true)) throw Error();
      const canonical = {}; Object.keys(map).sort().forEach(k => { canonical[k] = true; });
      if (text({ completedMap: canonical }) !== value.focusProgress) throw Error();
      let total = 0, completed = 0;
      grid.forEach(row => row.forEach(cell => { if (cell && !cell.isExternal) { total++; if (map[cell.id]) completed++; } }));
      if (value.focusCompletedCells !== completed || value.focusTotalCells !== total) throw Error();
      const allowed = ['boxId', 'expectedDrawingRevision', 'focusProgress', 'progressData', 'focusCompletedCells', 'focusTotalCells'];
      if (Object.keys(value).some(k => !allowed.includes(k))) throw Error();
    };
    snapshot(JSON.parse(record.acknowledgedProgress));
    if (record.waiting !== null) snapshot(record.waiting);
    if (record.dispatched !== null) {
      snapshot(record.dispatched.snapshot);
      const body = record.dispatched.body;
      if (!body || !protocol.writeToken(body.expectedProgressWriteToken)
          || body.expectedProgressWriteToken !== record.progressWriteToken
          || text(body) !== text({ ...record.dispatched.snapshot, expectedProgressWriteToken: body.expectedProgressWriteToken })) throw Error();
    }
    return copy(record);
  } catch (_) { throw failure('PROGRESS_RECOVERY_INVALID'); }
}
function readSlot(runtime, storageKey) {
  try {
    const info = runtime.getStorageInfoSync();
    if (!info || !Array.isArray(info.keys) || info.keys.some(name => typeof name !== 'string')) throw Error();
    const exists = info.keys.includes(storageKey), value = runtime.getStorageSync(storageKey);
    if (!exists && value !== '' && value !== undefined) throw Error();
    return { exists, value };
  } catch (_) { throw failure('PROGRESS_RECOVERY_STORAGE'); }
}
function open(runtime, identity, boxId) {
  const owner = accountIdentity.profileBinding(identity), id = protocol.wireId(boxId);
  const slot = { key: key(owner, id), identity: owner, boxId: id, exists: false, expected: '', revision: 0 };
  const stored = readSlot(runtime, slot.key), raw = stored.value;
  // Existing falsy values are damaged records, never an empty-slot grant.
  if (!stored.exists) return { slot, record: null };
  const record = validate(raw, owner, id);
  slot.exists = true; slot.expected = text(raw); slot.revision = record.revision;
  return { slot, record };
}
function persist(runtime, slot, value) {
  if (!slot || !sameIdentity(accountIdentity.current(), slot.identity)) throw failure('PROGRESS_RECOVERY_IDENTITY');
  const stored = readSlot(runtime, slot.key), raw = stored.value;
  // This is a synchronous stale-slot check in one active JS context, not a
  // cross-process storage CAS. Never overwrite a record changed by another page.
  if (stored.exists !== slot.exists || (stored.exists ? text(raw) : '') !== slot.expected)
    throw failure('PROGRESS_RECOVERY_CHANGED');
  const record = validate({ ...value, schema: SCHEMA, identity: slot.identity, boxId: slot.boxId,
    revision: slot.revision + 1 }, slot.identity, slot.boxId);
  try {
    runtime.setStorageSync(slot.key, record);
    const written = readSlot(runtime, slot.key), actual = written.value;
    if (!written.exists) throw Error();
    validate(actual, slot.identity, slot.boxId);
    if (text(actual) !== text(record)) throw Error();
  } catch (_) { throw failure('PROGRESS_RECOVERY_STORAGE'); }
  slot.exists = true; slot.expected = text(record); slot.revision = record.revision;
  return record;
}
module.exports = { open, persist, sameIdentity };
