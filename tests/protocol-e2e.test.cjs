'use strict';
// Actual candidate JS helper -> loopback HTTP -> actual controller, transactional
// service and MyBatis -> new synthetic H2. Real candidate JWT + SessionHelper +
// UserService verify synthetic sessions. This is NOT servlet/filter routing,
// production authentication configuration, real MySQL or phone evidence.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const vm = require('node:vm');
const sourceRoot = process.env.SOURCE_ROOT;
const runMarker = process.env.PROTOCOL_FIXTURE_RUN;
const fixturePort = Number(process.env.PROTOCOL_FIXTURE_PORT);
assert.ok(Number.isInteger(fixturePort) && fixturePort > 1023 && fixturePort <= 65535, 'Missing loopback fixture port');
assert.ok(sourceRoot && /^[0-9a-f]{32}$/.test(runMarker || ''), 'Use run_protocol_e2e.py; no arbitrary server targets');
// The mini-program helper is CommonJS. Load its exact source in an explicit
// module context so unrelated ancestor package.json type:module cannot change it.
// Load the helper's actual identity/storage dependencies as well. Only the wx
// storage boundary is synthetic; no candidate module is replaced or rewritten.
const moduleCache = new Map(), localStorage = new Map();
const allowedModules = new Set(['save-protocol.js', 'account-identity.js', 'storage.js']);
function loadHelper(name) {
  assert.ok(allowedModules.has(name), 'Only candidate protocol dependencies may be loaded');
  if (moduleCache.has(name)) return moduleCache.get(name).exports;
  const filename = path.join(sourceRoot, 'utils', name), loaded = { exports: {} };
  moduleCache.set(name, loaded);
  const wx = { getStorageSync: key => localStorage.get(key), setStorageSync: (key, value) => localStorage.set(key, value),
    removeStorageSync: key => localStorage.delete(key), getStorageInfoSync: () => ({ keys: [...localStorage.keys()] }) };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { module: loaded, exports: loaded.exports, wx,
    require: spec => { assert.match(spec, /^\.\/[a-z-]+$/); return loadHelper(spec.slice(2) + '.js'); } },
    { filename, timeout: 5000 });
  return loaded.exports;
}
const protocol = loadHelper('save-protocol.js');
const BOX = 'BOX_CREATE_V1', DRAFT = 'DRAFT_CREATE_V1', UPDATE = 'BOX_DRAWING_UPDATE_V2';
const IDENTITIES = { '1': '11111111-1111-4111-8111-111111111111', '2': '22222222-2222-4222-8222-222222222222' };
const REPLACEMENT_IDENTITY = '33333333-3333-4333-8333-333333333333';
const TEST_SECRET = 'SYNTHETIC_E2E_ONLY_NEVER_DEPLOY_20261016_FIXED_SECRET';
let sessionTokens = {};
const A = '[[{"id":"A1","name":"A1","hex":"#112233","r":17,"g":34,"b":51,"isExternal":false}]]';
const B = '[[{"id":"B1","name":"B1","hex":"#445566","r":68,"g":85,"b":102,"isExternal":false}]]';
const drawing = pixels => ({ brand: 'SYNTHETIC', colorCount: 1, gridSize: 1, mappedPixelData: pixels || A });

