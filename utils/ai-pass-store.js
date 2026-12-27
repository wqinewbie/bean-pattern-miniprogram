const { TOOLS_ONLY_RELEASE } = require('./config');
const request = require('./request');
const identity = require('./account-identity');
const storage = require('./storage');
const { randomRequestId } = require('./save-protocol');

const BASE = '/credits/ai-pass';
const REQUEST_KEY = /^[a-z0-9]{32}$/;
const ORDER_NO = /^[A-Za-z0-9_-]{6,64}$/;

function localKey(owner) {
  return 'ai_pass_store_v1_' + owner.id + '_' + owner.accountIdentity;
}
function price(cents) { return (cents / 100).toFixed(2); }
function attemptKey(key, orderNo) { return key + '_opened_' + orderNo; }

function launched(marker) {
  // Old releases stored true after opening the sheet. Its outcome is unknown.
  return marker === true || !!(marker && marker.phase);
}
function orderView(order, key) {
  const attempt = storage.get(attemptKey(key, order.orderNo), false);
  const canResume = !launched(attempt) && order.checkoutRetryable === true && REQUEST_KEY.test(attempt?.id || '');
  const canOpen = order.status === 'PENDING' && order.deliverStatus !== 'MANUAL_REVIEW' && order.refundReview !== true
    && !launched(attempt) && (order.canPay === true && !order.checkoutIssued || canResume);
  let label = canResume ? '可以继续原订单支付' :
    (launched(attempt) || order.checkoutIssued ? '等待微信确认' : (order.canPay ? '待支付' : '支付暂不可用，请刷新结果'));
  if (attempt?.phase === 'CANCELLED_LOCALLY') label = '已取消支付，正在核对微信订单。请刷新结果，勿重复付款。';
  if (attempt?.phase === 'UNKNOWN') label = '支付结果未确认，请刷新订单，勿重复付款。';
  if (order.status === 'PAID') label = order.deliverStatus === 'SUCCESS' ? '次数已到账' : '已付款，次数到账中';
  if (order.status === 'CANCELLED') label = '微信已关闭订单，可以重新购买';
  if (order.status === 'TIMEOUT') label = '本单已超时。如已扣款，请刷新结果';
  if (order.status === 'REFUNDED') label = '退款已确认，未用次数已回收';
  if (order.status === 'REFUNDED' && order.deliverStatus === 'MANUAL_REVIEW') label = '退款已确认，次数处理待核对';
  else if (order.refundReview === true) label = '退款待核对，本单次数暂不可用';
  else if (order.deliverStatus === 'MANUAL_REVIEW') label = '订单待人工核对，请保留订单号并联系客服。';
  else if (order.status === 'RECONCILING') label = '订单已过支付时限，仍在核对微信结果。请刷新或凭订单号联系客服，勿重复付款。';
  return { ...order, label, price: price(order.amountCents), canOpen };
}
function validPayment(params, order) {
  if (!params || params.orderNo !== order.orderNo || params.status !== 'PENDING' || params.provider !== 'midas'
      || params.mock !== false || params.mode !== 'short_series_goods'
      || typeof params.signData !== 'string' || !/^[a-f0-9]{64}$/.test(params.paySig)
      || !/^[a-f0-9]{64}$/.test(params.signature)) return false;
  try {
    const s = JSON.parse(params.signData);
    // The pass order has a fixed price and no coupon. Never launch a mismatched signed bundle.
    return s.outTradeNo === order.orderNo && s.attach === order.orderNo && s.currencyType === 'CNY'
      && s.buyQuantity === 1 && [0, 1].includes(s.env) && typeof s.productId === 'string' && !!s.productId
      && Number.isSafeInteger(order.amountCents) && order.amountCents > 0 && s.goodsPrice === order.amountCents
      && (s.activitySellingPrice === undefined || s.activitySellingPrice === order.amountCents);
  } catch (_) { return false; }
}

