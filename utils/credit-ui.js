const config = require('./config');
const storage = require('./storage');
const request = require('./request');
const credits = require('./style-credits');

const creditMode = config.TEMP_EXTERNAL_API_BETA === true;
const paymentClosed = config.PAYMENT_ENABLED !== true;
const LEGACY_REWARD_CODE = 'LEGACY_AI_QUOTA_REWARD_UNAVAILABLE';
const LEGACY_REWARD_MESSAGE = '此奖励含旧 AI 次数，当前积分模式暂不可领取；原有权益保留';
const owner = () => storage.get(storage.KEYS.SESSION_ID, '');

// Wallet values stay in page memory and are never hydrated from legacy quota caches.
function showWallet(page) {
  page._walletVisible = true;
  if (page._walletOwner !== owner()) {
    page._walletOwner = owner();
    page.setData({ creditWallet: null, creditLoading: false, walletError: '' });
  }
  return loadWallet(page);
}
function hideWallet(page) {
  page._walletVisible = false;
  page._walletRead = (page._walletRead || 0) + 1;
  page.setData({ creditLoading: false });
}
async function loadWallet(page) {
  if (!creditMode) return;
  const current = owner(), epoch = page._walletRead = (page._walletRead || 0) + 1;
  if (!current) { page.setData({ creditWallet: null, walletError: '', creditLoading: false }); return; }
  if (page._walletOwner !== current) {
    page._walletOwner = current;
    page.setData({ creditWallet: null });
  }
  page.setData({ creditLoading: true, walletError: '' });
  const active = () => page._walletVisible && current === owner() && epoch === page._walletRead;
  try {
    const wallet = credits.normalizeWallet(await request.get('/credits/wallet'));
    if (active()) page.setData({ creditWallet: wallet });
  } catch (_) {
    if (active()) page.setData({ creditWallet: null, walletError: '积分暂未读取，请刷新' });
  } finally {
    if (active()) page.setData({ creditLoading: false });
  }
}

function rewardState(item) {
  const source = item || {};
  const types = [source.rewardType, source.giftType, ...(source.rewardItems || []).map(row => row.type)];
  const hasLegacyQuota = types.some(type => /^(AI_QUOTA|AI_COUNT|AI_TIMES)$/.test(String(type || '').toUpperCase()));
  const rewardBlocked = creditMode && (source.rewardClaimable === false
    || source.rewardBlockCode === LEGACY_REWARD_CODE || hasLegacyQuota);
  const coupon = source.giftCategory === 'COUPON' || /_COUPON$/.test(source.giftCode || '') || source.usageMode === 'JUMP_VIP';
  const paymentBlocked = creditMode && paymentClosed && (coupon || !source.canClaim && !source.done
    && ![1, 2].includes(Number(source.status || 0)) && /^(FIRST_RECHARGE_GIFT|INVITE_RECHARGE)$/.test(source.handlerType || ''));
  return { rewardBlocked, paymentBlocked,
    rewardBlockMessage: rewardBlocked ? LEGACY_REWARD_MESSAGE : paymentBlocked ? '支付暂未开放，充值与优惠券使用暂不可用' : '' };
}
function rewardError(error, fallback) {
  return error && (Number(error.code) === 40911 || String(error.code) === LEGACY_REWARD_CODE
    || String(error.message || '').includes(LEGACY_REWARD_CODE))
    ? LEGACY_REWARD_MESSAGE : error && error.message || fallback;
}
module.exports = { creditMode, paymentClosed, LEGACY_REWARD_CODE, LEGACY_REWARD_MESSAGE,
  showWallet, hideWallet, loadWallet, rewardState, rewardError };
