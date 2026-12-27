// Keep the exact JSON text, including escaped JSON inside pending requests.
// Each repeated bead object usually starts with the same material fragment.
const PACK_AT = 256 * 1024;
const MAX_LENGTH = 64 * 1024 * 1024;
const FORMAT = 'drawing-fragments-v1';

function checksum(text) {
  let hash = 2166136261;
  const multiply = Math.imul;
  for (let i = 0; i < text.length; i++) hash = multiply(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
}

function pack(text) {
  if (text.length < PACK_AT || text.length > MAX_LENGTH) return text;
  const indices = new Map(), dictionary = [], refs = [];
  for (const fragment of text.split('{')) {
    if (!indices.has(fragment)) {
      indices.set(fragment, dictionary.length);
      dictionary.push(fragment);
    }
    refs.push(indices.get(fragment));
  }
  const packed = { format: FORMAT, length: text.length, checksum: checksum(text), dictionary, refs };
  return JSON.stringify(packed).length < text.length ? packed : text;
}

function unpack(value) {
  if (typeof value === 'string') return value;
  if (!value || value.format !== FORMAT || !Number.isSafeInteger(value.length)
      || value.length <= 0 || value.length > MAX_LENGTH
      || !Array.isArray(value.dictionary) || !Array.isArray(value.refs)
      || !value.refs.length || value.refs.length > value.length + 1) throw new Error('DRAWING_STORAGE_UNREADABLE');
  const { dictionary, refs } = value;
  let size = refs.length - 1;
  for (const id of refs) {
    if (!Number.isInteger(id) || id < 0 || id >= dictionary.length || typeof dictionary[id] !== 'string') {
      throw new Error('DRAWING_STORAGE_UNREADABLE');
    }
    size += dictionary[id].length;
    if (size > value.length) throw new Error('DRAWING_STORAGE_UNREADABLE');
  }
  if (size !== value.length) throw new Error('DRAWING_STORAGE_UNREADABLE');
  const text = refs.map(id => dictionary[id]).join('{');
  if (checksum(text) !== value.checksum) throw new Error('DRAWING_STORAGE_UNREADABLE');
  return text;
}

module.exports = { pack, unpack };
