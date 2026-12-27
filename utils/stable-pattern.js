const operation = require('./pattern-operation');
const { wireId } = require('./save-protocol');

function validateDocument(value, expectedLongAxis) {
  const grid = value && value.mappedPixelData;
  const width = Number(value && value.width), height = Number(value && value.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 200 || height > 200
      || !Array.isArray(grid) || grid.length !== height || grid.some(row => !Array.isArray(row) || row.length !== width)) throw new Error('图纸数据尺寸异常');
  const axis = Number(expectedLongAxis ?? value.longAxis);
  const { sourceWidth, sourceHeight } = value;
  const longestSide = Math.max(sourceWidth, sourceHeight);
  if (!Number.isInteger(axis) || axis < 24 || axis > 200 || value.longAxis !== axis
      || !Number.isSafeInteger(sourceWidth) || sourceWidth < 1 || !Number.isSafeInteger(sourceHeight) || sourceHeight < 1
      || width !== Math.max(1, Math.round(axis * sourceWidth / longestSide))
      || height !== Math.max(1, Math.round(axis * sourceHeight / longestSide))) {
    const error = new Error('返回图纸的尺寸与所选格数或原图比例不符。原图和裁剪已保留，请返回重试。');
    error.code = 'PATTERN_SIZE_MISMATCH';
    throw error;
  }
  let beads = 0;
  for (const row of grid) for (const cell of row) {
    if (!cell || typeof cell.isExternal !== 'boolean') throw new Error('图纸材料数据异常');
    if (!cell.isExternal) {
      if (!cell.id || ![cell.r, cell.g, cell.b].every(v => Number.isInteger(v) && v >= 0 && v <= 255)) throw new Error('图纸色号数据异常');
      beads++;
    }
  }
  if (Number(value.totalBeads) !== beads || !value.engineVersion || !value.gridSha256 || !value.paletteSha256) throw new Error('图纸校验信息不完整');
  if (!Array.isArray(value.paletteSnapshot) || !value.paletteSnapshot.length || value.paletteSnapshot.length > 512
      || !value.sourceSha256 || !['area', 'nearest'].includes(value.sampling) || typeof value.mirrorApplied !== 'boolean') throw new Error('图纸生成依据不完整');
  return value;
}
function resultData(page, document, source, persisted) {
  const derived = page._deriveLegacyFromMapped(document.mappedPixelData);
  return { ...document, ...derived, originalUrl: source, sourceUrl: persisted ? source : '', sourceType: 'UPLOAD',
    gridSize: Math.max(document.width, document.height), brand: page._stableBrand, mirrorOn: false,
    colorStats: document.colorStats || [], colorCount: Number(document.colorCount) || 0 };
}
async function persist(page, op) {
  const document = page._stableDocument;
  if (!document) return;
  op.check(); page.setData({ stableSavePending: true, stableSaveError: '' });
  try {
    let privateSourceRef = page._stableSourceRef;
    if (!privateSourceRef) {
      const upload = await op.request.uploadImage(page._stableSourcePath, '/pattern/original', {
        clientRequestId: page._stableSaveId
      });
      privateSourceRef = upload && upload.privateSourceRef;
      if (!/^[a-f0-9-]{36}$/.test(privateSourceRef || '')) throw new Error('原图保存失败');
      op.check(); page._stableSourceRef = privateSourceRef;
    }
    const history = await op.request.post('/history/save', {
      sourceType: 'UPLOAD', brand: page._stableBrand, colorCount: document.colorCount,
      name: '图纸记录', gridSize: Math.max(document.width, document.height),
      width: document.width, height: document.height, mappedPixelData: JSON.stringify(document.mappedPixelData),
      privateSourceRef, processMeta: JSON.stringify({ engineVersion: document.engineVersion, paletteSha256: document.paletteSha256,
        gridSha256: document.gridSha256, sourceSha256: document.sourceSha256, clientRequestId: page._stableSaveId,
        paletteSnapshot: document.paletteSnapshot, kitColorCount: document.kitColorCount, maxColors: document.maxColors,
        longAxis: document.longAxis, sampling: document.sampling, mirrorApplied: document.mirrorApplied,
        width: document.width, height: document.height, sourceWidth: document.sourceWidth, sourceHeight: document.sourceHeight,
        sourceExifOrientation: document.sourceExifOrientation }),
      clientRequestId: page._stableSaveId,
    });
    op.check();
    const ids = [history?.id, history?.historyId].filter(value => value != null)
      .map(wireId);
    const id = ids[0];
    if (!id || ids.some(other => other !== id)
        || (history.clientRequestId != null && history.clientRequestId !== page._stableSaveId)) throw new Error('历史保存未确认');
    const source = history.sourceUrl || '';
    if (!/^https:\/\//i.test(source)) throw new Error('私有原图保存未确认');
    page.setData({ originalUrl: page._stableSourcePath, sourceUrl: source,
      historyId: id, privateOriginal: history.privateOriginal === true, stableSaveError: '', stableSavePending: false });
  } catch (error) {
    if (!op.valid()) return;
    page._stableSourceRef = '';
    page.setData({ stableSavePending: false, stableSaveError: '图纸已生成，原图或历史尚未保存。请重试保存，无需重新转换。' });
  }
}
async function convert(page, path, longAxis, brand, kitColorCount, sampling, mirror) {
  if (page._stableBusy) return;
  const op = operation.begin(page); page._stableBusy = true;
  page._stableDocument = null; page._stableSourceRef = ''; page._stableSourcePath = path; page._stableBrand = brand;
  page._stableSaveId = 'pattern-save-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  page.setData({ stableSaveError: '', stableSavePending: false, stableConversionError: '' });
  try {
    const document = validateDocument(await op.request.uploadImage(path, '/pattern/convert', {
      brand, kitColorCount: String(Number(kitColorCount) || 0), maxColors: '0', longAxis: String(longAxis),
      mirror: String(!!mirror), sampling: sampling === 'dominant' ? 'nearest' : 'area',
    }, { timeout: 60000 }), longAxis);
    op.check(); page._stableDocument = document;
    page.loadDataFromMemory(resultData(page, document, path, false));
    page.setData({ patternEngineVersion: document.engineVersion, stableSavePending: true });
    await persist(page, op);
  } catch (error) {
    if (op.valid()) {
      page._finishGeneratingOverlay();
      page.setData({ isHydrated: true, resultInitialLoading: false,
        stableConversionError: error?.code === 'PATTERN_SIZE_MISMATCH' ? error.message
          : '转换未完成，请返回重试。没有调用 AI 生成或消耗积分。' });
      wx.showToast({ title: '转换失败，请重试', icon: 'none' });
    }
  } finally { page._stableBusy = false; }
}
async function retrySave(page, parent) {
  if (page._stableBusy || page.data.stableSavePending || !page._stableDocument || page.data.historyId) return;
  await persist(page, parent || operation.begin(page));
}

module.exports = { validateDocument, convert, retrySave };
