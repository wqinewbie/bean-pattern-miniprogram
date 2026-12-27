const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const REF = '11111111-1111-4111-8111-111111111111';
const CROP = 'wxfile://synthetic-confirmed-crop.png';
const SOURCE = 'https://original-fixture.invalid/object?expiry=300';
const width = 24, height = 16;
const cell = { id: 'A1', r: 17, g: 34, b: 51, isExternal: false };
const document = {
  width, height, longAxis: width, sourceWidth: 12, sourceHeight: 8, mappedPixelData: Array.from({length: height}, () => Array(width).fill(cell)),
  totalBeads: width * height, engineVersion: 'STABLE_PATTERN_ENGINE_V1', gridSha256: 'a'.repeat(64),
  paletteSha256: 'b'.repeat(64), sourceSha256: 'c'.repeat(64), paletteSnapshot: [cell],
  sampling: 'area', mirrorApplied: false, colorCount: 1,
};

function fixture() {
  const calls = [];
  let failFirstSave = true, valid = true;
  const context = { module: {}, wx: { showToast() {} } };
  context.require = path => {
    if (path === './save-protocol') return require('../utils/save-protocol');
    assert.equal(path, './pattern-operation');
    return { begin: () => ({
      valid: () => valid,
      check() { if (!valid) throw new Error('owner changed'); },
      request: {
        async uploadImage(file, route, data) {
          assert.equal(file, CROP);
          calls.push({ route, data });
          if (route === '/pattern/convert') return document;
          assert.equal(route, '/pattern/original');
          return { privateSourceRef: REF };
        },
        async post(route, data) {
          calls.push({ route, data });
          assert.equal(route, '/history/save');
          assert.equal(data.privateSourceRef, REF);
          assert.equal(data.sourceUrl, undefined);
          if (failFirstSave) {
            failFirstSave = false;
            throw new Error('synthetic lost history response');
          }
          return { id: '9007199254740993', clientRequestId: data.clientRequestId, sourceUrl: SOURCE };
        }
      }
    }) };
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../utils/stable-pattern'), 'utf8'), context);
  const page = {
    data: {},
    setData(change) { Object.assign(this.data, change); },
    _deriveLegacyFromMapped() { return {}; },
    loadDataFromMemory(value) { this.document = value; },
    _finishGeneratingOverlay() {}
  };
  return { page, calls, conversion: context.module.exports, invalidate: () => { valid = false; } };
}

test('ordinary conversion keeps the grid after a lost response and reuses the private source request', async () => {
  const { page, calls, conversion } = fixture();
  await conversion.convert(page, CROP, 24, 'MARD', 0, 'area', false);
  assert.equal(page.document.mappedPixelData, document.mappedPixelData);
  assert.equal(page.document.originalUrl, CROP);
  assert.equal(page.data.historyId, undefined);
  assert.match(page.data.stableSaveError, /无需重新转换/);

  await conversion.retrySave(page);
  assert.equal(page.data.historyId, '9007199254740993');
  assert.equal(page.data.originalUrl, CROP);
  assert.equal(page.data.sourceUrl, SOURCE);
  assert.deepEqual(calls.map(call => call.route), ['/pattern/convert', '/pattern/original', '/history/save',
    '/pattern/original', '/history/save']);
  assert.equal(new Set(calls.slice(1).map(call => call.data.clientRequestId)).size, 1);
  assert.equal(JSON.parse(calls.at(-1).data.processMeta).sourceSha256, document.sourceSha256);
});

test('ordinary conversion does not submit a history for a stale account', async () => {
  const { page, calls, conversion, invalidate } = fixture();
  const run = conversion.convert(page, CROP, 24, 'MARD', 0, 'area', false);
  invalidate();
  await run;
  assert.deepEqual(calls.map(call => call.route), ['/pattern/convert']);
  assert.equal(page.data.historyId, undefined);
});
