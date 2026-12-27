// imageSmoothingEnabled only controls image sampling. Fractional fillRect edges
// still blend with the background, even between two cells of the same colour.
// Compute shared cell boundaries in backing pixels, including pan and zoom.
function createCellRects(ctx, cellSize, originX = 0, originY = originX) {
  let matrix;
  try { matrix = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null; } catch (_) { /* Older Canvas implementations keep their existing rendering. */ }
  const aligned = matrix && ['a', 'b', 'c', 'd', 'e', 'f'].every(key => Number.isFinite(matrix[key]))
    && matrix.b === 0 && matrix.c === 0 && matrix.a !== 0 && matrix.d !== 0;
  const xs = new Map(), ys = new Map();
  function edge(cache, index, origin, scale, offset) {
    if (!cache.has(index)) {
      const value = origin + index * cellSize;
      cache.set(index, aligned ? (Math.round(value * scale + offset) - offset) / scale : value);
    }
    return cache.get(index);
  }
  return function cellRect(col, row, cols = 1, rows = 1) {
    const left = edge(xs, col, originX, aligned ? matrix.a : 1, aligned ? matrix.e : 0);
    const right = edge(xs, col + cols, originX, aligned ? matrix.a : 1, aligned ? matrix.e : 0);
    const top = edge(ys, row, originY, aligned ? matrix.d : 1, aligned ? matrix.f : 0);
    const bottom = edge(ys, row + rows, originY, aligned ? matrix.d : 1, aligned ? matrix.f : 0);
    return [left, top, right - left, bottom - top];
  };
}

module.exports = { createCellRects };
