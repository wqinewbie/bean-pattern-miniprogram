// A kit's display name and number of colors are not stable material identifiers.
// The server accepts either one brand catalog or the complete fixed MARD contract.
const STANDARD = 'standard-mard';
function options(brand, kits, fromAi) {
  const regular = (Array.isArray(kits) ? kits : []).filter(k =>
    k && /^[1-9]\d*$/.test(String(k.id)) && Number.isInteger(Number(k.colorCount))
    && Number(k.colorCount) > 0 && Number(k.colorCount) <= 512
    && (k.colorTotal == null || Number(k.colorTotal) === Number(k.colorCount)));
  if (brand !== 'MARD') return regular;
  const fixed = { id: STANDARD, name: '标准 291 色', colorCount: 291, colorTotal: 291 };
  return fromAi ? [fixed] : regular.concat(fixed);
}

function verified(kit, rows) {
  if (!kit || !Array.isArray(rows) || !rows.length || rows.length !== Number(kit.colorCount)) return false;
  const codes = new Set();
  return rows.every(row => {
    if (!row || typeof row.code !== 'string' || !row.code.trim() || codes.has(row.code)
        || !/^#[0-9A-F]{6}$/i.test(row.hex)) return false;
    codes.add(row.code);
    return ['r', 'g', 'b'].every((channel, i) => row[channel] == null ||
      row[channel] === parseInt(row.hex.slice(i * 2 + 1, i * 2 + 3), 16));
  });
}

const key = row => row.code + '|' + row.hex.toUpperCase();
const signature = rows => new Set(rows.map(key));
const covers = (keys, source) => source.every(row => keys.has(key(row)));
const fixed = kit => kit.id === STANDARD;

// Complete drawings may span several physical kits within a brand. Never mix
// their union with the engine's separately versioned MARD RGB values.
function match(available, source, preferredId) {
  const candidates = available.filter(item => item && verified(item.kit, item.rows));
  const live = new Set();
  for (const { kit, rows } of candidates) {
    if (!fixed(kit)) for (const row of rows) live.add(key(row));
  }
  const liveFits = covers(live, source);
  const ranked = [];
  for (const { kit, rows } of candidates) {
    const keys = signature(rows);
    if (fixed(kit) ? !covers(keys, source) : !liveFits) continue;
    const matched = source.filter(row => keys.has(key(row))).length;
    ranked.push({ kit, rows, matched, preferred: String(kit.id) === String(preferredId) });
  }
  ranked.sort((a, b) => Number(b.preferred) - Number(a.preferred)
    || b.matched - a.matched || a.rows.length - b.rows.length
    || String(a.kit.id).localeCompare(String(b.kit.id)));
  return ranked[0] || null;
}

function canSwitch(previous, next, rows, source) {
  return !source.length || (previous && fixed(previous) === fixed(next)) || covers(signature(rows), source);
}

module.exports = { STANDARD, options, verified, match, canSwitch };
