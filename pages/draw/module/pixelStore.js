class PixelStore {
  static MAX_COLOR_INDEX = 0xFFFF;

  constructor(gridSize, palette = [], gridRows = gridSize) {
    this.gridSize = gridSize;
    this.gridRows = gridRows;
    this.palette = [''];
    this.colorToIndex = new Map([['', 0]]);
    this.indices = new Uint16Array(gridSize * gridRows);
    this.colorUsage = new Map();

    if (Array.isArray(palette) && palette.length) {
      palette.forEach((hex) => this._ensureColorIndex(hex));
    }
  }

  static normalizeHex(hex) {
    if (hex === null || hex === undefined || hex === '') return '';
    return String(hex).toUpperCase();
  }

  static fromGridData(gridData) {
    const rows = Array.isArray(gridData) ? gridData.length : 0;
    const size = rows && Array.isArray(gridData[0]) ? gridData[0].length : 0;
    if (rows && (!size || !gridData.every(row => Array.isArray(row) && row.length === size))) {
      throw new Error('Invalid rectangular pixel grid');
    }
    const store = new PixelStore(size, [], rows);
    if (!size) return store;

    for (let r = 0; r < rows; r++) {
      const row = gridData[r];
      if (!Array.isArray(row)) continue;
      for (let c = 0; c < size && c < row.length; c++) {
        store.setPixelHex(r, c, row[c]);
      }
    }

    return store;
  }

  toGridData() {
    const grid = Array.from({ length: this.gridRows }, () => Array(this.gridSize).fill(null));
    for (let r = 0; r < this.gridRows; r++) {
      for (let c = 0; c < this.gridSize; c++) {
        const hex = this.getPixelHex(r, c);
        grid[r][c] = hex || null;
      }
    }
    return grid;
  }

  resize(newSize, keepCenter = true, newRows = newSize) {
    const next = new PixelStore(newSize, this.palette.slice(1), newRows);
    const dx = keepCenter ? Math.trunc((newSize - this.gridSize) / 2) : 0;
    const dy = keepCenter ? Math.trunc((newRows - this.gridRows) / 2) : 0;
    // Resizing is an explicit editor action; importing never resizes or pads.
    for (let r = 0; r < this.gridRows; r++) {
      for (let c = 0; c < this.gridSize; c++) {
        const hex = this.getPixelHex(r, c);
        if (!hex) continue;
        next.setPixelHex(r + dy, c + dx, hex);
      }
    }

    if (this.labelOverrides) {
      const moved = {};
      for (const [offset, label] of Object.entries(this.labelOverrides)) {
        const target = next._toOffset(Math.floor(offset / this.gridSize) + dy, Number(offset) % this.gridSize + dx);
        if (target >= 0) moved[target] = label;
      }
      if (Object.keys(moved).length) next.labelOverrides = moved;
    }
    return next;
  }

  _toOffset(row, col) {
    if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || col < 0 || row >= this.gridRows || col >= this.gridSize) return -1;
    return row * this.gridSize + col;
  }

  _ensureColorIndex(hex) {
    const normalized = PixelStore.normalizeHex(hex);
    if (!normalized) return 0;
    const existing = this.colorToIndex.get(normalized);
    if (existing != null) return existing;
    if (this.palette.length > PixelStore.MAX_COLOR_INDEX) {
      throw new Error('PixelStore palette exceeds Uint16 index capacity');
    }

    const idx = this.palette.length;
    this.palette.push(normalized);
    this.colorToIndex.set(normalized, idx);
    return idx;
  }

  _bumpUsageByIndex(index, delta) {
    if (!index || !delta) return;
    const hex = this.palette[index];
    if (!hex) return;
    const next = (this.colorUsage.get(hex) || 0) + delta;
    if (next <= 0) this.colorUsage.delete(hex);
    else this.colorUsage.set(hex, next);
  }

  setPixelHex(row, col, hex) {
    const offset = this._toOffset(row, col);
    if (offset < 0) return false;

    const normalized = PixelStore.normalizeHex(hex);
    const nextIndex = normalized ? this._ensureColorIndex(normalized) : 0;
    const prev = this.indices[offset];
    if (prev === nextIndex) return false;
    this._bumpUsageByIndex(prev, -1);
    this.indices[offset] = nextIndex;
    this._bumpUsageByIndex(nextIndex, 1);
    return true;
  }

  setPixelByOffset(offset, hex) {
    if (offset < 0 || offset >= this.indices.length) return false;

    const normalized = PixelStore.normalizeHex(hex);
    const nextIndex = normalized ? this._ensureColorIndex(normalized) : 0;
    const prev = this.indices[offset];
    if (prev === nextIndex) return false;
    this._bumpUsageByIndex(prev, -1);
    this.indices[offset] = nextIndex;
    this._bumpUsageByIndex(nextIndex, 1);
    return true;
  }

  getPixelHex(row, col) {
    const offset = this._toOffset(row, col);
    if (offset < 0) return '';
    const colorIndex = this.indices[offset];
    return this.palette[colorIndex] || '';
  }

  getPixelHexByOffset(offset) {
    if (offset < 0 || offset >= this.indices.length) return '';
    return this.palette[this.indices[offset]] || '';
  }

  clear() {
    this.labelOverrides = undefined;
    this.indices.fill(0);
    this.colorUsage.clear();
  }

  mirrorHorizontal() {
    const size = this.gridSize;
    if (this.labelOverrides) {
      const moved = {};
      for (const [offset, label] of Object.entries(this.labelOverrides)) {
        const col = Number(offset) % size;
        moved[Number(offset) + size - 1 - 2 * col] = label;
      }
      this.labelOverrides = moved;
    }
    for (let row = 0; row < this.gridRows; row++) {
      const rowOffset = row * size;
      for (let col = 0; col < Math.floor(size / 2); col++) {
        const left = rowOffset + col;
        const right = rowOffset + size - 1 - col;
        const temp = this.indices[left];
        this.indices[left] = this.indices[right];
        this.indices[right] = temp;
      }
    }
  }

  replaceColor(oldHex, newHex) {
    const normalizedOld = PixelStore.normalizeHex(oldHex);
    if (!this.colorToIndex.has(normalizedOld)) return 0;
    const oldIndex = this.colorToIndex.get(normalizedOld);
    const nextIndex = this._ensureColorIndex(newHex);
    if (oldIndex === nextIndex) return 0;

    let count = 0;
    for (let i = 0; i < this.indices.length; i++) {
      if (this.indices[i] === oldIndex) {
        this.indices[i] = nextIndex;
        count++;
      }
    }
    if (count > 0) {
      this._bumpUsageByIndex(oldIndex, -count);
      this._bumpUsageByIndex(nextIndex, count);
    }
    return count;
  }

  createSnapshot() {
    return {
      gridSize: this.gridSize,
      gridRows: this.gridRows,
      palette: this.palette.slice(),
      ...(this.labelOverrides && { labelOverrides: { ...this.labelOverrides } }),
      indices: this.indices.slice()
    };
  }

  restoreSnapshot(snapshot) {
    if (!snapshot || !snapshot.indices || !snapshot.palette || !snapshot.gridSize) return;
    const rows = snapshot.gridRows || snapshot.gridSize;
    if (snapshot.indices.length !== snapshot.gridSize * rows) throw new Error('Invalid pixel snapshot dimensions');
    this.gridSize = snapshot.gridSize;
    this.gridRows = rows;
    this.palette = snapshot.palette.slice();
    this.colorToIndex = new Map();
    this.palette.forEach((hex, idx) => {
      this.colorToIndex.set(PixelStore.normalizeHex(hex), idx);
    });
    this.labelOverrides = snapshot.labelOverrides && { ...snapshot.labelOverrides };
    this.indices = new Uint16Array(snapshot.indices);
    this._rebuildUsage();
  }

  _rebuildUsage() {
    this.colorUsage = new Map();
    for (let i = 0; i < this.indices.length; i++) {
      const index = this.indices[i];
      if (!index) continue;
      const hex = this.palette[index];
      if (!hex) continue;
      this.colorUsage.set(hex, (this.colorUsage.get(hex) || 0) + 1);
    }
  }

  // Require a complete, opaque border. MARD T1 and H2 can alternate
  // around a white matte. Include both only when both occur on the edge.
  rimColors() {
    const w = this.gridSize, h = this.gridRows, pixels = this.indices;
    if (w < 3 || h < 3 || this.colorUsage.size < 2) return null;
    const indices = new Set();
    for (let x = 0; x < w; ++x) {
      indices.add(pixels[x]);
      indices.add(pixels[pixels.length - w + x]);
    }
    for (let y = 1; y < h - 1; ++y) {
      indices.add(pixels[y * w]);
      indices.add(pixels[(y + 1) * w - 1]);
    }
    if (indices.has(0) || indices.size > 2 || this.colorUsage.size <= indices.size) return null;
    if (indices.size === 2) {
      const whites = new Set(['#FFFFFF', '#FEFFFF']);
      for (const i of indices) if (!whites.has(this.palette[i])) return null;
    }
    return indices;
  }

  exteriorOffsets() {
    const colors = this.rimColors();
    if (!colors) return [];
    // Every edge cell is reachable from the first corner. No diagonals,
    // tolerance, recolouring or changes to enclosed islands.
    const w = this.gridSize, pixels = this.indices;
    const seen = new Uint8Array(pixels.length), offsets = [0];
    seen[0] = 1;
    const visit = i => {
      if (!seen[i] && colors.has(pixels[i])) { seen[i] = 1; offsets.push(i); }
    };
    for (let p = 0; p < offsets.length; ++p) {
      const i = offsets[p];
      if (i % w) visit(i - 1);
      if (i % w < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i + w < pixels.length) visit(i + w);
    }
    return offsets;
  }

  getColorUsageMap() {
    return new Map(this.colorUsage);
  }
}

module.exports = PixelStore;
