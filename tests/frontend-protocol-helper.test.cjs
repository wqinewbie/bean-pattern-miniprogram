'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {fixture,clone,IDENTITY_A,IDENTITY_B,OWNER_A,OWNER_B,IDENTITY_CAP,unboundCapabilities} = require('./protocol-harness.cjs');

// Scope: actual candidate JS helpers; synthetic native entropy and responses.
// This suite proves no server lock, SQL uniqueness, transaction or HTTP auth.
const OPS={box:'BOX_CREATE_V1',draft:'DRAFT_CREATE_V1',update:'BOX_DRAWING_UPDATE_V2'};
const KEY='Synthetic_Request_00000001';
const draw={brand:'MARD',colorCount:1,gridSize:2,mappedPixelData:'[[{"id":"A1","hex":"#123456","r":18,"g":52,"b":86},{"isExternal":true}]]'};
const legacy=()=>({name:'测试图纸',sourceType:'DRAW',...draw});
function referenceHash(operation,body) {
  const text=v=>v==null?'n;':'s'+Buffer.byteLength(String(v),'utf8')+':'+String(v);
  const integer=v=>'i'+String(v).length+':'+String(v);
  const d=body.drawing;
  const fields=[text(body.protocol),text(operation)];
  if(operation===OPS.update) fields.push(text(body.id),text(body.expectedDrawingRevision));
  else fields.push(text(body.name),text(operation===OPS.draft?'DRAW':body.sourceType));
  fields.push(text(d.brand),integer(d.colorCount),integer(d.gridSize),text(d.mappedPixelData));
  if(operation===OPS.box) fields.push(text(body.draftId),text(body.sourceUrl==null?'':body.sourceUrl));
  if(operation===OPS.draft) fields.push(text(body.boxId),text('DEFAULT_30_DAYS_V1'));
  return crypto.createHash('sha256').update('BEAN_SAVE_HASH_V1\n'+fields.join(''),'utf8').digest('hex');
}
function pendingFor(h,operation=OPS.box) {
  const input=operation===OPS.update?{...legacy(),id:'7'}:legacy();
  const body=h.command(operation,KEY,input,'5');
  return h.makePending(operation,body,OWNER_A,{generation:1,identity:'synthetic'});
}
function receipt(p,patch={}) {
  return {accountIdentity:p.accountIdentity,protocol:p.protocol,operation:p.operation,requestId:p.requestId,hashVersion:p.hashVersion,payloadSha256:p.payloadSha256,terminal:true,outcome:'COMMITTED',resourceType:p.operation===OPS.draft?'DRAFT':'BOX',id:'7',committedDrawingRevision:p.operation===OPS.update?'6':'0',committedAt:'2026-10-16T00:00:00Z',currentResourceState:'AVAILABLE',...patch};
}

for(const operation of Object.values(OPS)) {
  test(`[I02 I16 I17] ${operation} hashes its command with independent UTF-8 framing`,()=>{
    const h=fixture().load('utils/save-protocol.js');
    const p=pendingFor(h,operation);
    assert.equal(h.payloadHash(operation,p.body),referenceHash(operation,p.body));
    assert.equal(p.payloadSha256,referenceHash(operation,p.body));
    const reversed=Object.fromEntries(Object.entries(p.body).reverse());
    assert.equal(h.payloadHash(operation,reversed),p.payloadSha256,'outer field order is irrelevant');
    const changed=clone(p.body); changed.drawing.mappedPixelData+=' ';
    assert.notEqual(h.payloadHash(operation,changed),p.payloadSha256,'inner JSON bytes stay significant');
  });
}

test('[I17] missing/null references normalize equally while frozen JSON is byte stable',()=>{
  const h=fixture().load('utils/save-protocol.js');
  const a=h.command(OPS.box,KEY,legacy());
  const b=h.command(OPS.box,KEY,{...legacy(),draftId:null,sourceUrl:null});
  assert.equal(h.payloadHash(OPS.box,a),h.payloadHash(OPS.box,b));
  const p=h.makePending(OPS.box,a,OWNER_A,{});
  a.drawing.mappedPixelData='[]';
  assert.equal(p.bodyText,JSON.stringify(p.body));
  assert.equal(p.body.drawing.mappedPixelData,draw.mappedPixelData);
});

for(const [field,value] of [['taskId','8'],['sourceBoxId','8'],['historyId','8'],['snapshotMeta','{}'],['saveKey','HISTORY:8']]) {
  test(`[B11 I18] command rejects trusted provenance ${field} instead of dropping it`,()=>{
    const h=fixture().load('utils/save-protocol.js');
    assert.throws(()=>h.command(OPS.box,KEY,{...legacy(),[field]:value}));
  });
}

