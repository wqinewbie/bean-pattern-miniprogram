'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {fixture,flush,clone,IDENTITY_A,IDENTITY_B,OWNER_A,OWNER_B}=require('./protocol-harness.cjs');

// Real identity/recovery/request modules; profile/login payloads below are
// synthetic. These checks cannot establish JWT revocation or backend identity.
const profile=(accountIdentity=IDENTITY_A,id='101')=>({id,accountIdentity});

test('[IDENTITY-04] persisted identity metadata alone never authorizes cloud recovery',async()=>{
  const values=new Map([['account_identity_v1',profile()]]),f=fixture({values,noIdentity:true});
  assert.equal(f.identity.current(),null);
  const work=f.load('utils/pattern-recovery.js').resolveKey(f.page._ownedRequest,f.values.get('sessionId'));
  assert.equal(f.requests('/user/profile','GET').length,1,'profile endpoint must reconfirm identity');
  f.respond('/user/profile',profile());assert.equal(await work,OWNER_A);
  assert.deepEqual(clone(f.identity.current()),profile());
});

test('[IDENTITY-05] malformed or absent identity and imprecise user ID fail profile binding',()=>{
  const f=fixture(),identity=f.identity;
  for(const invalid of [{id:101},{id:101,accountIdentity:''},{id:101,accountIdentity:'not-a-uuid'},
    {id:101,accountIdentity:'11111111-1111-1111-8111-111111111111'},
    {id:101,accountIdentity:'11111111-1111-5111-8111-111111111111'},
    {id:101,accountIdentity:'11111111-1111-4111-c111-111111111111'},
    {id:101,accountIdentity:'12345678-1234-4ABC-8DEF-123456789ABC'},
    {id:9007199254740992,accountIdentity:IDENTITY_A},{id:'9223372036854775808',accountIdentity:IDENTITY_A}]) {
    assert.throws(()=>identity.profileBinding(invalid),e=>e.code==='ACCOUNT_IDENTITY_REQUIRED');
  }
  assert.equal(identity.ownerKey(profile(IDENTITY_A,'9007199254740993')),
    'draw_local_recovery_v3_user_9007199254740993_identity_'+IDENTITY_A);
  assert.deepEqual(clone(identity.parseOwnerKey(OWNER_A+'_guest_claim')),profile());
  assert.equal(identity.parseOwnerKey('draw_local_recovery_v2_user_101'),null);
});

test('[IDENTITY-06] incomplete login never publishes its token or inherits previous owner binding',()=>{
  const f=fixture(),before=f.values.get('sessionId');
  assert.throws(()=>f.identity.acceptLogin({id:101},'SYNTHETIC_INVALID_LOGIN'),e=>e.code==='ACCOUNT_IDENTITY_REQUIRED');
  assert.equal(f.values.get('sessionId'),before);
  assert.deepEqual(clone(f.identity.current()),profile());
});

test('[IDENTITY-07] an old profile callback cannot replace the current login identity',()=>{
  const f=fixture();f.identity.acceptLogin(profile(IDENTITY_B),'SYNTHETIC_NEW_TOKEN');
  assert.throws(()=>f.identity.acceptProfile(profile(),'SYNTHETIC_OWNER_A'),/SESSION_CHANGED/);
  assert.deepEqual(clone(f.identity.current()),profile(IDENTITY_B));
});

test('[IDENTITY-08] same identity refreshed token resolves the same key; old page and handoff stay stale',async()=>{
  const f=fixture(),before=f.identity.capture();f.patternOp.claimHandoff('synthetic_old_handoff');
  f.identity.acceptLogin(profile(),'SYNTHETIC_REFRESHED_TOKEN');
  assert.equal(f.identity.matches(before),false);assert.equal(f.patternOp.current(f.page),false);
  assert.equal(f.patternOp.consumeHandoff('synthetic_old_handoff'),false);
  const api=f.load('utils/request.js').forOwner('SYNTHETIC_REFRESHED_TOKEN');
  const work=f.load('utils/pattern-recovery.js').resolveKey(api,'SYNTHETIC_REFRESHED_TOKEN');
  f.respond('/user/profile',profile());assert.equal(await work,OWNER_A);
});

test('[IDENTITY-09] same token and numeric ID with replacement server identity invalidates old page/handoff',()=>{
  const f=fixture(),before=f.identity.capture();f.patternOp.claimHandoff('synthetic_old_handoff');
  f.identity.acceptProfile(profile(IDENTITY_B),f.values.get('sessionId'));
  assert.equal(f.identity.matches(before),false);assert.equal(f.patternOp.current(f.page),false);
  assert.equal(f.patternOp.consumeHandoff('synthetic_old_handoff'),false);
  assert.equal(f.identity.ownerKey(f.identity.current()),OWNER_B);
});

