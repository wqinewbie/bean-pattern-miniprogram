// Prices and wallet balances are always read from authenticated server APIs.
const STYLE_NAMES = { cartoon: '清新卡通', retro_pixel: '复古像素', fine_pixel: '精细像素' };
const PAID_PASS = 'AI_PASS';
const BONUS = 'BONUS_CREDITS';

function integer(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) return null;
  const result = Number(value);
  return Number.isSafeInteger(result) && result >= 0 ? result : null;
}

function normalizeCatalog(data) {
  if (!data || typeof data.enabled !== 'boolean' || !Array.isArray(data.styles)) throw new Error('风格目录暂不可用，请刷新');
  const seen = new Set();
  const styles = data.styles.filter(item => item && item.styleKey === 'cartoon' && String(item.providerRegion || '').toUpperCase() === 'CN').map(item => {
    if (seen.has(item.styleKey)) throw new Error('风格目录异常，请刷新');
    seen.add(item.styleKey);
    const credits = integer(item.credits);
    const providerRegion = String(item.providerRegion || '').toUpperCase();
    return Object.assign({}, item, {
      styleName: item.styleName || STYLE_NAMES[item.styleKey], credits,
      providerRegion, overseas: providerRegion === 'OVERSEAS',
      enabled: item.enabled === true && credits !== null && ['CN', 'OVERSEAS'].includes(providerRegion),
      providerDisplayName: item.providerDisplayName || '外部图像服务'
    });
  });
  return Object.assign({}, data, { styles });
}

function normalizeWallet(data) {
  if (!data) throw new Error('余额暂未读取，请刷新');
  const availableCredits = integer(data.availableCredits), frozenCredits = integer(data.frozenCredits);
  if (availableCredits === null || frozenCredits === null) throw new Error('余额暂未读取，请刷新');
  return Object.assign({}, data, { availableCredits, frozenCredits, unitName: data.billingMode === PAID_PASS ? '次' : data.unitName || '积分' });
}

function normalizeQuote(data, styleKey, expectedMode = BONUS) {
  const credits = integer(data && data.credits);
  const expiresAtMs = data && Date.parse(data.expiresAt);
  const providerRegion = String(data && data.providerRegion || '').toUpperCase();
  if (!data || !data.quoteId || data.styleKey !== styleKey || credits === null || !Number.isFinite(expiresAtMs)
      || providerRegion !== 'CN' || ![BONUS, PAID_PASS].includes(expectedMode)
      || data.billingMode !== expectedMode || (expectedMode === PAID_PASS && credits !== 1)) {
    throw new Error('生成次数或积分与当前确认不符，请重新获取报价');
  }
  return Object.assign({}, data, {
    credits, expiresAtMs, providerRegion, unitName: expectedMode === PAID_PASS ? '次' : '积分',
    styleName: data.styleName || STYLE_NAMES[styleKey],
    expiresLabel: new Date(expiresAtMs).toLocaleTimeString('zh-CN', { hour12: false })
  });
}

function quoteExpired(quote) { return !quote || !Number.isFinite(quote.expiresAtMs) || Date.now() >= quote.expiresAtMs; }

// Only server booleans authorize this state. Terminal task views win over
// obsolete review metadata, including old cached paid-pass projections.
function isSettlementReviewRequired(task) {
  if (!task || ![BONUS, PAID_PASS].includes(task.billingMode)) return false;
  const status = String(task.status || '').trim().toUpperCase();
  const preview = String(task.aiPreviewStatus || '').trim().toUpperCase();
  if (['SUCCESS', 'READY', 'FAILED', 'CANCELLED', 'CANCELED', 'TIMEOUT', 'EXPIRED'].includes(status)
      || ['AI_PREVIEW_READY', 'AI_PREVIEW_FAILED'].includes(preview)) return false;
  return task.settlementReviewRequired === true
    || (task.billingMode === PAID_PASS && task.paidPassReviewRequired === true);
}

function settlementReviewMessage(task) {
  if (!isSettlementReviewRequired(task)) return '';
  return '本次生成结果待核对，' + (task.billingMode === PAID_PASS ? '次数' : '积分')
    + '仍保留在预占状态。请稍后刷新原任务，不要重复生成。';
}

function taskCreditSummary(task) {
  const styleName = task && (task.styleName || STYLE_NAMES[task.styleKey]) || '';
  const quoted = integer(task && task.quotedCredits), charged = integer(task && task.chargedCredits);
  const creditStatus = String(task && task.creditStatus || '').toUpperCase();
  let creditLabel = '';
  const purchased = task && task.billingMode === PAID_PASS;
  const unit = purchased ? '次' : '积分';
  if (task && task.billingMode === 'FREE_QUOTA') creditLabel = '免费体验次数';
  else if (isSettlementReviewRequired(task)) creditLabel = '生成结算待核对，' + (purchased ? '次数' : '积分') + '仍在预占';
  else if (quoted !== null) {
    if (creditStatus === 'HELD') creditLabel = '已预占 ' + quoted + ' ' + unit + '，尚未结算';
    else if (creditStatus === 'CAPTURED' && charged !== null) creditLabel = '实际消耗 ' + charged + ' ' + unit;
    else if (creditStatus === 'RELEASED' && charged === 0) {
      creditLabel = purchased ? '本次消耗 0 次，已解除预占' : '已返还 ' + quoted + ' ' + unit + '，本次消耗 0';
    }
    else creditLabel = '待确认用量 ' + quoted + ' ' + unit;
  }
  return { styleName, creditLabel, creditStatus };
}

function normalizePackages(data) {
  if (!data || !Array.isArray(data.packages)) throw new Error('积分套餐暂未读取，请刷新');
  const packages = data.packages.filter(item => item && item.packageCode && integer(item.credits) !== null
    && integer(item.amountCents) !== null && item.currency === 'CNY').map(item => Object.assign({}, item, {
      credits: integer(item.credits), amountCents: integer(item.amountCents), priceLabel: (integer(item.amountCents) / 100).toFixed(2)
    }));
  return { packages, paymentEnabled: false, unitName: data.unitName || '金币', creditsPerYuan: integer(data.creditsPerYuan) };
}

function codeOf(error) { return String(error && (typeof error.code === 'string' ? error.code : error.message) || ''); }

module.exports = { STYLE_NAMES, PAID_PASS, integer, normalizeCatalog, normalizeWallet, normalizeQuote, quoteExpired,
  isSettlementReviewRequired, settlementReviewMessage, taskCreditSummary, normalizePackages, codeOf };
