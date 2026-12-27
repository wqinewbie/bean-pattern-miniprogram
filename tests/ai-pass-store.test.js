const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const cache = new Map();
let sale, pending, post, launch, requests;
global.wx = {
  getStorageSync: key => cache.get(key),
  setStorageSync: (key, value) => cache.set(key, value),
  removeStorageSync: key => cache.delete(key),
  getRandomValues: ({ success }) => success({ randomValues: new Uint8Array(16).fill(5) }),
  requestVirtualPayment: args => launch(args)
};
require('../utils/config').TOOLS_ONLY_RELEASE = false;
const identity = require('../utils/account-identity');
const request = require('../utils/request');
const store = require('../utils/ai-pass-store');
const OWNER = { id: '15', accountIdentity: '77777777-7777-4777-b777-777777777777' };
const OTHER = { id: '16', accountIdentity: '55555555-5555-4555-b555-555555555555' };
const PACK = { code: 'pass', name: '测试次数', passes: 3, amountCents: 500 };
const ORDER = { orderNo: 'synthetic111', name: PACK.name, amountCents: 500, passes: 3, status: 'PENDING', canPay: true };
const PARAMS = { orderNo: ORDER.orderNo, status: 'PENDING', provider: 'midas', mock: false, mode: 'short_series_goods',
  signData: JSON.stringify({ env: 1, outTradeNo: ORDER.orderNo, attach: ORDER.orderNo, productId: 'fixture',
     buyQuantity: 1, currencyType: 'CNY', goodsPrice: ORDER.amountCents }), paySig: 'a'.repeat(64), signature: 'b'.repeat(64) };
const tap = { currentTarget: { dataset: { order: ORDER.orderNo } } };
const prefix = 'ai_pass_store_v1_' + OWNER.id + '_' + OWNER.accountIdentity;

function page() {
  return { ...store, _creditVisible: true, data: { aiPassOrders: [] }, walletReads: 0,
    creditOwner: () => cache.get('sessionId'),
    setData(update) { Object.assign(this.data, update); },
    async loadCreditCenter() { this.walletReads++; }
  };
}
beforeEach(() => {
  cache.clear(); identity.clear(); identity.acceptLogin(OWNER, 'session-one');
  sale = { pack: PACK, orders: [], hasMore: false }; pending = null; requests = [];
  launch = () => { throw new Error('unexpected payment sheet'); };
  post = () => { throw new Error('unexpected post'); };
  request.forOwner = () => ({
    async get(url, options) {
      assert.equal(url, '/credits/ai-pass');
      return { ...sale, acknowledgedRequest: !!pending && options.pendingRequest === pending };
    },
    async post(url, data) {
      requests.push({ url, data });
      return post(url, data);
    }
  });
});

test('create result lost and same account reopens the server order without sending another create', async () => {
  const first = page();
  await first.loadAiPassStore();
  post = (_, data) => {
    pending = data.clientRequestId;
    sale.orders = [ORDER];
    first._creditVisible = false;
    throw new Error('network response lost');
  };
  await first.onAiPassCreate();
  assert.equal(cache.get(prefix).clientRequestId, pending);
  identity.acceptLogin(OWNER, 'session-two');
  const next = page();
  await next.loadAiPassStore();
  assert.equal(next.data.aiPassOrders[0].orderNo, ORDER.orderNo);
  assert.equal(cache.has(prefix), false);
  assert.equal(requests.length, 1);
});

test('duplicate taps are serialized and native success stays pending until server delivery', async () => {
  const current = page();
  sale.orders = [ORDER];
  await current.loadAiPassStore();
  let nativeCalls = 0;
  launch = args => {
    nativeCalls++;
    assert.equal(args.signData, PARAMS.signData);
    args.complete({ errMsg: 'requestVirtualPayment:ok' });
  };
  post = url => url.endsWith('/payment') ? PARAMS : ORDER;
  await Promise.all([current.onAiPassPay(tap), current.onAiPassPay(tap)]);
  assert.equal(nativeCalls, 1);
  assert.equal(current.data.aiPassMessage, '等待微信确认');
  assert.equal(current.data.aiPassOrders[0].canOpen, false);
  assert.equal(current.walletReads, 0);
  await current.onAiPassPay(tap);
  assert.equal(nativeCalls, 1);
  sale.orders = [{ ...ORDER, status: 'PAID', deliverStatus: 'SUCCESS', canPay: false }];
  post = () => sale.orders[0];
  await current.onAiPassRefresh(tap);
  assert.equal(current.data.aiPassMessage, '次数已到账');
  assert.equal(current.walletReads, 1);
  assert.equal([...cache.values()].some(value => value === PARAMS || value === PARAMS.paySig), false);
});