function request(method, route, bodyText, owner = '1', extra = {}) {
  assert.match(route, /^\/(api|__fixture)\/[A-Za-z0-9_/-]+$/);
  return new Promise((resolve, reject) => {
    const headers = { 'X-Protocol-Fixture-Run': runMarker,
      ...(sessionTokens[owner] ? { 'X-Session-Id': sessionTokens[owner] } : {}),
      'Content-Type': 'application/json', ...(bodyText ? { 'Content-Length': Buffer.byteLength(bodyText) } : {}), ...extra };
    // A null override explicitly omits a header, used for required-header tests.
    for (const key of Object.keys(headers)) if (headers[key] == null) delete headers[key];
    const req = http.request({ hostname: '127.0.0.1', port: fixturePort, method, path: route, agent: false,
      headers }, res => {
      let text = '';
      res.setEncoding('utf8'); res.on('data', chunk => { text += chunk; });
      res.on('error', reject);
      res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(text) }); } catch (e) { reject(e); } });
    });
    req.setTimeout(15000, () => req.destroy(new Error('Loopback synthetic request timeout')));
    req.on('error', reject); if (bodyText) req.write(bodyText); req.end();
  });
}
async function fixture(action, value = {}) {
  const response = await request('POST', '/__fixture/' + action, JSON.stringify(value));
  assert.equal(response.status, 200); return response.body;
}
async function state() { const r = await request('GET', '/__fixture/state'); assert.equal(r.status, 200); return r.body; }
function recoveryKey(owner = '1', identity = IDENTITIES[owner]) { return 'draw_local_recovery_v3_user_' + owner + '_identity_' + identity; }
function pending(operation, suffix, payload = {}, owner = '1', identity = IDENTITIES[owner]) {
  const data = operation === UPDATE ? { ...drawing(), ...payload } : { ...drawing(), name: '合成图纸 🧵', sourceType: 'DRAW', ...payload };
  const command = protocol.command(operation, 'e2e_request_' + suffix, data);
  return protocol.makePending(operation, command, recoveryKey(owner, identity), {});
}
function send(p, owner = '1', headers = {}) { return request('POST', '/api' + protocol.OPERATIONS[p.operation].route, p.bodyText, owner, { ...protocol.requestHeaders(p), ...headers }); }
function lookup(p, owner = '1', headers = {}) { return request('GET', '/api/save-requests/' + p.operation + '/' + p.requestId, undefined, owner, { ...protocol.requestHeaders(p), ...headers }); }
function committed(p, response) {
  assert.equal(response.status, 200, JSON.stringify(response.body)); assert.equal(response.body.code, 0);
  const receipt = protocol.validateReceipt(p, response.body.data);
  assert.ok(receipt, 'Actual JS validates the actual Java receipt/hash'); assert.equal(receipt.outcome, 'COMMITTED');
  assert.equal(receipt.accountIdentity, p.accountIdentity);
  assert.equal(receipt.payloadSha256, crypto.createHash('sha256').update(protocol.canonical(p.operation, p.body)).digest('hex'));
  return receipt;
}
function terminalRejection(p, response, errorKey) {
  assert.equal(response.status, 409); assert.notEqual(response.body.code, 0);
  const receipt = protocol.validateReceipt(p, response.body.data);
  assert.ok(receipt); assert.equal(receipt.outcome, 'REJECTED'); assert.equal(receipt.errorKey, errorKey); return receipt;
}
function stableReceipt(receipt) { const copy = { ...receipt }; delete copy.replayed; delete copy.currentResourceState; return copy; }
beforeEach(async () => { await fixture('reset'); sessionTokens = await fixture('tokens'); localStorage.clear(); });

test('E01 capability advertises supported wire versions; missing JWT session writes nothing [M03]', async () => {
  const cap = await request('GET', '/api/save-protocol-capability');
  assert.equal(cap.status, 200);
  assert.equal(cap.body.data.identityHeader, 'X-Account-Identity');
  assert.equal(cap.body.data.identityBinding, 'ACCOUNT_IDENTITY_V1');
  const oldCapability = { ...cap.body.data };
  delete oldCapability.identityHeader; delete oldCapability.identityBinding;
  for (const operation of [BOX, DRAFT, UPDATE]) {
    assert.equal(protocol.supports(cap.body.data, operation), true);
    assert.equal(protocol.supports(oldCapability, operation), false, 'Legacy capability cannot enable identity-bound saving');
    for (const field of ['identityHeader', 'identityBinding']) {
      const missingField = { ...cap.body.data }; delete missingField[field];
      assert.equal(protocol.supports(missingField, operation), false, 'Missing ' + field);
      for (const value of [null, '', 'LEGACY_OR_UNKNOWN'])
        assert.equal(protocol.supports({ ...cap.body.data, [field]: value }, operation), false, 'Invalid ' + field);
    }
  }
  const p = pending(BOX, 'anonymous'); const response = await send(p, '0');
  assert.equal(response.status, 401); assert.equal(response.body.data.terminal, false);
  assert.equal(protocol.validateReceipt(p, response.body.data), null);
  assert.equal((await state()).totalBoxCount, 0); assert.equal((await state()).receiptCount, 0);
});

