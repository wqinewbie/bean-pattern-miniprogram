// Requires the atomic DRAWING_UPDATE_V1 server contract. Never send an update
// through the legacy whole-row /box/save mapper (it can reset concurrent focus).
function overwritePayload(detail, id, pixels, expectedPixelData) {
  // The baseline belongs to the version the user edited, never a just-in-time
  // detail read. Old local backups without it cannot authorize an overwrite.
  if (typeof expectedPixelData !== 'string' || !expectedPixelData) {
    const error = new Error('保存基线未确认。修改已保留，请重新打开原图纸后再编辑。');
    error.code = 'DRAWING_BASELINE_REQUIRED'; throw error;
  }
  if (!detail || String(detail.id) !== String(id) || detail.sourceType !== 'DRAW'
      || detail.sourceTaskId || detail.processMeta || detail.resultKind === 'AI_DESIGN_PREVIEW'
      || detail.aiStyle === 'AI_DESIGN_PREVIEW' || detail.status !== 1) {
    throw new Error('这张图纸需要保留原件，请从预览页另存编辑版本。');
  }
  if (typeof detail.mappedPixelData !== 'string' || !detail.mappedPixelData) throw new Error('原图纸内容未确认，暂不更新。');
  if (detail.focusStartedAt || Number(detail.focusCompletedCells) > 0) {
    throw new Error('这张图纸已开始拼豆，请保留进度并另存编辑版本。');
  }
  if (detail.mappedPixelData !== expectedPixelData) {
    const error = new Error('图纸版本已变化。当前修改已保留，请重新打开后核对；不会新增占位。');
    error.code = 'DRAWING_VERSION_CONFLICT'; throw error;
  }
  return { id: detail.id, name: pixels.name, brand: pixels.brand,
    colorCount: pixels.colorCount, gridSize: pixels.gridSize,
    mappedPixelData: pixels.mappedPixelData, expectedPixelData };
}
function versionConflict(error) {
  return !!error && (error.statusCode === 409 || Number(error.code) === 40912
    || error.code === 'DRAWING_VERSION_CONFLICT' || error.code === 'DRAWING_BASELINE_REQUIRED'
    || /图纸版本已变化或未确认/.test(String(error.message || '')));
}
function definitiveRejection(error) {
  return !!error && !(error.statusCode >= 500) && (error.message === 'UNAUTHORIZED'
    || error.code !== undefined || (error.statusCode >= 400 && error.statusCode < 500));
}
function full(error) { return /(?:图纸箱|草稿箱).*容量已满/.test(String(error && error.message || '')); }
module.exports = { overwritePayload, versionConflict, definitiveRejection, full };
