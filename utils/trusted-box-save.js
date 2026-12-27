const protocol = require('./save-protocol');
const recovery = require('./pattern-recovery');
const durable = require('./save-protocol-storage');

// Freeze the displayed source before any profile/capability/random await. A
// draft baseline comes from the read that displayed it, never a save-time GET.
async function save(api, owner, source, name, runtime, isCurrent, automaticName = false) {
  const payload = protocol.command('BOX_TRUSTED_CREATE_V1', 'fingerprint_only_0001', { name, source });
  const document = protocol.sha256(JSON.stringify(payload.source));
  const ownerKey = await recovery.resolveKey(api, owner);
  if (!isCurrent()) throw new Error('OPERATION_CANCELLED');
  return durable.saveResult(api, ownerKey, { name: payload.name, source: payload.source }, runtime,
    isCurrent, document, 'BOX_TRUSTED_CREATE_V1', automaticName);
}
module.exports = { save };