test('[C09] draft command rejects background state instead of silently claiming cloud persistence',()=>{
  const h=fixture().load('utils/save-protocol.js');
  assert.throws(()=>h.command(OPS.draft,KEY,{...legacy(),backgroundState:'{"backgroundImage":"synthetic-local"}'}));
});

test('[C04 I15] durable pending rejects another owner and tampered frozen body',()=>{
  const h=fixture().load('utils/save-protocol.js');
  const p=pendingFor(h);
  assert.ok(h.restorePending(clone(p),OWNER_A));
  assert.equal(h.restorePending(clone(p),OWNER_A.replace('user_101','user_202')),null);
  const edited=clone(p); edited.body.name='changed';
  assert.equal(h.restorePending(edited,OWNER_A),null);
  assert.equal(h.restorePending({attemptId:'old_unknown'},OWNER_A),null);
});

test('[C08] pending from an unsupported protocol/hash version is retained by caller rather than reinterpreted',()=>{
  const h=fixture().load('utils/save-protocol.js');
  for(const field of ['protocol','hashVersion']) {
    const p=pendingFor(h);p[field]=field==='protocol'?'FUTURE_SAVE_PROTOCOL':2;
    const original=JSON.stringify(p);
    assert.equal(h.restorePending(p,OWNER_A),null);
    assert.equal(JSON.stringify(p),original,'validator must not mutate stored pending');
  }
});

test('[C03 I11] matching update receipt accepts exactly the expected next revision',()=>{
  const h=fixture().load('utils/save-protocol.js');
  const p=pendingFor(h,OPS.update);
  assert.ok(h.validateReceipt(p,receipt(p)));
  for(const revision of ['5','7',6,'06','9223372036854775808']) {
    assert.equal(h.validateReceipt(p,receipt(p,{committedDrawingRevision:revision})),null);
  }
});

for(const [field,value] of [['protocol','WRONG'],['operation',OPS.draft],['requestId','Wrong_Request_00000001'],['hashVersion',2],['payloadSha256','0'.repeat(64)],['terminal',false],['outcome','PENDING'],['id','8'],['resourceType','DRAFT']]) {
  test(`[C03] update receipt rejects mismatched ${field}`,()=>{
    const h=fixture().load('utils/save-protocol.js');
    const p=pendingFor(h,OPS.update);
    assert.equal(h.validateReceipt(p,receipt(p,{[field]:value})),null);
  });
}

test('[C03 I02] rejection must be complete and bound to the original command',()=>{
  const h=fixture().load('utils/save-protocol.js');
  const p=pendingFor(h);
  const rejected=receipt(p,{outcome:'REJECTED',errorKey:'CAPACITY_FULL',recordedAt:'2026-10-16T00:00:00Z'});
  assert.ok(h.validateReceipt(p,rejected));
  for(const key of ['terminal','requestId','errorKey','payloadSha256']) {
    const truncated={...rejected};delete truncated[key];
    assert.equal(h.validateReceipt(p,truncated),null);
  }
  assert.equal(h.validateReceipt(p,{...rejected,payloadSha256:'f'.repeat(64),errorKey:'IDEMPOTENCY_PAYLOAD_CONFLICT'}),null);
});

test('[I16 C01] request identity uses provided native entropy and fails closed without it',async()=>{
  const f=fixture(), h=f.load('utils/save-protocol.js');
  const first=await h.randomRequestId(f.wx),second=await h.randomRequestId(f.wx);
  assert.match(first,/^[A-Za-z0-9_-]{16,80}$/);assert.notEqual(first,second);assert.equal(f.state.randomCalls,2);
  await assert.rejects(()=>h.randomRequestId({}));
  f.state.randomFail=true;await assert.rejects(()=>h.randomRequestId(f.wx));
});

test('[M03 C08] capability requires exact protocol, enabled state and supported hash version',()=>{
  const h=fixture().load('utils/save-protocol.js');
  const valid={...IDENTITY_CAP,enabled:true,requestHashVersion:1,protocols:['DRAWING_UPDATE_V2','BOX_CREATE_V1','DRAFT_CREATE_V1']};
  for(const op of Object.values(OPS))assert.equal(h.supports(valid,op),true);
  assert.equal(h.supports({...valid,enabled:false},OPS.update),false);
  assert.equal(h.supports({...valid,requestHashVersion:2},OPS.update),false);
  assert.equal(h.supports({...valid,protocols:['DRAWING_UPDATE_V1']},OPS.update),false);
  assert.equal(h.supports(valid,'UNKNOWN_OPERATION'),false);
});

test('[I16 I17] portable SHA-256 matches independent Node crypto for Unicode and padding boundaries',()=>{
  const h=fixture().load('utils/save-protocol.js');
  for(const text of ['', 'abc', '拼豆🐈', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'x'.repeat(129)]) {
    assert.equal(h.sha256(text),crypto.createHash('sha256').update(text,'utf8').digest('hex'));
  }
});

