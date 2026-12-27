const { withMaterialRgb } = require('../../utils/material-color');

// A code can refer to different physical colours in old/custom palettes.
// Never sort or annotate the canvas palette itself: the grid stores indices.
const SMALL_COUNT = 5;

function byCode(a, b) {
  const left = a.code.toUpperCase(), right = b.code.toUpperCase();
  const x = left.match(/\d+|\D+/g), y = right.match(/\d+|\D+/g);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] === y[i]) continue;
    if (/^\d/.test(x[i]) && /^\d/.test(y[i])) {
      const m = x[i].replace(/^0+(?=\d)/, ''), n = y[i].replace(/^0+(?=\d)/, '');
      if (m.length !== n.length) return m.length - n.length;
      if (m !== n) return m < n ? -1 : 1;
    } else return x[i] < y[i] ? -1 : 1;
  }
  if (x.length !== y.length) return x.length - y.length;
  return left < right ? -1 : left > right ? 1 : a.index - b.index;
}

function prepareKit(colors, total, brand) {
  if (!Array.isArray(colors) || !colors.length) return null;
  const items = [], seen = new Map();
  let count = 0;
  for (const entry of colors) {
    if (!entry || entry.isExternal || entry.count === 0) continue;
    const c = withMaterialRgb(entry), n = Number(c.count);
    if (!Number.isSafeInteger(n) || n < 1 || ![c.r, c.g, c.b].every(v => Number.isInteger(v) && v >= 0 && v <= 255)) return null;
    const hex = '#' + [c.r, c.g, c.b].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
    const id = String(c.id == null ? '' : c.id).trim();
    const code = /^[\w.#-]{1,32}$/.test(id) ? id : hex;
    const key = code + '|' + hex;
    count += n;
    if (seen.has(key)) {
      seen.get(key).count += n;
    } else {
      const name = typeof c.name === 'string' && c.name !== code ? c.name.trim().slice(0, 40) : '';
      const item = { index: items.length, code, name, hex, count: n };
      items.push(item);
      seen.set(key, item);
    }
  }
  if (!count || count !== Number(total)) return null;
  const unique = new Set(), repeated = new Set();
  for (const item of items) {
    if (unique.has(item.code)) repeated.add(item.code);
    unique.add(item.code);
  }
  for (const item of items) item.note = repeated.has(item.code) ? item.hex : item.name;
  return { items, total: count, smallCount: items.filter(i => i.count <= SMALL_COUNT).length,
    brand: typeof brand === 'string' && /^[A-Za-z0-9_-]{1,18}$/.test(brand) ? brand.toUpperCase() : '' };
}

function rowsFor(kit, sort, smallOnly, checked) {
  const items = kit.items.filter(item => !smallOnly || item.count <= SMALL_COUNT);
  items.sort(sort === 'code' ? byCode : (a, b) => b.count - a.count || byCode(a, b));
  return items.map(item => ({ ...item, checked: checked.has(item.index) }));
}

// Explicitly copy only material codes, disambiguating RGB and counts.
// No source links, account metadata, design titles or arbitrary colour names.
function copyText(kit) {
  const heading = (kit.brand ? kit.brand + ' · ' : '') + kit.items.length + ' 色 / ' + kit.total + ' 颗';
  return [heading, ...kit.items.slice().sort(byCode).map(item =>
    item.code + (item.note === item.hex && item.code !== item.hex ? ' ' + item.hex : '') + ' × ' + item.count)].join('\n');
}

module.exports = { prepareKit, rowsFor, copyText, SMALL_COUNT };