test('lost payment parameters resume the same prepared attempt after reopening without launching twice', async () => {
  const original = page();
  sale.orders = [ORDER];
  await original.loadAiPassStore();
  let prepared;
  post = (url, data) => {
    assert.equal(url, '/credits/ai-pass/orders/' + ORDER.orderNo + '/payment');
    prepared = data.clientAttemptId;
    assert.match(prepared, /^[a-f0-9]{32}$/);
    sale.orders = [{ ...ORDER, canPay: false, checkoutIssued: true, checkoutRetryable: true }];
    original._creditVisible = false;
    throw new Error('payment parameters response lost');
  };
  await original.onAiPassPay(tap);
  const marker = prefix + '_opened_' + ORDER.orderNo;
  assert.deepEqual(cache.get(marker), { id: prepared });

  identity.acceptLogin(OWNER, 'session-two');
  const reopened = page();
  await reopened.loadAiPassStore();
  assert.equal(reopened.data.aiPassOrders[0].canOpen, true);
  let nativeCalls = 0;
  launch = args => {
    nativeCalls++;
    assert.deepEqual(cache.get(marker), { id: prepared, phase: 'OPENED' });
    args.complete({ errMsg: 'requestVirtualPayment:ok' });
  };
  post = (url, data) => {
    if (url.endsWith('/payment')) {
      assert.deepEqual(data, { clientAttemptId: prepared });
      return PARAMS;
    }
    assert.ok(url.endsWith('/refresh'));
    return sale.orders[0];
  };
  await Promise.all([reopened.onAiPassPay(tap), reopened.onAiPassPay(tap)]);
  assert.equal(nativeCalls, 1);
  assert.equal(reopened.data.aiPassOrders[0].canOpen, false);
  assert.equal(reopened.data.aiPassMessage, '等待微信确认');
  assert.equal(reopened.walletReads, 0);
  await reopened.onAiPassPay(tap);
  assert.equal(requests.filter(call => call.url.endsWith('/payment')).length, 2);

  // The server advertises a matching-attempt retry, but another installation
  // without the local attempt can only refresh the original order.
  cache.delete(marker);
  const otherDevice = page();
  await otherDevice.loadAiPassStore();
  assert.equal(otherDevice.data.aiPassOrders[0].canOpen, false);
});

test('a refund review refreshes the wallet and keeps the paid order from opening checkout', async () => {
  const current = page();
  sale.orders = [{ ...ORDER, status:'PAID', deliverStatus:'SUCCESS', canPay:false }];
  await current.loadAiPassStore();
  post = () => {
    sale.orders = [{ ...sale.orders[0], deliverStatus:'MANUAL_REVIEW', refundReview:true }];
    return sale.orders[0];
  };
  await current.onAiPassRefresh(tap);
  assert.equal(current.data.aiPassMessage,'退款待核对，本单次数暂不可用');
  assert.equal(current.data.aiPassOrders[0].canOpen,false);
  assert.equal(current.walletReads,1);

  post = () => {
    sale.orders = [{ ...sale.orders[0], status:'REFUNDED', deliverStatus:'SUCCESS', refundReview:false }];
    return sale.orders[0];
  };
  await current.onAiPassRefresh(tap);
  assert.equal(current.data.aiPassMessage,'退款已确认，未用次数已回收');
  assert.equal(current.walletReads,2);
});

test('cancellation leaves the same order available for refresh and account switch suppresses delayed signatures', async () => {
  const current = page();
  sale.orders = [ORDER];
  await current.loadAiPassStore();
  let cancelled = 0;
  launch = args => { cancelled++; args.complete({ errCode: -2 }); };
  post = url => url.endsWith('/payment') ? PARAMS : ORDER;
  await current.onAiPassPay(tap);
  assert.equal(cancelled, 1);
  assert.equal(current.data.aiPassOrders[0].canOpen, false);
  const differentOrder = { ...ORDER, orderNo: 'synthetic222' };
  sale.orders = [differentOrder];
  await current.loadAiPassStore();
  post = () => { identity.acceptLogin(OTHER, 'session-other'); return { ...PARAMS, orderNo: differentOrder.orderNo }; };
  await current.onAiPassPay({ currentTarget: { dataset: { order: differentOrder.orderNo } } });
  assert.equal(cancelled, 1);
});

