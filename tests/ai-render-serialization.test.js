const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

function fixture() {
  const state = { document: 'A', exports: [], ready: [], deferReady: false, overlaps: 0, toasts: [] };
  const components = {};
  for (const kind of ['result', 'pattern']) {
    const ctx = { marker: '', clearRect() { this.marker = ''; } };
    const comp = { width: 1, height: 1, ctx,
      resizeSync(w, h) { this.width = w; this.height = h; ctx.marker = ''; },
      resizeWithDpr(w, h) { this.resizeSync(w, h); },
      getContext: () => ({ ctx }),
      exportTempFilePath() {
        if (state.exports.some(e => !e.settled && e.kind === kind)) state.overlaps++;
        return new Promise((resolve, reject) => state.exports.push({ kind, settled: false,
          finish(fail = false) {
            assert.equal(this.settled, false); this.settled = true;
            this.observed = { marker: ctx.marker, width: comp.width, height: comp.height };
            if (fail) reject(new Error('synthetic native export failure'));
            else resolve(`wxfile://${kind}-${ctx.marker}-${comp.width}x${comp.height}.png`);
          }
        }));
      }
    };
    components[kind] = { ctx, comp };
  }
  const dependencies = {
    '../../utils/request': {}, '../../utils/profile-guard': {}, '../../utils/storage': {},
    '../../utils/save-protocol': require('../utils/save-protocol'),
    '../../utils/capacity-toast': {}, '../../utils/watermark-helper': {},
    '../../utils/canvas2d/size-strategies': { patternBoardSize: () => 60 },
    '../../utils/canvas2d/controller': { waitCanvas2dReady: async (page, id) => {
      const value = components[id.startsWith('result') ? 'result' : 'pattern'];
      if (!state.deferReady) return value;
      return new Promise(resolve => state.ready.push(() => resolve(value)));
    } },
    '../../utils/canvas2d/renderers/resultRenderer': {
      experienceEffectLayout: (rows, cols) => ({ width: cols * 15, height: rows * 15 }),
      renderExperienceEffect: (ctx, { mappedPixelData }) => { ctx.marker = mappedPixelData[0][0].id; }
    },
    '../../utils/pattern-canvas': { drawPatternWithAxes: (ctx, grid) => {
      ctx.marker = grid[0][0]; return { totalWidth: grid[0].length * 20, totalHeight: grid.length * 20 };
    } },
    '../../utils/color-matcher': { calcColorStats: mapped => [{ ...mapped[0][0], count: 2 }] },
    // Preserve the actual page rendering functions; lifecycle freshness is the
    // same callback supplied by the beta mixin, controlled per document here.
    '../../mixins/temp-beta-result': page => page
  };
  let page;
  vm.runInNewContext(fs.readFileSync(require.resolve('../pages/ai-result/ai-result'), 'utf8'), {
    Page: value => { page = value; }, require: key => { assert.ok(key in dependencies, key); return dependencies[key]; },
    wx: { showToast: value => state.toasts.push(value) }, console: { error() {} }
  });
  page.data = { ...page.data, tempAiBeta: true, experiencePatternReady: true, resultImageUrl: 'wxfile://retained-effect.png',
    colorNumberImageUrl: 'wxfile://retained-codes.png', gridData: [['retained']] };
  page.setData = patch => Object.assign(page.data, patch);
  const start = id => {
    state.document = id;
    const cell = { id, r: 100, g: 80, b: 60, hex: '#64503c' };
    return page.renderFromMappedData([[cell, cell]], 2, () => state.document === id);
  };
  const drain = async works => {
    state.deferReady = false;
    for (let i = 0; i < 30; i++) {
      await flush(); for (const ready of state.ready.splice(0)) ready();
      const pending = state.exports.find(e => !e.settled); if (pending) pending.finish();
    }
    await Promise.all(works);
  };
  return { page, state, start, drain };
}

test('overlapping old/new renders cannot clear or export the new canvas as 1x1', async t => {
  const f = fixture(), a = f.start('A'); await flush();
  const b = f.start('B'); await flush(); await f.drain([a, b]);
  t.diagnostic(JSON.stringify({ observed: f.state.exports.map(e => ({ kind: e.kind, ...e.observed })),
    finalEffect: f.page.data.resultImageUrl, finalCodes: f.page.data.colorNumberImageUrl }));
  assert.equal(f.state.overlaps, 0, 'native work on a shared canvas is serial');
  assert.equal(f.page.data.resultImageUrl, 'wxfile://result-B-30x15.png');
  assert.equal(f.page.data.colorNumberImageUrl, 'wxfile://pattern-B-40x20.png');
  assert.equal(f.state.exports.length, 3, 'old render stops before its codes image');
  assert.equal(f.state.exports.some(e => e.observed.width === 1), false);
});

test('a queued intermediate document is skipped when a newer document supersedes it', async () => {
  const f = fixture(), a = f.start('A'); await flush();
  const b = f.start('B'), c = f.start('C'); await f.drain([a, b, c]);
  assert.equal(f.state.overlaps, 0); assert.equal(f.state.exports.length, 3);
  assert.equal(f.page.data.resultImageUrl, 'wxfile://result-C-30x15.png');
  assert.equal(f.page.data.colorNumberImageUrl, 'wxfile://pattern-C-40x20.png');
});

test('a stale canvas-ready callback cannot start native export after hide or owner invalidation', async () => {
  const f = fixture(); f.state.deferReady = true;
  const a = f.start('A'); await flush(); assert.equal(f.state.ready.length, 1);
  f.state.document = 'invalidated'; await f.drain([a]);
  assert.equal(f.state.exports.length, 0);
  assert.equal(f.page.data.resultImageUrl, 'wxfile://retained-effect.png');
  assert.equal(f.page.data.colorNumberImageUrl, 'wxfile://retained-codes.png');
});

test('a failed old export releases the queue while preserving the complete prior pair', async () => {
  const f = fixture(), a = f.start('A'); await flush();
  const b = f.start('B'); await flush(); f.state.exports[0].finish(true); await flush();
  assert.equal(f.page.data.resultImageUrl, 'wxfile://retained-effect.png');
  assert.equal(f.page.data.colorNumberImageUrl, 'wxfile://retained-codes.png');
  await f.drain([a, b]);
  assert.equal(f.state.overlaps, 0); assert.equal(f.state.exports.length, 3);
  assert.equal(f.page.data.colorNumberImageUrl, 'wxfile://pattern-B-40x20.png');
});

test('one current render still commits a matching effect/codes pair and its grid', async () => {
  const f = fixture(), a = f.start('A'); await f.drain([a]);
  assert.equal(f.state.exports.length, 2);
  assert.equal(f.page.data.resultImageUrl, 'wxfile://result-A-30x15.png');
  assert.equal(f.page.data.colorNumberImageUrl, 'wxfile://pattern-A-40x20.png');
  assert.equal(JSON.stringify(f.page.data.gridData), '[["A","A"]]');
});