test('[B16 C03] decimal revision increment preserves BIGINT precision and rejects overflow',()=>{
  const h=fixture().load('utils/save-protocol.js');
  assert.equal(h.incrementRevision('9007199254740992'),'9007199254740993');
  assert.equal(h.incrementRevision('0'),'1');
  assert.throws(()=>h.incrementRevision('9223372036854775807'));
});

test('[C03 I16] unsafe numeric IDs cannot masquerade as precise BIGINT strings or associations',()=>{
  const h=fixture().load('utils/save-protocol.js');
  assert.equal(h.wireId(9007199254740992),null);assert.equal(h.wireId(1.5),null);
  assert.equal(h.wireId('9007199254740993'),'9007199254740993');assert.equal(h.wireId(7),'7');
  assert.throws(()=>h.command(OPS.box,KEY,{...legacy(),draftId:9007199254740992}));
  assert.throws(()=>h.command(OPS.draft,KEY,{...legacy(),boxId:9007199254740992}));
  assert.equal(h.command(OPS.box,KEY,{...legacy(),draftId:'9007199254740993'}).draftId,'9007199254740993');
});

module.exports={referenceHash,receipt,OPS};

test('[CAP-01] every operation requires explicit supported identity header and binding',()=>{
  const h=fixture().load('utils/save-protocol.js');
  const valid={...IDENTITY_CAP,enabled:true,requestHashVersion:1,protocols:['DRAWING_UPDATE_V2','BOX_CREATE_V1','DRAFT_CREATE_V1']};
  for(const operation of Object.values(OPS)) {
    assert.equal(h.supports(valid,operation),true);
    for(const [label,capability] of unboundCapabilities(valid)) assert.equal(h.supports(capability,operation),false,operation+': '+label);
  }
});

test('[IDENTITY-01] frozen pending binds numeric owner and server identity independently of payload hash',()=>{
  const h=fixture().load('utils/save-protocol.js'),a=pendingFor(h);
  const b=h.makePending(OPS.box,a.body,OWNER_B,{});
  assert.equal(a.version,2);assert.equal(a.accountIdentity,IDENTITY_A);
  assert.equal(b.accountIdentity,IDENTITY_B);assert.equal(a.payloadSha256,b.payloadSha256,'identity is not silently inserted into V1 hash framing');
  assert.equal(h.restorePending(a,OWNER_B),null);
  assert.equal(h.restorePending({...a,accountIdentity:IDENTITY_B},OWNER_A),null);
  assert.deepEqual(clone(h.requestHeaders(a)),{'X-Account-Identity':IDENTITY_A});
});

test('[IDENTITY-02] id-only and pre-identity pending remain immutable and cannot be upgraded',()=>{
  const h=fixture().load('utils/save-protocol.js'),p=pendingFor(h);
  for(const candidate of [
    {...p,version:1,ownerKey:'draw_local_recovery_v2_user_101'},
    {...p,accountIdentity:undefined},
    {...p,ownerKey:'draw_local_recovery_v2_user_101'}
  ]) {
    const before=JSON.stringify(candidate);
    assert.equal(h.restorePending(candidate,OWNER_A),null);assert.equal(JSON.stringify(candidate),before);
  }
  assert.throws(()=>h.makePending(OPS.box,p.body,'draw_local_recovery_v2_user_101',{}));
});

for(const outcome of ['COMMITTED','REJECTED']) {
  test(`[IDENTITY-03] ${outcome} receipt missing/wrong account identity cannot terminate a pending`,()=>{
    const h=fixture().load('utils/save-protocol.js'),p=pendingFor(h);
    const valid=receipt(p,{outcome,errorKey:'CAPACITY_FULL',recordedAt:'2026-10-16T00:00:00Z'});
    assert.ok(h.validateReceipt(p,valid));
    for(const accountIdentity of [undefined,'',IDENTITY_B]) assert.equal(h.validateReceipt(p,{...valid,accountIdentity}),null);
  });
}

for(const operation of [OPS.box,OPS.draft]) {
  test(`[SOURCE-01] ${operation} refuses nonempty source URL with an actionable reason without mutating the input`,()=>{
    const h=fixture().load('utils/save-protocol.js');
    const input={...legacy(),sourceUrl:'https://synthetic.invalid/original.png'},before=JSON.stringify(input);
    assert.throws(()=>h.command(operation,KEY,input),error=>{
      assert.equal(error.code,'SOURCE_URL_NOT_SUPPORTED');
      assert.match(error.message,/来源记录/);assert.match(error.message,/保留/);assert.match(error.message,/历史|草稿/);return true;
    });
    assert.equal(JSON.stringify(input),before);
  });
}
