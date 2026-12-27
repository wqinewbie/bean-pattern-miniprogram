const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { aiPng, markedExport } = require('../utils/ai-export-png');

// WeChat can hand file data back from a separate JS realm. Reproduce that
// boundary with an existing PNG, without sharing the host ArrayBuffer class.
const original = fs.readFileSync(path.join(__dirname, '../assets/icons/ai-sparkle-neutral-uhd.png'));
const other = vm.runInNewContext('Uint8Array.from(data).buffer', { data: original });
const id = '47'.repeat(16);

test('WeChat cross-realm PNG still gets one AI label and is cleaned up after saving', async () => {
  assert.equal(other instanceof ArrayBuffer, false);
  let written, removed;
  const runtime = {
    env: { USER_DATA_PATH: 'wxfile://usr' },
    getRandomValues({ success }) { success({ randomValues: new Uint8Array(16).fill(0x47).buffer }); },
    getFileSystemManager() {
      return {
        readFile({ success }) { success({ data: other }); },
        writeFile({ filePath, data, success }) { written = { filePath, data }; success({}); },
        unlink({ filePath }) { removed = filePath; }
      };
    }
  };
  const file = await markedExport(runtime, 'wxfile://tmp/board.png', () => {});
  assert.equal(file.filePath, written.filePath);
  const marked = Buffer.from(written.data);
  const label = marked.toString('utf8');
  assert.equal(label.split('<TC260:AIGC>').length, 2);
  const start = original.indexOf('IDAT') - 4;
  assert.ok(start > 8);
  assert.deepEqual(marked.subarray(0, start), original.subarray(0, start));
  assert.deepEqual(marked.subarray(marked.indexOf('IDAT') - 4), original.subarray(start));
  assert.throws(() => aiPng(written.data, id), /AI_EXPORT_LABEL_FAILED/);
  assert.equal(removed, undefined);
  file.cleanup();
  assert.equal(removed, file.filePath);
});

test('mislabelled objects, views and broken files do not pass the AI PNG gate', () => {
  for (const value of [null, {}, { [Symbol.toStringTag]: 'ArrayBuffer', byteLength: original.length },
    new Uint8Array(original), new ArrayBuffer(8), other.slice(0, -1)]) {
    assert.throws(() => aiPng(value, id), /AI_EXPORT_LABEL_FAILED/);
  }
});