test('E02 Unicode BOX command generated by actual JS matches Java digest and validated receipt [I17 C03]', async () => {
  const p = pending(BOX, 'unicode_box'); const receipt = committed(p, await send(p));
  assert.equal(receipt.resourceType, 'BOX'); assert.equal(receipt.committedDrawingRevision, '0');
  const s = await state(); assert.equal(s.totalBoxCount, 1); assert.equal(s.receiptCount, 1);
  assert.equal(s.boxes[0].name, '合成图纸 🧵'); assert.equal(s.boxes[0].mapped_pixel_data, A);
  const copy = pending(BOX, 'explicit_copy'); const other = committed(copy, await send(copy));
  assert.notEqual(other.id, receipt.id); assert.equal((await state()).totalBoxCount, 2);
});

test('E03 full ten slots overwrite same ID once, preserve every non-drawing column and consume no slot [B01]', async () => {
  const before = await fixture('seed-boxes', { count: 10 }); const original = before.boxes[0];
  const p = pending(UPDATE, 'full_overwrite', { id: original.id, expectedDrawingRevision: '0', ...drawing(B) });
  const receipt = committed(p, await send(p));
  assert.equal(receipt.id, original.id); assert.equal(receipt.committedDrawingRevision, '1');
  const after = await state(); assert.equal(after.activeBoxCount, 10); assert.equal(after.totalBoxCount, 10); assert.equal(after.receiptCount, 1);
  const updated = after.boxes.find(row => row.id === original.id);
  const permitted = new Set(['brand', 'color_count', 'grid_size', 'mapped_pixel_data', 'focus_total_cells', 'drawing_revision', 'updated_at']);
  for (const key of Object.keys(original)) if (!permitted.has(key)) assert.deepEqual(updated[key], original[key], 'preserve ' + key);
  assert.equal(updated.mapped_pixel_data, B);
  assert.deepEqual(after.boxes.slice(1), before.boxes.slice(1), 'unrelated nine originals stay unchanged');
});

for (const operation of [BOX, DRAFT]) {
  test(`E04 ${operation} commit then actual HTTP socket close; frozen pending replays one ID [I01 I07]`, async () => {
    const p = pending(operation, 'lost_ack_' + operation);
    await assert.rejects(send(p, '1', { 'X-Protocol-Test-Drop-After-Commit': '1' }));
    p.hadUnknown = true;
    const persisted = JSON.parse(JSON.stringify(p)); const restored = protocol.restorePending(persisted, p.ownerKey);
    assert.ok(restored); assert.equal(restored.bodyText, p.bodyText); assert.equal(restored.hadUnknown, true);
    const before = await state(); assert.equal(before.receiptCount, 1);
    assert.equal(operation === BOX ? before.totalBoxCount : before.totalDraftCount, 1);
    const receipt = committed(restored, await send(restored)); assert.equal(receipt.replayed, true);
    const lookedUp = committed(restored, await lookup(restored)); assert.deepEqual(stableReceipt(lookedUp), stableReceipt(receipt));
    const after = await state(); assert.deepEqual(after, before, 'lookup and replay have no business mutation');
    if (operation === DRAFT) assert.match(receipt.expiresAt, /^\d{4}-\d\d-\d\dT/);
  });
}

test('E05 concurrent HTTP duplicate BOX creates share one durable receipt and ID [I01]', async () => {
  const p = pending(BOX, 'concurrent_same'); const responses = await Promise.all([send(p), send(p)]);
  const receipts = responses.map(r => committed(p, r)); assert.equal(receipts[0].id, receipts[1].id);
  assert.equal(receipts.filter(r => r.replayed === false).length, 1);
  const s = await state(); assert.equal(s.totalBoxCount, 1); assert.equal(s.receiptCount, 1);
});

