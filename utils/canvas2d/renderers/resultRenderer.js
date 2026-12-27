const { withMaterialRgb } = require('../../material-color');
const { AI_LABEL_MIN_WIDTH, aiLabelHeight, drawAiExportLabel } = require('../../ai-export-label');
const RESULT_BACKGROUND = '#ECEEF1';

function hasGridMask(gridData, rows, cols) {
  return Array.isArray(gridData)
    && gridData.length === rows
    && rows > 0
    && gridData.every((row) => Array.isArray(row) && row.length === cols);
}

function flatRgbShape(rgbData, gridData, payload) {
  const count = rgbData.length / 3;
  if (!Number.isInteger(count) || count < 1) return null;
  const rows = Array.isArray(gridData) ? gridData.length : 0;
  const cols = rows && Array.isArray(gridData[0]) ? gridData[0].length : 0;
  if (cols > 0 && hasGridMask(gridData, rows, cols)) {
    // Saved grid geometry is authoritative. A conflicting RGB cache must fall
    // through to that grid, rather than silently truncate or reorder its cells.
    return rows * cols === count ? { rows, cols } : null;
  }
  const width = Number(payload.rgbWidth || 0);
  const height = Number(payload.rgbHeight || 0);
  if (width || height) {
    return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
      && width * height === count ? { rows: height, cols: width } : null;
  }
  // Historical square-only RGB has no geometry metadata. Only an exact square
  // is unambiguous; rounding would drop cells or invent white padding.
  const side = Math.sqrt(count);
  return Number.isInteger(side) ? { rows: side, cols: side } : null;
}

function paintCell(ctx, x, y, size, r, g, b) {
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(x, y, size, size);
}