function nativePayment(params) {
  return new Promise(resolve => {
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (result?.errCode === -2) resolve('CANCELLED_LOCALLY');
      else if (result?.errMsg === 'requestVirtualPayment:ok') resolve('AWAITING_RECEIPT');
      else resolve('UNKNOWN');
    };
    // A timeout only releases the UI. The durable launch marker continues to
    // fence this order until the server learns its final platform state.
    const timer = setTimeout(() => finish(null), 90000);
    try {
      wx.requestVirtualPayment({
        signData: params.signData,
        paySig: params.paySig,
        signature: params.signature,
        mode: params.mode,
        success: finish,
        fail: finish,
        complete: finish
      });
    } catch (_) { finish(null); }
  });
}

module.exports = {
  async loadAiPassStore(more = false) {
    if (TOOLS_ONLY_RELEASE || !this._creditVisible || !this.creditOwner()) return;
    const snapshot = identity.capture();
    const run = (this._aiPassLoad || 0) + 1;
    this._aiPassLoad = run;
    this.setData({ aiPassLoading: true });
    try {
      if (!identity.current()) await request.get('/user/profile');
      if (run !== this._aiPassLoad || !this._creditVisible || !identity.matches(snapshot)) return;
      const key = localKey(identity.current());
      const existing = more ? this.data.aiPassOrders : [];
      const api = request.forOwner(snapshot.session);
      const saved = storage.get(key, null);
      const store = await api.get(BASE, { offset: existing.length, pendingRequest: saved && saved.clientRequestId });
      if (run !== this._aiPassLoad || !this._creditVisible || !identity.matches(snapshot)) return;
      if (store.acknowledgedRequest && storage.get(key, {}).clientRequestId === saved?.clientRequestId) storage.remove(key);
      const combined = [...new Map([...existing, ...store.orders.map(order => orderView(order, key))].map(order => [order.orderNo, order])).values()];
      this.setData({ aiPassPack: store.pack ? { ...store.pack, price: price(store.pack.amountCents) } : null,
        aiPassOrders: combined, aiPassHasMore: store.hasMore, aiPassLoading: false, aiPassReadError: '',
        aiPassCreationBlocked: store.creationBlocked === true || combined.some(order =>
          ['PENDING', 'RECONCILING'].includes(order.status) || order.status === 'PAID' && order.deliverStatus !== 'SUCCESS') });
    } catch (_) {
      if (run === this._aiPassLoad && this._creditVisible && identity.matches(snapshot)) {
        this.setData({ aiPassLoading: false, aiPassCreationBlocked: true, aiPassReadError: '暂时无法读取 AI 次数订单，请刷新。' });
      }
    }
  },

  onAiPassMore() { if (!this.data.aiPassLoading) return this.loadAiPassStore(true); },
  onAiPassReload() { return this.loadAiPassStore(); },

  async runAiPass(action) {
    if (TOOLS_ONLY_RELEASE || this._aiPassAction || !this._creditVisible || !identity.current()) return;
    const snapshot = identity.capture();
    const key = localKey(identity.current());
    this._aiPassAction = true;
    this.setData({ aiPassBusy: true, aiPassMessage: '' });
    const api = request.forOwner(snapshot.session, () => identity.matches(snapshot));
    const isActive = () => this._creditVisible && identity.matches(snapshot);
    try {
      await action(api, key, isActive);
    } catch (error) {
      if (!isActive()) return;
      const messages = {
        AI_PASS_OFFER_CHANGED: '套餐已更新，请核对最新金额和次数。',
        AI_PASS_OPEN_ORDER_EXISTS: '已有订单待支付或核对，请在下面查看。',
        AI_PASS_ORDER_NOT_PAYABLE: '当前订单无法继续支付，请刷新结果。',
        PAYMENT_RELOGIN_REQUIRED: '微信登录信息已过期，请重新登录后在订单里继续。',
        CHECKOUT_STORAGE_UNAVAILABLE: '微信存储暂不可用，订单请求未发送。',
        PAYMENT_PARAMETERS_INVALID: '支付参数与当前订单不一致，未调起支付。请刷新原订单。',
        PAYMENT_UNAVAILABLE: '当前微信版本无法调起虚拟支付，请升级后再试。'
      };
      this.setData({ aiPassMessage: messages[error.message] || '操作结果暂未确认，请刷新订单。' });
    } finally {
      try {
        if (isActive()) await this.loadAiPassStore();
      } finally {
        this._aiPassAction = false;
        if (this._creditVisible) this.setData({ aiPassBusy: false });
      }
    }
  },

  onAiPassCreate() {
    return this.runAiPass(async (api, key, isActive) => {
      const pack = this.data.aiPassPack;
      if (!pack || this.data.aiPassCreationBlocked || this.data.aiPassLoading) return;
      let saved = storage.get(key, null);
      if (!saved || !REQUEST_KEY.test(saved.clientRequestId)
          || saved.productCode !== pack.code || saved.amountCents !== pack.amountCents || saved.passes !== pack.passes) {
        saved = { clientRequestId: await randomRequestId(wx), productCode: pack.code,
          amountCents: pack.amountCents, passes: pack.passes };
        if (!isActive()) return;
        storage.set(key, saved);
        if (storage.get(key, {}).clientRequestId !== saved.clientRequestId) throw new Error('CHECKOUT_STORAGE_UNAVAILABLE');
      }
      try {
        await api.post(BASE + '/orders', saved);
        storage.remove(key);
      } catch (error) {
        if (['AI_PASS_OPEN_ORDER_EXISTS', 'AI_PASS_OFFER_CHANGED'].includes(error.message)) storage.remove(key);
        throw error;
      }
      if (isActive()) this.setData({ aiPassMessage: '订单已准备，请核对后继续支付。' });
    });
  },

  onAiPassPay(event) {
    if (this.data.aiPassReadError || this.data.aiPassLoading) return;
    const no = event.currentTarget.dataset.order;
    return this.runAiPass(async (api, key, isActive) => {
      const order = this.data.aiPassOrders.find(item => item.orderNo === no && item.canOpen);
      if (!ORDER_NO.test(no) || !order) return;
      if (typeof wx.requestVirtualPayment !== 'function') throw new Error('PAYMENT_UNAVAILABLE');
      const identityAtLaunch = identity.capture();
      const marker = attemptKey(key, no);
      const previous = storage.get(marker, false);
      if (launched(previous)) return;
      const attemptId = REQUEST_KEY.test(previous?.id || '') ? previous.id : await randomRequestId(wx);
      if (!isActive() || launched(storage.get(marker, false))) return;
      // Save the order's attempt before requesting parameters, so a lost HTTP
      // response can be recovered without creating or paying another order.
      storage.set(marker, { id: attemptId });
      if (storage.get(marker, null)?.id !== attemptId) throw new Error('CHECKOUT_STORAGE_UNAVAILABLE');
      const params = await api.post(BASE + '/orders/' + no + '/payment', { clientAttemptId: attemptId });
      const prepared = storage.get(marker, null);
      if (!isActive() || prepared?.id !== attemptId || launched(prepared)) return;
      if (!validPayment(params, order)) throw new Error('PAYMENT_PARAMETERS_INVALID');
      storage.set(marker, { id: attemptId, phase: 'OPENED' });
      const opened = storage.get(marker, null);
      if (opened?.id !== attemptId || opened.phase !== 'OPENED') throw new Error('CHECKOUT_STORAGE_UNAVAILABLE');
      const phase = await nativePayment(params);
      if (!identity.matches(identityAtLaunch)) return;
      if (storage.get(marker, null)?.id === attemptId) storage.set(marker, { id: attemptId, phase });
      if (!isActive()) return;
      const current = orderView(await api.post(BASE + '/orders/' + no + '/refresh', {}), key);
      if (isActive()) {
        this.setData({ aiPassMessage: current.label });
        if (current.status === 'PAID' && current.deliverStatus === 'SUCCESS') await this.loadCreditCenter();
      }
    });
  },

  onAiPassRefresh(event) {
    const no = event.currentTarget.dataset.order;
    if (!ORDER_NO.test(no)) return;
    return this.runAiPass(async (api, key, isActive) => {
      const current = orderView(await api.post(BASE + '/orders/' + no + '/refresh', {}), key);
      if (isActive()) {
        this.setData({ aiPassMessage: current.label });
        if (current.refundReview === true || current.status === 'REFUNDED'
            || (current.status === 'PAID' && current.deliverStatus === 'SUCCESS')) await this.loadCreditCenter();
      }
    });
  }
};