test('E06 same-key payload variant is nonterminal conflict and cannot resolve original UNKNOWN [I02 C03]', async () => {
  const p = pending(BOX, 'variant'); const first = committed(p, await send(p)); p.hadUnknown = true;
  const variant = pending(BOX, 'variant', { name: '不同名称' }); const before = await state();
  const response = await send(variant);
  assert.equal(response.status, 409); assert.equal(response.body.data.errorKey, 'IDEMPOTENCY_PAYLOAD_CONFLICT');
  assert.equal(response.body.data.terminal, false); assert.equal(protocol.validateReceipt(p, response.body.data), null);
  assert.ok(protocol.restorePending(p, p.ownerKey)); assert.equal(p.hadUnknown, true);
  assert.deepEqual(await state(), before); assert.deepEqual(stableReceipt(committed(p, await send(p))), stableReceipt(first));
});

test('E07 concurrent HTTP CAS commands share baseline; exactly one commit and one durable conflict [B02]', async () => {
  const seeded = await fixture('seed-boxes', { count: 1 }); const id = seeded.boxes[0].id;
  const a = pending(UPDATE, 'cas_A', { id, expectedDrawingRevision: '0', ...drawing(A) });
  const b = pending(UPDATE, 'cas_B', { id, expectedDrawingRevision: '0', ...drawing(B) });
  // Concurrent dispatch reaches independent real transaction proxies; no claim of a forced lock ordering.
  const responses = await Promise.all([send(a), send(b)]); const commands = [a, b];
  assert.equal(responses.filter(r => r.body.code === 0).length, 1);
  responses.forEach((r, i) => r.body.code === 0 ? committed(commands[i], r) : terminalRejection(commands[i], r, 'DRAWING_VERSION_CONFLICT'));
  const s = await state(); assert.equal(s.totalBoxCount, 1); assert.equal(s.boxes[0].drawing_revision, '1'); assert.equal(s.receiptCount, 2);
});

test('E08 update lost ACK replays historical revision before CAS; later update is not overwritten [I11 I12]', async () => {
  const seeded = await fixture('seed-boxes', { count: 1 }); const id = seeded.boxes[0].id;
  const first = pending(UPDATE, 'update_lost', { id, expectedDrawingRevision: '0', ...drawing(B) });
  await assert.rejects(send(first, '1', { 'X-Protocol-Test-Drop-After-Commit': '1' }));
  const replay = committed(first, await send(first)); assert.equal(replay.committedDrawingRevision, '1');
  assert.equal((await state()).boxes[0].drawing_revision, '1');
  const second = pending(UPDATE, 'later_update', { id, expectedDrawingRevision: '1', ...drawing(A) });
  assert.equal(committed(second, await send(second)).committedDrawingRevision, '2'); const before = await state();
  assert.equal(committed(first, await send(first)).committedDrawingRevision, '1'); assert.deepEqual(await state(), before);
  assert.equal(before.boxes[0].drawing_revision, '2'); assert.equal(before.boxes[0].mapped_pixel_data, A);
});

test('E09 full-capacity rejected key stays rejected after deletion; explicit new key may create [I06]', async () => {
  const seeded = await fixture('seed-boxes', { count: 10 }); const p = pending(BOX, 'capacity_rejected');
  const first = terminalRejection(p, await send(p), 'CAPACITY_FULL');
  await fixture('delete-box', { id: seeded.boxes[0].id });
  assert.deepEqual(stableReceipt(terminalRejection(p, await send(p), 'CAPACITY_FULL')), stableReceipt(first));
  assert.equal((await state()).activeBoxCount, 9);
  committed(pending(BOX, 'new_intent_capacity'), await send(pending(BOX, 'new_intent_capacity')));
  const s = await state(); assert.equal(s.activeBoxCount, 10); assert.equal(s.receiptCount, 2);
});

test('E10 BOX receipt survives soft deletion; replay never resurrects target [B14 I13]', async () => {
  const p = pending(BOX, 'soft_deleted'); const first = committed(p, await send(p));
  await fixture('delete-box', { id: first.id }); const before = await state();
  const replay = committed(p, await send(p)); assert.equal(replay.currentResourceState, 'DELETED_OR_MISSING');
  assert.equal(replay.id, first.id); assert.equal(replay.committedAt, first.committedAt);
  assert.deepEqual(await state(), before); assert.equal(before.activeBoxCount, 0); assert.equal(before.totalBoxCount, 1);
});

