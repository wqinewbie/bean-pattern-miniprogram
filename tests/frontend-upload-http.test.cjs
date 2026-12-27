'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fixture, OWNER_A, IDENTITY_B } = require('./protocol-harness.cjs');

function uploading(kind) {
  const f = fixture();
  f.wx.uploadFile = options => { f.upload = options; return { abort() {} }; };
  const api = f.load('utils/request.js');
  f.start = () => kind === 'ordinary'
    ? api.uploadImage('/synthetic.png', '/pattern/convert')
    : api.postPatternExperiment('/synthetic.png', { gridSize: 48 });
  f.reply = (statusCode, body) => f.upload.success({ statusCode,
    data: typeof body === 'string' ? body : JSON.stringify(body) });
  return f;
}

test('HTTP failure overrides a success-shaped upload body in both retained clients', async () => {
  for (const kind of ['ordinary', 'experimental']) {
    const f = uploading(kind), work = f.start();
    const rejected = assert.rejects(work, e => e.statusCode === 503 && !/成功|success/i.test(e.message));
    f.reply(503, { code: 0, message: 'success', data: { imageUrl: 'https://synthetic.invalid/result' } });
    await rejected;
    assert.equal(f.values.get('sessionId'), 'SYNTHETIC_OWNER_A');
  }
});

test('non-JSON401 invalidates only current session and preserves identity-scoped drawing bytes', async () => {
  for (const kind of ['ordinary', 'experimental']) {
    const f = uploading(kind), drawing = { pixels: [['#112233']], pending: { requestId: 'synthetic-pending' } };
    f.values.set(OWNER_A, drawing);
    const work = f.start(), rejected = assert.rejects(work, e => e.message === 'UNAUTHORIZED' && e.statusCode === 401);
    f.reply(401, '<html>unauthorized gateway</html>');
    await rejected;
    assert.equal(f.values.has('sessionId'), false);
    assert.equal(f.identity.current(), null);
    assert.deepEqual(f.values.get(OWNER_A), drawing);
  }
});

test('late401 from a previous identity cannot clear a newly verified session', async () => {
  for (const kind of ['ordinary', 'experimental']) {
    const f = uploading(kind), work = f.start();
    const rejected = assert.rejects(work, /SESSION_CHANGED/);
    f.identity.acceptLogin({ id: 101, accountIdentity: IDENTITY_B }, 'SYNTHETIC_OWNER_B');
    f.reply(401, '<html>old unauthorized</html>');
    await rejected;
    assert.equal(f.values.get('sessionId'), 'SYNTHETIC_OWNER_B');
    assert.equal(f.identity.current().accountIdentity, IDENTITY_B);
  }
});

test('valid200 upload response remains successful and does not clear identity', async () => {
  for (const kind of ['ordinary', 'experimental']) {
    const f = uploading(kind), work = f.start();
    f.reply(200, { code: 0, data: { sourceSha256: 'synthetic-hash', width: 48 } });
    assert.deepEqual(JSON.parse(JSON.stringify(await work)), { sourceSha256: 'synthetic-hash', width: 48 });
    assert.equal(f.values.get('sessionId'), 'SYNTHETIC_OWNER_A');
  }
});

test('HTTP failure with an HTML body retains status and never exposes markup as a success', async () => {
  for (const kind of ['ordinary', 'experimental']) {
    const f = uploading(kind), work = f.start();
    const rejected = assert.rejects(work, e => e.statusCode === 502 && !e.message.includes('<html>'));
    f.reply(502, '<html>bad gateway</html>');
    await rejected;
  }
});

test('business rejection retains error metadata; malformed200 remains rejected', async () => {
  for (const kind of ['ordinary', 'experimental']) {
    const f = uploading(kind), work = f.start();
    const rejected = assert.rejects(work, e => e.statusCode === 409 && e.code === 40912 && e.errorKey === 'SOURCE_CONFLICT');
    f.reply(409, { code: 40912, message: 'Source changed', data: { errorKey: 'SOURCE_CONFLICT' } });
    await rejected;
    const g = uploading(kind), second = g.start(), malformed = assert.rejects(second, e => e.statusCode === 200 && /解析/.test(e.message));
    g.reply(200, 'not-json'); await malformed;
  }
});
