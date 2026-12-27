// The library thumbnail and the draft editor use a saved six-digit hex when present.
// Derive display channels from the same value without changing the stored snapshot.
function withMaterialRgb(cell) {
  if (!cell || cell.isExternal || typeof cell.hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(cell.hex)) return cell;
  const rgb = parseInt(cell.hex.slice(1), 16);
  const r = rgb >>> 16, g = (rgb >>> 8) & 255, b = rgb & 255;
  if (cell.r === r && cell.g === g && cell.b === b) return cell;
  return { ...cell, r, g, b };
}

// Material identity includes its RGB because older kits can reuse a code.
function savedMaterialNames(palette) {
  const names = new Map();
  for (const color of palette || []) {
    if (!color) continue;
    const id = color.id || color.name;
    const hex = color.hex || ('#' + [color.r, color.g, color.b].map(n => Number(n).toString(16).padStart(2, '0')).join(''));
    const key = id + '|' + String(hex).toUpperCase();
    if (id && !names.has(key)) names.set(key, color.name || id);
  }
  return names;
}

function indexSavedMaterials(rows) {
  const indices = new Map();
  const colorPalette = [];
  const gridData = (rows || []).map((row, y) => (row || []).map((cell, x) => {
    if (!cell || cell.isExternal) return -1;
    let hex = cell.hex || '';
    if (!hex && [cell.r, cell.g, cell.b].every(n => Number.isInteger(n) && n >= 0 && n <= 255)) {
      hex = '#' + [cell.r, cell.g, cell.b].map(n => n.toString(16).padStart(2, '0')).join('');
    }
    const key = String(cell.id || cell.name || '') + '|' + (hex ? String(hex).toUpperCase() : [cell.r, cell.g, cell.b].join(','));
    let index = indices.get(key);
    if (index === undefined) {
      const color = withMaterialRgb(cell);
      index = colorPalette.length;
      indices.set(key, index);
      colorPalette.push({ index, id: color.id || '', name: color.name || '', hex,
        r: Number(color.r), g: Number(color.g), b: Number(color.b), count: 0 });
    }
    const material = colorPalette[index];
    const name = cell.name || cell.id;
    if (name && name !== (material.name || material.id)) {
      if (!material.namesByOffset) material.namesByOffset = {};
      material.namesByOffset[y * rows[0].length + x] = name;
    }
    material.count++;
    return index;
  }));
  return { gridData, colorPalette };
}

function sameIndexedDrawing({ gridData, colorPalette }, next) {
  // Both palettes are indexed in row-major order of first appearance.
  return gridData.length === next.gridData.length && colorPalette.length === next.colorPalette.length
    && colorPalette.every((color, i) => {
      const other = next.colorPalette[i];
      return (color.id || color.name) === (other.id || other.name)
        && color.r === other.r && color.g === other.g && color.b === other.b;
    })
    && gridData.every((row, y) => row.length === next.gridData[y].length
      && row.every((color, x) => color === next.gridData[y][x]));
}

// Numbers in indexed grids are palette positions. Legacy text cells may
// instead contain a position, material code, display name or RGB hex.
function savedMaterialLookup(palette) {
  const aliases = new Map();
  (palette || []).forEach((color, index) => {
    if (!color) return;
    for (const alias of [index, color.id, color.name, color.hex && String(color.hex).toUpperCase()]) {
      if (alias == null || alias === '') continue;
      const key = String(alias);
      if (!aliases.has(key)) aliases.set(key, color);
      else if (aliases.get(key) !== color) aliases.set(key, null);
    }
  });
  return value => {
    if (value && typeof value === 'object') return value;
    if (Number.isInteger(value) && value >= 0 && palette && palette[value]) return palette[value];
    const key = String(value);
    return aliases.has(key) ? aliases.get(key) : aliases.get(key.toUpperCase());
  };
}

function isReadableMaterial(color) {
  return !!(color && typeof color === 'object' && (color.hex ? /^#[0-9a-f]{6}$/i.test(color.hex)
    : ['r', 'g', 'b'].every(key => Number.isInteger(color[key]) && color[key] >= 0 && color[key] <= 255)));
}

module.exports = { isReadableMaterial, withMaterialRgb, indexSavedMaterials, sameIndexedDrawing, savedMaterialLookup, savedMaterialNames };