test('E11 DRAFT receipt retains original expiry after synthetic expiry and physical deletion [I13 I17]', async () => {
  const p = pending(DRAFT, 'expired_draft'); const first = committed(p, await send(p));
  await fixture('expire-draft', { id: first.id }); const expiredState = await state();
  const expired = committed(p, await send(p)); assert.equal(expired.currentResourceState, 'EXPIRED');
  assert.equal(expired.expiresAt, first.expiresAt); assert.deepEqual(await state(), expiredState);
  await fixture('delete-draft', { id: first.id });
  const deleted = committed(p, await lookup(p)); assert.equal(deleted.currentResourceState, 'DELETED_OR_MISSING');
  assert.equal(deleted.expiresAt, first.expiresAt);
  committed(p, await send(p)); assert.equal((await state()).totalDraftCount, 0); assert.equal((await state()).receiptCount, 1);
});

test('E12 owner and operation isolate same key; another owner cannot look up original receipt [I15]', async () => {
  const p = pending(BOX, 'scoped_key'); const one = committed(p, await send(p));
  const p2 = pending(BOX, 'scoped_key', {}, '2');
  const hidden = await lookup(p2, '2'); assert.equal(hidden.status, 404); assert.equal(hidden.body.data.terminal, false);
  assert.equal(hidden.body.data.id, undefined); assert.equal(hidden.body.data.payloadSha256, undefined);
  const two = committed(p2, await send(p2, '2')); assert.notEqual(two.id, one.id);
  const draft = pending(DRAFT, 'scoped_key'); committed(draft, await send(draft));
  const s = await state(); assert.equal(s.totalBoxCount, 2); assert.equal(s.totalDraftCount, 1); assert.equal(s.receiptCount, 3);
});

test('E13 NOT_FOUND cannot authorize a replacement key; original later create and retry use one row [I10]', async () => {
  const p = pending(BOX, 'lookup_before_create'); const absent = await lookup(p);
  assert.equal(absent.status, 404); assert.equal(absent.body.data.errorKey, 'NOT_FOUND');
  assert.equal(protocol.validateReceipt(p, absent.body.data), null);
  const originalText = p.bodyText; const first = committed(p, await send(p));
  assert.equal(p.bodyText, originalText); assert.equal(committed(p, await send(p)).id, first.id);
  assert.equal((await state()).totalBoxCount, 1); assert.equal((await state()).receiptCount, 1);
});

test('E14 execution capability off keeps lookup/replay and rejects new keys without legacy fallback [C08 M04]', async () => {
  const p = pending(BOX, 'gate_original'); const first = committed(p, await send(p));
  await fixture('execution-enabled', { enabled: false });
  const cap = await request('GET', '/api/save-protocol-capability'); assert.equal(protocol.supports(cap.body.data, BOX), false);
  assert.equal(committed(p, await send(p)).id, first.id); assert.equal(committed(p, await lookup(p)).id, first.id);
  const fresh = pending(BOX, 'gate_new_key'); const response = await send(fresh);
  assert.equal(response.status, 426); assert.equal(response.body.data.terminal, false);
  assert.equal(protocol.validateReceipt(fresh, response.body.data), null);
  assert.equal((await state()).totalBoxCount, 1); assert.equal((await state()).receiptCount, 1);
});

test('E15 actual JS explains source URL scope and blocks before HTTP; original drawing/source survive [I18 C09]', async () => {
  const original = { ...drawing(), name: '合成来源', sourceType: 'LOCAL', sourceUrl: 'https://fixtures.invalid/local.png' };
  const snapshot = JSON.stringify(original);
  assert.throws(() => protocol.command(BOX, 'e2e_request_source_url', original), e => e.code === 'SOURCE_URL_NOT_SUPPORTED' && e.message === protocol.SOURCE_URL_MESSAGE);
  assert.equal(JSON.stringify(original), snapshot);
  const draftOriginal = { ...original, sourceType: 'DRAW' }, draftSnapshot = JSON.stringify(draftOriginal);
  assert.throws(() => protocol.command(DRAFT, 'e2e_request_draft_source', draftOriginal), e => e.code === 'SOURCE_URL_NOT_SUPPORTED' && e.message === protocol.SOURCE_URL_MESSAGE);
  assert.equal(JSON.stringify(draftOriginal), draftSnapshot);
  assert.throws(() => protocol.command(DRAFT, 'e2e_request_background', { ...drawing(), name: '背景', backgroundState: { synthetic: true } }), e => e.code === 'BACKGROUND_NOT_SUPPORTED');
  assert.equal((await state()).totalBoxCount, 0); assert.equal((await state()).totalDraftCount, 0); assert.equal((await state()).receiptCount, 0);
});

