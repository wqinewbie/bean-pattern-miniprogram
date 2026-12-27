const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture(options = {}) {
  const events = [], timers = new Map(), nativeCalls = [];
  let current = true;
  const wx = {
    downloadFile(value) {
      events.push({ kind: 'download', url: value.url });
      if (options.changeOwnerAfterDownload) current = false;
      value.success({ statusCode: 200, tempFilePath: '/downloaded-synthetic.png' });
    },
    saveImageToPhotosAlbum(value) {
      nativeCalls.push(value);
      events.push({ kind: 'native', filePath: value.filePath });
      if (options.nativeFailure) value.fail({ errMsg: 'synthetic native denial' });
      else if (!options.pendingNative) value.success({});
      return { abort() { events.push({ kind: 'abort' }); } };
    }
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../utils/save-image.js'), 'utf8'), {
    module, wx, setTimeout(callback, delay) { const key = {}; timers.set(key, { callback, delay }); return key; },
    clearTimeout(key) { timers.delete(key); }
  });
  return { events, timers, nativeCalls, cancel() { current = false; },
    save: url => module.exports.saveImage(url, () => current, () => events.push({ kind: 'beforeNative' })) };
}

test('all four exact HTTP(S) tmp/usr prefixes save locally without a download', async () => {
  for (const prefix of ['http://tmp/', 'https://tmp/', 'http://usr/', 'https://usr/']) {
    const f = fixture(), url = prefix + 'synthetic.png'; await f.save(url);
    assert.deepEqual(f.events, [{ kind: 'beforeNative' }, { kind: 'native', filePath: url }]);
    assert.equal(f.timers.size, 0);
  }
});

test('external HTTP and non-whitelisted schemes remain rejected before native or download', async () => {
  for (const url of ['http://example.test/image.png', 'http://tmp.example.test/image.png',
    'http://usr:8080/image.png', 'http://tmp@other.test/image.png', 'data:image/png;base64,AAAA', 'relative.png']) {
    const f = fixture(); await assert.rejects(f.save(url), /图片地址无效/); assert.deepEqual(f.events, []);
  }
});

test('real HTTPS including lookalike virtual host still downloads and saves only the returned file', async () => {
  for (const url of ['https://owned.example/image.png', 'https://tmp.example.test/image.png', 'https://usr.example.test/image.png']) {
    const f = fixture(); await f.save(url);
    assert.deepEqual(f.events, [{ kind: 'download', url }, { kind: 'beforeNative' },
      { kind: 'native', filePath: '/downloaded-synthetic.png' }]);
  }
});

test('existing wxfile and absolute local paths retain their native save behavior', async () => {
  for (const url of ['wxfile://tmp/synthetic.png', '/synthetic.png', 'C:\\synthetic.png']) {
    const f = fixture(); await f.save(url);
    assert.deepEqual(f.events, [{ kind: 'beforeNative' }, { kind: 'native', filePath: url }]);
  }
});

test('owner invalidation before work or after download prevents native save', async () => {
  const before = fixture(); before.cancel(); await assert.rejects(before.save('http://tmp/synthetic.png'), /OPERATION_CANCELLED/);
  assert.deepEqual(before.events, []);
  const after = fixture({ changeOwnerAfterDownload: true });
  await assert.rejects(after.save('https://owned.example/image.png'), /OPERATION_CANCELLED/);
  assert.deepEqual(after.events.map(x => x.kind), ['download']);
});

test('native failure remains a failure without leaving timers', async () => {
  const f = fixture({ nativeFailure: true }); await assert.rejects(f.save('http://usr/synthetic.png'), /保存失败/);
  assert.deepEqual(f.events.map(x => x.kind), ['beforeNative', 'native']); assert.equal(f.timers.size, 0);
});

test('native interaction has no deadline and completes only after the platform callback', async () => {
  const f = fixture({ pendingNative: true }), pending = f.save('http://tmp/synthetic.png');
  let settled = false; pending.then(() => { settled = true; });
  await Promise.resolve(); await Promise.resolve();
  assert.equal(f.timers.size, 0); assert.equal(settled, false);
  assert.deepEqual(f.events.map(x => x.kind), ['beforeNative', 'native']);
  f.nativeCalls[0].success({}); await pending;
  assert.equal(settled, true); assert.equal(f.timers.size, 0);
  assert.deepEqual(f.events.map(x => x.kind), ['beforeNative', 'native']);
});
