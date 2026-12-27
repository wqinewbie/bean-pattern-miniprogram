const identity = require('./account-identity');
const storage = require('./storage');
const QUOTE_ID = /^[A-Za-z0-9._:-]{1,96}$/;

function key() {
  const buyer = identity.current();
  return buyer ? 'ai_pass_submission_v1_' + buyer.id + '_' + buyer.accountIdentity : '';
}

function current() {
  const slot = key();
  const quoteId = slot && storage.get(slot, '');
  return typeof quoteId === 'string' && QUOTE_ID.test(quoteId) ? { slot, quoteId } : null;
}

function save(quoteId) {
  const slot = key();
  if (!slot || typeof quoteId !== 'string' || !QUOTE_ID.test(quoteId)) return null;
  const previous = current();
  if (previous && previous.quoteId !== quoteId) return null;
  storage.set(slot, quoteId);
  return storage.get(slot, '') === quoteId ? { slot, quoteId } : null;
}

function remove(receipt) {
  if (receipt && receipt.slot === key() && storage.get(receipt.slot, '') === receipt.quoteId) storage.remove(receipt.slot);
}

module.exports = { current, save, remove };