test('E16 wrong hash/protocol/operation/ID/revision/account identity and truncated live receipt are refused by actual JS [C03]', async () => {
  const seeded = await fixture('seed-boxes', { count: 1 });
  const p = pending(UPDATE, 'correlation', { id: seeded.boxes[0].id, expectedDrawingRevision: '0', ...drawing(B) });
  const receipt = committed(p, await send(p));
  for (const change of [{ payloadSha256: '0'.repeat(64) }, { hashVersion: 2 }, { protocol: 'BOX_CREATE_V1' },
    { operation: BOX }, { requestId: 'wrong_request_key_0123' }, { id: '999999' }, { committedDrawingRevision: '2' },
    { terminal: false }, { accountIdentity: IDENTITIES['2'] }, { accountIdentity: undefined }])
    assert.equal(protocol.validateReceipt(p, { ...receipt, ...change }), null, JSON.stringify(change));
  const incomplete = { ...receipt }; delete incomplete.committedAt; assert.equal(protocol.validateReceipt(p, incomplete), null);
  assert.ok(protocol.restorePending(p, p.ownerKey)); assert.equal((await state()).receiptCount, 1);
});

function nonterminal(response, status, errorKey, p) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.notEqual(response.body.code, 0); assert.equal(response.body.data.terminal, false);
  assert.equal(response.body.data.errorKey, errorKey);
  assert.equal(response.body.data.id, undefined); assert.equal(response.body.data.payloadSha256, undefined);
  assert.equal(protocol.validateReceipt(p, response.body.data), null);
}

test('E17 every write and receipt lookup requires a valid identity header bound to the JWT [identity HTTP boundary]', async () => {
  const before = await state();
  for (const operation of [BOX, DRAFT, UPDATE]) {
    const p = pending(operation, 'required_header_' + operation,
      operation === UPDATE ? { id: '9999', expectedDrawingRevision: '0' } : {});
    for (const value of [null, '', 'not-an-account-identity']) {
      const headers = { 'X-Account-Identity': value };
      nonterminal(await send(p, '1', headers), 400, 'ACCOUNT_IDENTITY_REQUIRED', p);
      nonterminal(await lookup(p, '1', headers), 400, 'ACCOUNT_IDENTITY_REQUIRED', p);
    }
    nonterminal(await send(p, '1', { 'X-Account-Identity': IDENTITIES['2'] }), 409, 'ACCOUNT_IDENTITY_MISMATCH', p);
    nonterminal(await lookup(p, '1', { 'X-Account-Identity': IDENTITIES['2'] }), 409, 'ACCOUNT_IDENTITY_MISMATCH', p);
  }
  assert.deepEqual(await state(), before, 'Missing/mismatched headers never create a row or receipt');
});

