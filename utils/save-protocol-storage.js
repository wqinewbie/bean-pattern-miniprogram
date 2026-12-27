const protocol = require('./save-protocol');

// A single account-scoped result slot retains ordinary and trusted requests across
// page/process loss. A different result must resolve this old slot before saving.
async function saveResult(api, ownerKey, payload, runtime, isCurrent, documentIdentity, operation = 'BOX_CREATE_V1', automaticName = false) {
  const key = ownerKey + '_result_save_protocol_v1';
  const snapshot = protocol.command(operation, 'fingerprint_only_0001', payload);
  const stored = runtime.getStorageSync(key);
  let pending = stored ? protocol.restorePending(stored, ownerKey) : null;
  let createdHere = false;
  if (stored && !pending) throw new Error('原保存记录不完整，请先核对我的图纸；不会另建请求。');
  // Reopening the same version can generate a different clock-based default name.
  // Compare that version using the name actually submitted. The stored command stays immutable.
  if (automaticName && operation === 'BOX_TRUSTED_CREATE_V1' && snapshot.source.version
      && pending && pending.operation === operation && documentIdentity === pending.context.documentIdentity) {
    snapshot.name = pending.body.name;
  }
  const signature = protocol.payloadHash(operation, snapshot);
  const persist = value => {
    runtime.setStorageSync(key, value);
    const verify = protocol.restorePending(runtime.getStorageSync(key), ownerKey);
    if (!verify || verify.requestId !== value.requestId || verify.bodyText !== value.bodyText) throw new Error('本机请求备份未成功，暂不发送。');
  };
  const finish = receipt => {
    if (!isCurrent()) throw new Error('OPERATION_CANCELLED');
    const terminal = protocol.validateReceipt(pending, receipt);
    if (!terminal) throw new Error('保存回执未匹配，原请求保留。');
    // Do not remove a newer request another page wrote into this account slot.
    const current = protocol.restorePending(runtime.getStorageSync(key), ownerKey);
    if (!current || current.requestId !== pending.requestId) throw new Error('本机保存记录已变化，请先核对。');
    runtime.removeStorageSync(key);
    if (terminal.outcome === 'REJECTED') {
      const error = new Error(terminal.errorKey === 'SOURCE_URL_NOT_SUPPORTED' ? protocol.SOURCE_URL_MESSAGE
        : terminal.errorKey === 'PALETTE_MISMATCH' ? '色板与图纸不匹配，未保存。请核对品牌和色号后重试。'
        : terminal.errorKey === 'CAPACITY_FULL' ? '图纸箱容量已满，请管理已有图纸后重试；当前图纸保留。'
        : terminal.errorKey === 'SOURCE_VERSION_CONFLICT' ? '保存来源已更新，请重新打开核对；当前画稿和原请求记录保留。'
        : '本次保存被拒绝（' + terminal.errorKey + '），当前图片保留。');
      error.code = terminal.errorKey; throw error;
    }
    if (terminal.currentResourceState !== 'AVAILABLE') throw new Error('原请求当时已保存，但作品已删除、过期或状态未确认；不会自动重建。');
    if (!protocol.receiptStillCurrent(terminal)) throw new Error('原请求当时已保存，但当前图纸版本已变化或无法确认。请到我的图纸核对，图片仍保留。');
    return { ...terminal, name: pending.operation === 'BOX_TRUSTED_CREATE_V1' && typeof terminal.name === 'string'
      ? terminal.name : pending.body.name, protocolSnapshotMatches: pending.payloadSha256 === signature
      && (createdHere || !!documentIdentity && pending.context.documentIdentity === documentIdentity) };
  };
  let previousUnknown = !!(pending && pending.hadUnknown), sent = false;
  try {
    if (pending) {
      try { return finish(await api.get('/save-requests/' + pending.operation + '/' + pending.requestId, undefined, protocol.requestHeaders(pending))); }
      catch (error) {
        if (protocol.validateReceipt(pending, error && error.data)) return finish(error.data);
        if (!(error.statusCode === 404 || error.errorKey === 'NOT_FOUND' || error.data && error.data.errorKey === 'NOT_FOUND')) throw error;
      }
    } else {
      const cap = await api.get('/save-protocol-capability');
      if (!isCurrent()) throw new Error('OPERATION_CANCELLED');
      if (!protocol.supports(cap, operation)) throw new Error('当前服务未开放安全保存，请稍后重试或导出。');
      const requestId = await protocol.randomRequestId(runtime);
      if (!isCurrent()) throw new Error('OPERATION_CANCELLED');
      const body = protocol.command(operation, requestId, payload);
      pending = protocol.makePending(operation, body, ownerKey, { documentIdentity: documentIdentity || null });
      createdHere = true;
      // Another open result may have claimed the slot during capability/random awaits.
      if (runtime.getStorageSync(key)) throw new Error('另一个保存请求待确认，请重试以核对原请求。');
      persist(pending);
    }
    if (!isCurrent()) throw new Error('OPERATION_CANCELLED');
    previousUnknown = pending.hadUnknown;
    pending = { ...pending, hadUnknown: true };
    persist(pending); sent = true;
    const receipt = await api.post(protocol.OPERATIONS[pending.operation].route, JSON.parse(pending.bodyText), protocol.requestHeaders(pending));
    return finish(receipt);
  } catch (error) {
    if (protocol.validateReceipt(pending, error && error.data)) return finish(error.data);
    if (sent && !previousUnknown && protocol.firstDispatchRefused(error)) {
      const current = protocol.restorePending(runtime.getStorageSync(key), ownerKey);
      if (current && current.requestId === pending.requestId) runtime.removeStorageSync(key);
    }
    throw error;
  }
}
module.exports = { saveResult };
