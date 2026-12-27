const INVALID_GRID_TIP = '图纸数据不完整，请返回后重新打开';
const SAVED_GRID_MISMATCH = '保存记录中的尺寸与网格不一致，请重新打开图纸核对';
function dimensions(grid) {
  if (!Array.isArray(grid) || !grid.length || grid.length > 200) return null;
  const width = Array.isArray(grid[0]) ? grid[0].length : 0;
  if (!width || width > 200 || !grid.every(row => Array.isArray(row) && row.length === width)) return null;
  return { width, height: grid.length };
}
function squareSize(grid) {
  const shape = dimensions(grid);
  return shape && shape.width === shape.height ? shape.width : 0;
}
function matchesSavedExperienceGrid(record, grid = record.mappedPixelData) {
  if (record.patternKind !== 'EXPERIENCE_PATTERN' && record.resultKind !== 'AI_DESIGN_PREVIEW'
      && record.aiStyle !== 'AI_DESIGN_PREVIEW') return true;
  if (typeof grid === 'string') {
    try { grid = JSON.parse(grid); } catch (_) { return false; }
  }
  const shape = dimensions(grid);
  if (!shape) return false;
  // Older snapshots may omit these axes. gridSize is a long-axis setting.
  const snapshot = record.experiencePattern || {};
  const matches = (value, actual) => value == null || value === actual
    || (typeof value === 'string' && /^\d+$/.test(value) && Number(value) === actual);
  return matches(record.gridWidth, shape.width) && matches(record.gridHeight, shape.height)
    && matches(snapshot.width, shape.width) && matches(snapshot.height, shape.height);
}
function revisionHandoff(input) {
  const shape = dimensions(input && input.gridData);
  if (!shape) throw new Error(INVALID_GRID_TIP);
  // Client-side record IDs do not prove a verified source. Keep the source URL
  // on every generic manual revision; only dedicated server routes can verify
  // source records. Opening the canvas must never bypass ordinary-create limits.
  return {
    gridSize: shape.width, gridRows: shape.height,
    gridData: input.gridData, colorPalette: input.colorPalette || [],
    brand: input.brand || 'MARD', colorCount: Number(input.colorCount) || 0,
    editSourceType: 'DRAW', isEditRevision: true,
    draftId: null, boxId: null, historyId: null, taskId: null,
    sourceUrl: input.sourceUrl || '',
    name: String(input.name || '图纸') + ' · 编辑修订'
  };
}
function compactDraftRevision(draft, compact) {
  if (!compact || !compact.colorPalette.length) return null;
  const source = draft.sourceBoxId == null ? null : require('./save-protocol').wireId(draft.sourceBoxId);
  if (draft.sourceBoxId != null && !source) return null;
  if (!source && (draft.taskId || draft.sourceTaskId || draft.historyId || draft.sourceHistoryId ||
      draft.resultKind || draft.aiStyle || (draft.sourceType && !['DRAW', 'DRAFT'].includes(draft.sourceType)))) return null;
  // Compact-only data has no mapped-pixel write baseline. Keep the parent
  // association for the dedicated revision route without inheriting write authority.
  const revision = revisionHandoff({
    ...compact, brand: draft.brand, colorCount: compact.colorPalette.length,
    sourceUrl: draft.sourceUrl || draft.originalUrl || '', name: draft.name
  });
  if (source) Object.assign(revision, { editSourceType: 'AI', sourceBoxId: source });
  return revision;
}
module.exports = { INVALID_GRID_TIP, SAVED_GRID_MISMATCH, dimensions, matchesSavedExperienceGrid, squareSize, revisionHandoff, compactDraftRevision };