test('E18 same numeric ID with a replacement identity rejects old JWT and old pending [synthetic anomaly, not account clear]', async () => {
  const p = pending(BOX, 'replacement_old'); const oldReceipt = committed(p, await send(p));
  p.hadUnknown = true;
  const frozen = JSON.stringify(p), oldToken = sessionTokens['1'];
  await fixture('synthetic-replace-identity');
  sessionTokens = await fixture('tokens');
  assert.notEqual(sessionTokens['1'], oldToken);
  const before = await state();
  for (const dispatch of [send, lookup]) {
    nonterminal(await dispatch(p, '1', { 'X-Session-Id': oldToken }), 401, 'UNAUTHORIZED', p);
    nonterminal(await dispatch(p), 409, 'ACCOUNT_IDENTITY_MISMATCH', p);
  }
  assert.equal(JSON.stringify(p), frozen, 'Original unknown pending remains byte-for-byte intact');
  assert.equal(protocol.restorePending(p, recoveryKey('1', REPLACEMENT_IDENTITY)), null);
  assert.ok(protocol.restorePending(p, p.ownerKey), 'Old snapshot remains inspectable only within its old identity');
  assert.deepEqual(await state(), before, 'Neither old token nor replacement token can submit old pending');

  // The synthetic fixture intentionally left old receipts behind. A replacement
  // identity must not receive a valid receipt/target from that former identity.
  const sameKey = pending(BOX, 'replacement_old', {}, '1', REPLACEMENT_IDENTITY);
  const lookedUp = await lookup(sameKey);
  nonterminal(lookedUp, 409, 'ACCOUNT_IDENTITY_MISMATCH', sameKey);
  nonterminal(await send(sameKey), 409, 'ACCOUNT_IDENTITY_MISMATCH', sameKey);
  assert.equal(protocol.validateReceipt(sameKey, oldReceipt), null);
  assert.deepEqual(await state(), before);
  const fresh = pending(BOX, 'replacement_fresh', {}, '1', REPLACEMENT_IDENTITY);
  const receipt = committed(fresh, await send(fresh)); assert.notEqual(receipt.id, oldReceipt.id);
  assert.equal((await state()).receiptCount, 2);
});

function syntheticJwt(claims) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const input = header + '.' + payload;
  return input + '.' + crypto.createHmac('sha256', TEST_SECRET).update(input).digest('base64url');
}

test('E19 legacy subject-only, expired and wrong-signature JWTs cannot authorize or create identities [real JWT/SessionHelper]', async () => {
  const p = pending(BOX, 'invalid_jwt'), before = await state();
  const now = Math.floor(Date.now() / 1000);
  const legacy = syntheticJwt({ sub: 'synthetic-owner', iat: now, exp: now + 3600 });
  const expired = syntheticJwt({ sub: 'synthetic-owner', uid: '1', accountIdentity: IDENTITIES['1'], iat: now - 7200, exp: now - 3600 });
  const valid = sessionTokens['1'];
  const [header, payload, signature] = valid.split('.');
  const wrongSignature = header + '.' + payload + '.' + (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
  for (const token of [legacy, expired, wrongSignature]) {
    nonterminal(await send(p, '1', { 'X-Session-Id': token }), 401, 'UNAUTHORIZED', p);
    nonterminal(await lookup(p, '1', { 'X-Session-Id': token }), 401, 'UNAUTHORIZED', p);
  }
  assert.deepEqual(await state(), before);
});

test('E20 a JWT for an absent synthetic account cannot recreate it through openId [fault injection, not account clear]', async () => {
  const p = pending(BOX, 'absent_account');
  await fixture('synthetic-missing-owner'); const before = await state();
  assert.equal(before.users.length, 1); assert.equal(before.users[0].open_id, 'synthetic-other');
  nonterminal(await send(p), 401, 'UNAUTHORIZED', p);
  nonterminal(await lookup(p), 401, 'UNAUTHORIZED', p);
  assert.deepEqual(await state(), before, 'Session resolution does not recreate missing identity or business rows');
});

test('E21 server refuses raw ordinary source URLs even if a client bypasses preflight; no success or mutation [source scope]', async () => {
  const before = await state();
  for (const operation of [BOX, DRAFT]) {
    const p = pending(operation, 'raw_source_' + operation);
    const body = { ...p.body, sourceUrl: 'https://fixtures.invalid/preserved-source.png' }, frozen = JSON.stringify(body);
    const response = await request('POST', '/api' + protocol.OPERATIONS[operation].route, frozen, '1', protocol.requestHeaders(p));
    nonterminal(response, 400, 'SOURCE_URL_NOT_SUPPORTED', p);
    assert.equal(JSON.stringify(body), frozen); assert.equal(body.drawing.mappedPixelData, A);
    assert.match(response.body.message, /来源|原图/);
    assert.match(response.body.message, /保留/);
  }
  assert.deepEqual(await state(), before);
});