test('a cancelled sheet remains fenced across re-login until the platform confirms closure', async () => {
  const initial = page();
  sale.orders = [ORDER];
  await initial.loadAiPassStore();
  launch = args => { args.fail({ errCode: -2 }); args.complete({ errCode: -2 }); };
  sale.orders = [{ ...ORDER, canPay:false, checkoutIssued:true, checkoutRetryable:true }];
  post = url => url.endsWith('/payment') ? PARAMS : sale.orders[0];
  await initial.onAiPassPay(tap);
  const marker=cache.get(prefix+'_opened_'+ORDER.orderNo);
  assert.equal(marker.phase,'CANCELLED_LOCALLY');
  assert.equal(marker.id,requests[0].data.clientAttemptId);
  assert.match(initial.data.aiPassMessage,/取消支付/);
  assert.equal(initial.walletReads,0);
  identity.acceptLogin(OWNER, 'session-restored');
  const restored=page();
  await restored.loadAiPassStore();
  assert.equal(restored.data.aiPassOrders[0].canOpen,false);
  assert.equal(restored.data.aiPassCreationBlocked,true);
  await restored.onAiPassPay(tap);
  await restored.onAiPassCreate();
  assert.equal(requests.length,2);
  sale.orders=[{...ORDER,status:'RECONCILING',checkoutIssued:true}];
  await restored.onAiPassRefresh(tap);
  assert.match(restored.data.aiPassMessage,/核对微信结果/);
  assert.equal(restored.data.aiPassCreationBlocked,true);
  sale.orders=[{...ORDER,status:'CANCELLED',canPay:false}];
  await restored.onAiPassRefresh(tap);
  assert.equal(restored.data.aiPassCreationBlocked,false);
  assert.match(restored.data.aiPassMessage,/重新购买/);
});

test('a lost callback times out to review only, with no second native payment or new order', async () => {
  const current=page();
  sale.orders=[ORDER];
  await current.loadAiPassStore();
  let timer, opened=0;
  const save=global.setTimeout;
  global.setTimeout=(fn,ms)=>{ assert.equal(ms,90000); timer=fn; return -1; };
  try {
    launch=()=>{ opened++; timer(); };
    post=url=>url.endsWith('/payment')?PARAMS:ORDER;
    await current.onAiPassPay(tap);
    assert.equal(current.data.aiPassBusy,false);
    assert.match(current.data.aiPassMessage,/未确认/);
    await current.onAiPassPay(tap);
    assert.equal(opened,1);
    assert.equal(current.walletReads,0);
  } finally {global.setTimeout=save;}
});

test('mismatched order or price is not opened and hidden outstanding orders block creation', async()=>{
  const current=page();
  sale.orders=[ORDER];
  await current.loadAiPassStore();
  let opened=0;launch=()=>{opened++;};
  for (const field of [{goodsPrice:1},{outTradeNo:'other'},{activitySellingPrice:10},{currencyType:'USD'}]){
    post=()=>({...PARAMS,signData:JSON.stringify({...JSON.parse(PARAMS.signData),...field})});
    await current.onAiPassPay(tap);
    assert.match(current.data.aiPassMessage,/参数与当前订单不一致/);
  }
  assert.equal(opened,0);
  sale.orders=[];
  sale.creationBlocked=true;
  await current.loadAiPassStore();
  assert.equal(current.data.aiPassCreationBlocked,true);
  const prior=requests.length;
  await current.onAiPassCreate();
  assert.equal(requests.length,prior);
});

test('list outage blocks stale checkout and successful reload clears only the read error', async () => {
  const current = page();
  sale.orders = [ORDER];
  await current.loadAiPassStore();
  assert.equal(current.data.aiPassOrders[0].canOpen, true);
  current.data.aiPassMessage = '支付结果未确认';
  const savedApi = request.forOwner;
  request.forOwner = () => ({ get: async () => { throw new Error('network'); } });
  try { await current.loadAiPassStore(); } finally { request.forOwner = savedApi; }
  assert.equal(current.data.aiPassCreationBlocked, true);
  assert.match(current.data.aiPassReadError, /请刷新/);
  await current.onAiPassPay({ currentTarget: { dataset: { order: ORDER.orderNo } } });
  assert.equal(requests.length, 0);
  await current.onAiPassReload();
  assert.equal(current.data.aiPassReadError, '');
  assert.equal(current.data.aiPassMessage, '支付结果未确认');
  assert.equal(current.data.aiPassOrders[0].canOpen, true);
});