test('[IDENTITY-10] explicit session clearing invalidates verified binding without deleting isolated drawings',()=>{
  const f=fixture();const draft={state:{gridData:[['#123456']]},provenance:{old:true}};
  f.values.set(OWNER_A,clone(draft));f.values.set('draw_local_recovery_v2_user_101',clone(draft));
  f.storage.clearSession();
  assert.equal(f.identity.current(),null);assert.equal(f.values.has('sessionId'),false);
  assert.deepEqual(f.values.get(OWNER_A),draft);assert.deepEqual(f.values.get('draw_local_recovery_v2_user_101'),draft);
});

const guardedRoutes=[['get','/save-requests/BOX_CREATE_V1/Synthetic_Request_00000001'],
  ...Object.values(require('../utils/save-protocol').OPERATIONS).map(operation=>['post',operation.route])];
// All published operations must reject a frozen identity before network dispatch.
for(const [method,route] of guardedRoutes) {
  test(`[IDENTITY-11] ${method.toUpperCase()} ${route} cannot dispatch frozen A header using replacement B identity`,async()=>{
    const f=fixture();f.identity.acceptProfile(profile(IDENTITY_B),f.values.get('sessionId'));
    const api=f.load('utils/request.js').forOwner(f.values.get('sessionId'));
    const work=api[method](route,method==='get'?undefined:{requestId:'Synthetic_Request_00000001'},{'X-Account-Identity':IDENTITY_A});
    assert.equal(f.state.requests.length,0);
    await assert.rejects(work,error=>/ACCOUNT_IDENTITY_MISMATCH/.test(String(error.code || error.message)));
    assert.equal(f.state.requests.length,0);
  });
}

test('[IDENTITY-26] trusted box route requires identity and permits the exact verified binding',async()=>{
  const f=fixture(),api=f.load('utils/request.js').forOwner(f.values.get('sessionId'));
  const missing=api.post('/box/trusted-create-v1',{});
  assert.equal(f.state.requests.length,0);
  await assert.rejects(missing,error=>error.errorKey==='ACCOUNT_IDENTITY_REQUIRED');
  const work=api.post('/box/trusted-create-v1',{}, {'X-Account-Identity':IDENTITY_A});
  assert.equal(f.requests('/box/trusted-create-v1','POST').length,1);
  f.respond('/box/trusted-create-v1',{accepted:true});
  assert.equal((await work).accepted,true);
});

test('[IDENTITY-12] server profile announcing recreated identity aborts current recovery open and preserves old bytes',async()=>{
  const f=fixture();const old={state:{pixels:'synthetic-old-owner'},provenance:{requestId:'old'}};
  f.values.set(OWNER_A,clone(old));
  const work=f.load('utils/pattern-recovery.js').resolveKey(f.page._ownedRequest,f.values.get('sessionId'));
  const rejected=assert.rejects(work,/ACCOUNT_IDENTITY_MISMATCH/);
  f.respond('/user/profile',profile(IDENTITY_B));await rejected;await flush();
  assert.deepEqual(f.values.get(OWNER_A),old);assert.equal(f.values.has(OWNER_B),false);
  assert.equal(f.state.requests.filter(r=>r.method==='POST').length,0);
});

test('[IDENTITY-25] owner-key parsing accepts canonical UUID v4 variants and rejects other versions/variants/case',()=>{
  const f=fixture();
  for(const variant of ['8','9','a','b']) {
    const accountIdentity='12345678-1234-4abc-'+variant+'def-123456789abc';
    const key='draw_local_recovery_v3_user_101_identity_'+accountIdentity;
    assert.equal(f.identity.parseOwnerKey(key).accountIdentity,accountIdentity);
    assert.equal(f.identity.ownerKey({id:'101',accountIdentity}),key);
  }
  for(const invalid of ['12345678-1234-1abc-8def-123456789abc','12345678-1234-5abc-8def-123456789abc',
    '12345678-1234-4abc-cdef-123456789abc','12345678-1234-4ABC-8DEF-123456789ABC']) {
    assert.equal(f.identity.parseOwnerKey('draw_local_recovery_v3_user_101_identity_'+invalid),null);
    assert.throws(()=>f.identity.profileBinding({id:'101',accountIdentity:invalid}),e=>e.code==='ACCOUNT_IDENTITY_REQUIRED');
  }
});
