const beta = require('./ai-beta');
const credits = require('./style-credits');
const { wireId } = require('./save-protocol');
const { isReadableMaterial, withMaterialRgb, indexSavedMaterials, sameIndexedDrawing } = require('./material-color');
const SOURCES = { BOX: '/box/list', HISTORY: '/history/list', DRAFT: '/draft/list', TASK: '/ai/temp-beta/history' };
function timestamp(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const text = String(value || '').trim();
  // LocalDateTime and the configured legacy Date formatter both use Shanghai
  // wall time. Parse explicitly; device time zones and the T/space separator
  // must not affect ordering between the four endpoints.
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(text);
  if (!match) return 0;
  const fraction = match[3] ? match[3].slice(0, 4) : '';
  const millis = Date.parse(match[1] + 'T' + match[2] + fraction + (match[4] || '+08:00'));
  return Number.isFinite(millis) ? millis : 0;
}
function orderValue(kind, raw) {
  // Match each endpoint's pagination contract. Favorite/focus metadata never
  // changes a saved pattern's place. Drafts are paged by updated_at on the server.
  return kind === 'DRAFT' ? raw.updatedAt || raw.createdAt : raw.createdAt;
}
function sortTime(kind, raw) { return timestamp(orderValue(kind, raw)); }
function compare(a, b) { return b.sortTime - a.sortTime || a.key.localeCompare(b.key); }
function watermark(sources) {
  const unfinished = Object.values(sources).filter(source => source.hasMore);
  return unfinished.length ? Math.max(...unfinished.map(source => source.frontier)) : -Infinity;
}
function parseGrid(value) {
  try {
    const grid = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(grid) && grid.length && Array.isArray(grid[0])
      && grid[0].length && grid.every(row => Array.isArray(row) && row.length === grid[0].length) ? grid : [];
  } catch (_) { return []; }
}
function readableMappedGrid(grid) {
  return !!grid.length && grid.every(row => row.every(cell => cell === null || cell?.isExternal === true || isReadableMaterial(cell)));
}
function compactDraft(raw) {
  try {
    const grid = typeof raw.gridData === 'string' ? JSON.parse(raw.gridData) : raw.gridData;
    const palette = typeof raw.colorPalette === 'string' ? JSON.parse(raw.colorPalette) : raw.colorPalette;
    if (Array.isArray(palette) && require('./pattern-edit-guard').dimensions(grid)) return { grid, palette };
  } catch (_) { /* A malformed compact draft has no usable geometry. */ }
  return null;
}
// Expand only referenced palette entries, preserving the index used in the saved grid.
// A missing or ambiguous reference cannot be treated as an erased bead.
function compactDraftPreview(raw) {
  const compact = compactDraft(raw);
  if (!compact) return null;
  const byIndex = new Map(), byName = new Map();
  function add(map, key, entry) {
    if (key == null || key === '') return;
    const text = String(key);
    if (!map.has(text)) map.set(text, entry);
    else if (map.get(text) !== entry) map.set(text, null);
  }
  compact.palette.forEach((entry, position) => {
    if (!entry || typeof entry !== 'object') return;
    const color = withMaterialRgb(entry);
    add(byIndex, entry.index == null ? position : entry.index, color);
    add(byName, entry.id, color);
    add(byName, entry.name, color);
  });
  const rows = [];
  for (const row of compact.grid) {
    const cells = [];
    for (const value of row) {
      if (value == null || value === -1 || value === '-1' || value.isExternal === true) { cells.push(null); continue; }
      const key = String(value);
      let color;
      if (typeof value === 'object') {
        color = byName.has(String(value.id)) ? byName.get(String(value.id)) : withMaterialRgb(value);
      } else if (typeof value === 'string' && byName.has(key)) {
        color = byName.get(key);
        if (byIndex.has(key) && byIndex.get(key) !== color) return null;
      } else {
        color = byIndex.get(key);
      }
      if (!color) return null;
      if (color.isExternal === true) { cells.push(null); continue; }
      if (!(color.id || color.name) || (color.hex && !/^#[0-9a-f]{6}$/i.test(color.hex))) return null;
      const channels = [color.r, color.g, color.b];
      if (!channels.every(n => (typeof n === 'number' || (typeof n === 'string' && /^\d{1,3}$/.test(n)))
          && Number.isInteger(Number(n)) && Number(n) >= 0 && Number(n) <= 255)) return null;
      const name = color.namesByOffset && color.namesByOffset[rows.length * row.length + cells.length];
      cells.push(typeof name === 'string' && name ? { ...color, name } : color);
    }
    rows.push(cells);
  }
  return indexSavedMaterials(rows);
}
function summarySide(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) return 0;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}
function safeUrl(value, base) {
  const url = String(value || '').trim();
  if (/^https:\/\//i.test(url)) return url;
  if (/^\/(?!\/)/.test(url)) return String(base || '').replace(/\/+$/, '') + url;
  return '';
}
function normalize(kind, raw, base) {
  // Converting an unsafe Number to text cannot recover its original identity.
  // Such records must not acquire rename/delete/open authority in this list.
  const id = kind === 'TASK' ? (typeof raw.taskId === 'string' && raw.taskId || null) : wireId(raw.id);
  if (!id) return null;
  const historyId = raw.historyId == null || raw.historyId === '' ? '' : wireId(raw.historyId);
  const linkedBoxId = raw.boxId == null || raw.boxId === '' ? '' : wireId(raw.boxId);
  if (historyId === null || linkedBoxId === null) return null;
  const mapped = raw.mappedPixelData || raw.experiencePattern && raw.experiencePattern.mappedPixelData;
  let grid = parseGrid(mapped);
  const inconsistentBox = kind === 'BOX' && mapped != null
    && !require('./pattern-edit-guard').matchesSavedExperienceGrid(raw, grid);
  if (inconsistentBox) grid = [];
  let cells = grid;
  if (grid.some(row => row.some(cell => cell && typeof cell === 'object'
      && !cell.id && !cell.name && !cell.isExternal && !cell.isTransparent && !cell.transparent && !isReadableMaterial(cell)))) {
    cells = []; grid = [];
  }
  const ai = raw.resultKind === beta.RESULT_KIND || raw.aiStyle === beta.RESULT_KIND || kind === 'TASK';
  // Saving a manual edit retains the source task for provenance only.
  // Older snapshots entered through trusted draft save and carry a draftId.
  const manualRevision = ai && kind === 'BOX' && (raw.manualRevision === true
    || (raw.manualRevision == null && (raw.experiencePattern?.sizingMode === 'MANUAL_EDIT'
      || (!!wireId(raw.draftId) && !historyId))));
  const aiState = ai ? beta.aiPreviewStatusOf(raw) : '';
  const running = ai && [beta.AI_PREVIEW_PENDING, beta.AI_PREVIEW_GENERATING].includes(aiState);
  const failed = ai && aiState === beta.AI_PREVIEW_FAILED;
  const reviewRequired = ai && credits.isSettlementReviewRequired(raw);
  const compiling = ai && aiState === beta.AI_PREVIEW_READY && beta.patternStatusOf(raw) === beta.PATTERN_COMPILING;
  const total = Number(raw.focusTotalCells || 0), done = Number(raw.focusCompletedCells || 0);
  const inProgress = kind === 'BOX' && (!!raw.focusStartedAt || done > 0) && total > done;
  if (kind === 'DRAFT' && !readableMappedGrid(grid)) {
    const compact = compactDraftPreview(raw);
    if (compact && compact.colorPalette.length) {
      grid = compact.gridData.map(row => row.map(index => index < 0 ? null : compact.colorPalette[index]));
      cells = grid;
    } else if (!cells.length && mapped == null) {
      // A summary can carry the compact shape and material IDs without RGB.
      const summary = compactDraft(raw);
      if (summary && summary.palette.length) cells = summary.grid;
    }
  }
  // Some list projections omit cells and carry an explicit width/height pair.
  // A legacy long-axis setting cannot supply either missing dimension.
  const summaryOnly = mapped == null && raw.mappedPixelData == null && raw.gridData == null;
  const width = cells.length ? cells[0].length : summaryOnly ? summarySide(raw.gridWidth) : 0;
  const height = cells.length ? cells.length : summaryOnly ? summarySide(raw.gridHeight) : 0;
  const status = inconsistentBox ? '图纸数据不完整' : kind === 'DRAFT' ? '画板草稿'
    : reviewRequired ? '结果待核对' : running ? '正在生成'
    : aiState === beta.AI_PREVIEW_FAILED ? '生成未完成'
      : compiling ? '正在制作图纸'
      : inProgress ? `已拼 ${Math.max(0, Math.min(100, Math.round(done / total * 100)))}%`
        : manualRevision ? '手工修订'
          : ai ? (raw.experiencePatternReady ? 'AI 体验图纸' : 'AI 参考图') : '拼豆图纸';
  return {
    id: String(id), kind, key: kind + ':' + id,
    canvasId: kind.toLowerCase() + '_' + String(id).replace(/[^a-zA-Z0-9_-]/g, '_'),
    name: raw.name || raw.styleName || (kind === 'DRAFT' ? '未命名画板' : '我的图纸'),
    taskId: raw.taskId == null && raw.sourceTaskId == null ? '' : String(raw.taskId || raw.sourceTaskId),
    historyId,
    // Large history projections omit mapped pixels. The long-axis setting alone
    // cannot label the card's dimensions; open its own detail to recover them.
    historyNeedsDetail: kind === 'HISTORY' && (!width || !height)
      && (summarySide(raw.gridSize) > 0 || mapped != null || !!raw.sourceUrl || raw.sourceType === 'DRAW'),
    boxId: kind === 'BOX' ? String(id) : linkedBoxId,
    favorite: raw.isFavorite === true || raw.isFavorite === 1,
    inProgress, running, failed, reviewRequired, ai, manualRevision, status, width, height,
    needsRefresh: kind === 'TASK' && !reviewRequired && (running || compiling || raw.patternResizeInProgress === true),
    creditLabel: manualRevision ? '修订未额外扣次' : ai ? credits.taskCreditSummary(raw).creditLabel : '',
    dimensions: width && height ? width + ' × ' + height : '',
    time: String(orderValue(kind, raw) || ''), sortTime: sortTime(kind, raw),
    coverUrl: inconsistentBox ? '' : safeUrl(raw.coverUrl || (ai ? raw.aiImageUrl : raw.sourceUrl), base),
    coverIsReference: !inconsistentBox && ai && !grid.length && !raw.coverUrl && !!raw.aiImageUrl,
    hasGrid: grid.length > 0, grid
  };
}
function boxRepresentsHistory(history, box) {
  if ((history.boxId && history.boxId !== box.id) || (box.historyId && box.historyId !== history.id)) return false;
  // A reference-only history can use its explicit saved relation. A history
  // with a known drawing stays accessible until the two grids agree.
  if (!history.width || !history.height) return !history.historyNeedsDetail;
  if (history.width !== box.width || history.height !== box.height) return false;
  if (!readableMappedGrid(history.grid) || !readableMappedGrid(box.grid)) return false;
  return sameIndexedDrawing(indexSavedMaterials(history.grid), indexSavedMaterials(box.grid));
}

function merge(sources, base) {
  const all = Object.entries(sources).flatMap(([kind, rows]) => rows.map(raw => normalize(kind, raw, base)).filter(Boolean));
  const taskCredits = new Map(all.filter(row => row.kind === 'TASK').map(row => [row.id, row.creditLabel]));
  all.forEach(row => {
    if (!row.ai || !row.taskId || row.manualRevision) return;
    if (!row.creditLabel) row.creditLabel = taskCredits.get(row.taskId) || '';
    if (row.kind === 'BOX' && row.creditLabel) row.creditLabel = '来源任务' + row.creditLabel;
  });
  // A saved edit never replaces the original task when the original box
  // is absent, later in pagination or was removed.
  const boxes = all.filter(r => r.kind === 'BOX' && !r.manualRevision);
  const boxById = new Map(boxes.map(row => [row.id, row]));
  const boxByHistory = new Map(boxes.filter(row => row.historyId).map(row => [row.historyId, row]));
  const boxByTask = new Map(boxes.filter(row => row.taskId).map(row => [row.taskId, row]));
  const tasks = new Map(all.filter(row => row.kind === 'TASK').map(row => [row.taskId, row]));
  const histories = all.filter(row => row.kind === 'HISTORY');
  const distinctHistories = new Set();
  histories.forEach(row => {
    const box = boxById.get(row.boxId) || boxByHistory.get(row.id);
    if (box && !row.ai && !boxRepresentsHistory(row, box)) {
      distinctHistories.add(row.id);
      return;
    }
    if (box) { boxByHistory.set(row.id, box); if (row.taskId) boxByTask.set(row.taskId, box); }
  });
  function canonical(row) {
    if (row.kind === 'TASK') return boxByTask.get(row.taskId) || boxByHistory.get(row.historyId) || row;
    if (row.kind !== 'HISTORY' || distinctHistories.has(row.id)) return row;
    const task = row.ai && tasks.get(row.taskId);
    return boxByHistory.get(row.id) || (task && canonical(task)) || row;
  }
  all.forEach(row => { row.aliases = []; });
  all.forEach(row => canonical(row).aliases.push(row.key));
  // Explicit aliases also let a late canonical snapshot replace an already
  // displayed reference in place, without duplicating or moving that work.
  return all.filter(row => canonical(row) === row).sort(compare);
}
function filter(rows, selected, keyword) {
  const query = String(keyword || '').trim().toLowerCase();
  return rows.filter(row => (!query || row.name.toLowerCase().includes(query))
    && (selected === 'box' ? row.kind === 'BOX' : selected === 'favorite' ? row.favorite : selected === 'focus' ? row.inProgress : selected === 'draft' ? row.kind === 'DRAFT' : true));
}
module.exports = { SOURCES, parseGrid, readableMappedGrid, compactDraft, compactDraftPreview, safeUrl, timestamp, sortTime, compare, watermark, normalize, merge, filter };