function renderResult(ctx, payload = {}, env = {}) {
  const rgbData = payload.rgbData || [];
  const gridData = payload.gridData || [];
  const colorPalette = payload.colorPalette || [];
  const mappedPixelData = payload.mappedPixelData || [];
  const width = Number(env.width) || 512;
  const height = Number(env.height) || 512;

  const debugInfo = {
    width,
    height,
    rgbArray: Array.isArray(rgbData),
    rgbLen: Array.isArray(rgbData) ? rgbData.length : -1,
    rgbRowArray: Array.isArray(rgbData) && rgbData.length > 0 ? Array.isArray(rgbData[0]) : false,
    rgbColLen: Array.isArray(rgbData) && rgbData.length > 0 && Array.isArray(rgbData[0]) ? rgbData[0].length : -1,
    rgbCellArray: Array.isArray(rgbData) && rgbData.length > 0 && Array.isArray(rgbData[0]) && rgbData[0].length > 0 ? Array.isArray(rgbData[0][0]) : false,
    gridArray: Array.isArray(gridData),
    gridLen: Array.isArray(gridData) ? gridData.length : -1,
    paletteLen: Array.isArray(colorPalette) ? colorPalette.length : -1,
    branch: 'none'
  };

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = env.background || RESULT_BACKGROUND;
  ctx.fillRect(0, 0, width, height);

  if (Array.isArray(mappedPixelData) && mappedPixelData.length > 0
    && Array.isArray(mappedPixelData[0]) && mappedPixelData[0].length > 0) {
    const rows = mappedPixelData.length;
    const cols = mappedPixelData[0].length;
    const cell = Math.max(1, Math.floor(Math.min(width / cols, height / rows)));
    const startX = Math.floor((width - cell * cols) / 2);
    const startY = Math.floor((height - cell * rows) / 2);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const color = withMaterialRgb(mappedPixelData[y] && mappedPixelData[y][x]);
        if (!color || color.isExternal) continue;
        paintCell(ctx, startX + x * cell, startY + y * cell, cell,
          Number(color.r || 0), Number(color.g || 0), Number(color.b || 0));
      }
    }
    debugInfo.branch = 'mapped-grid';
    return { width, height, startX, startY, cellSize: cell, gridSize: Math.max(rows, cols), rows, cols, empty: false, debug: debugInfo };
  }

  const is2dRgb = Array.isArray(rgbData)
    && rgbData.length > 0
    && Array.isArray(rgbData[0])
    && rgbData[0].length > 0
    && Array.isArray(rgbData[0][0]);

  if (is2dRgb) {
    const rows = rgbData.length;
    const cols = rgbData[0].length;
    const cell = Math.max(1, Math.floor(Math.min(width / Math.max(1, cols), height / Math.max(1, rows))));
    const drawWidth = cell * cols;
    const drawHeight = cell * rows;
    const startX = Math.floor((width - drawWidth) / 2);
    const startY = Math.floor((height - drawHeight) / 2);
    const masked = hasGridMask(gridData, rows, cols);

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        if (masked && Number(gridData[y][x]) < 0) continue;
        const rgb = rgbData[y] ? rgbData[y][x] : null;
        const r = rgb && rgb.length > 0 ? Number(rgb[0]) : 255;
        const g = rgb && rgb.length > 1 ? Number(rgb[1]) : 255;
        const b = rgb && rgb.length > 2 ? Number(rgb[2]) : 255;
        paintCell(ctx, startX + x * cell, startY + y * cell, cell, r, g, b);
      }
    }

    debugInfo.branch = masked ? '2d-rgb-masked' : '2d-rgb';
    return { width, height, startX, startY, cellSize: cell, gridSize: Math.max(rows, cols), rows, cols, empty: false, debug: debugInfo };
  }

  const isFlatRgb = Array.isArray(rgbData)
    && rgbData.length > 0
    && typeof rgbData[0] === 'number';

  const flatShape = isFlatRgb ? flatRgbShape(rgbData, gridData, payload) : null;
  if (flatShape) {
    const { rows, cols } = flatShape;
    const cell = Math.max(1, Math.floor(Math.min(width / cols, height / rows)));
    const startX = Math.floor((width - cell * cols) / 2);
    const startY = Math.floor((height - cell * rows) / 2);
    const masked = hasGridMask(gridData, rows, cols);

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        if (masked && Number(gridData[y][x]) < 0) continue;
        const i = (y * cols + x) * 3;
        const r = Number(rgbData[i] == null ? 255 : rgbData[i]);
        const g = Number(rgbData[i + 1] == null ? 255 : rgbData[i + 1]);
        const b = Number(rgbData[i + 2] == null ? 255 : rgbData[i + 2]);
        paintCell(ctx, startX + x * cell, startY + y * cell, cell, r, g, b);
      }
    }

    debugInfo.branch = masked ? 'flat-rgb-masked' : 'flat-rgb';
    return { width, height, startX, startY, cellSize: cell, gridSize: Math.max(rows, cols), rows, cols, empty: false, debug: debugInfo };
  }

  const hasLegacyGrid = Array.isArray(gridData)
    && gridData.length > 0
    && Array.isArray(gridData[0])
    && Array.isArray(colorPalette)
    && colorPalette.length > 0;

  if (hasLegacyGrid) {
    const rows = gridData.length;
    const cols = gridData[0].length;
    const cell = Math.max(1, Math.floor(Math.min(width / Math.max(1, cols), height / Math.max(1, rows))));
    const drawWidth = cell * cols;
    const drawHeight = cell * rows;
    const startX = Math.floor((width - drawWidth) / 2);
    const startY = Math.floor((height - drawHeight) / 2);

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const idx = gridData[y] ? gridData[y][x] : -1;
        const color = idx >= 0 ? withMaterialRgb(colorPalette[idx]) : null;
        if (!color) continue;
        paintCell(
          ctx,
          startX + x * cell,
          startY + y * cell,
          cell,
          Number(color.r),
          Number(color.g),
          Number(color.b)
        );
      }
    }

    debugInfo.branch = 'legacy-grid';
    return { width, height, startX, startY, cellSize: cell, gridSize: Math.max(rows, cols), rows, cols, empty: false, debug: debugInfo };
  }

  debugInfo.branch = 'empty';
  return { width, height, empty: true, debug: debugInfo };
}

function experienceEffectLayout(rows, cols) {
  if (!Number.isInteger(rows) || !Number.isInteger(cols) || rows < 1 || cols < 1 || rows > 200 || cols > 200) {
    throw new Error('INVALID_EFFECT_GRID');
  }
  // Keep each material cell on integer pixels, including rectangular grids.
  const cellSize = Math.max(1, Math.floor(980 / Math.max(rows, cols)));
  const contentWidth = cols * cellSize;
  const contentHeight = rows * cellSize;
  const width = Math.max(AI_LABEL_MIN_WIDTH, contentWidth);
  const labelHeight = aiLabelHeight(width, contentHeight);
  return { cellSize, contentWidth, contentHeight, width, height: contentHeight + labelHeight, labelHeight };
}

function renderExperienceEffect(ctx, payload, layout) {
  ctx.clearRect(0, 0, layout.width, layout.height);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, layout.width, layout.height);
  const offset = Math.floor((layout.width - layout.contentWidth) / 2);
  if (offset) {
    ctx.save();
    ctx.translate(offset, 0);
  }
  let result;
  try {
    result = renderResult(ctx, payload, {
      width: layout.contentWidth, height: layout.contentHeight, background: '#ffffff'
    });
  } finally {
    if (offset) ctx.restore();
  }
  drawAiExportLabel(ctx, layout.width, layout.height, layout.labelHeight);
  return { ...result, startX: result.startX + offset };
}

module.exports = {
  RESULT_BACKGROUND,
  renderResult,
  experienceEffectLayout,
  renderExperienceEffect
};
