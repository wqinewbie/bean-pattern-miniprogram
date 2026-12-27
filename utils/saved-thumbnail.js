const { withMaterialRgb, isReadableMaterial } = require('./material-color');

function canPaintMappedCell(cell) {
  if (cell == null || cell === -1 || cell === '-1' || cell.isExternal === true) return true;
  if (isReadableMaterial(cell)) return true;
  // Some historical snapshots encode each RGB channel as a decimal string.
  if (typeof cell !== 'object' || cell.hex) return false;
  return [cell.r, cell.g, cell.b].every(n =>
    (Number.isInteger(n) || (typeof n === 'string' && /^\d{1,3}$/.test(n))) && Number(n) >= 0 && Number(n) <= 255);
}

function paintSavedThumbnail(entry, drawing) {
  if (!entry || !entry.node || !entry.width || !entry.height) return false;
  const { node: canvas, width, height } = entry;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getDeviceInfo ? wx.getDeviceInfo() : {};
  const dpr = Math.min(info.pixelRatio || 2, 2);

  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!canvas.width || !canvas.height) return false;

  const { grid, shape, mapped, palette } = drawing;
  const scale = Math.min(canvas.width / shape.width, canvas.height / shape.height);
  const dx = (canvas.width - shape.width * scale) / 2;
  const dy = (canvas.height - shape.height * scale) / 2;
  const colorIndexMap = new Map();
  palette.forEach((entry, index) => {
    if (entry) colorIndexMap.set(String(entry.index !== undefined ? entry.index : index), withMaterialRgb(entry));
  });

  for (let y = 0; y < shape.height; y++) {
    const top = Math.round(dy + y * scale);
    const bottom = Math.round(dy + (y + 1) * scale);
    for (let x = 0; x < shape.width; x++) {
      const value = grid[y][x];
      const cell = mapped ? withMaterialRgb(value) : colorIndexMap.get(String(value));
      if (!cell || cell.isExternal || cell.r == null || cell.g == null || cell.b == null) continue;
      const left = Math.round(dx + x * scale);
      const right = Math.round(dx + (x + 1) * scale);
      ctx.fillStyle = 'rgb(' + cell.r + ', ' + cell.g + ', ' + cell.b + ')';
      ctx.fillRect(left, top, right - left, bottom - top);
    }
  }
  return true;
}

module.exports = { canPaintMappedCell, paintSavedThumbnail };
