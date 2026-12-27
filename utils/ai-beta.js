// Public UI contract only. Provider credentials and routing belong to the server.
const PROFILE = 'TEMP_EXTERNAL_API_BETA_V1';
const CONSENT_VERSION = 'TEMP_AI_BETA_PRIVACY_V1';
const RESULT_KIND = 'AI_DESIGN_PREVIEW';
const AI_PREVIEW_PENDING = 'AI_PREVIEW_PENDING';
const AI_PREVIEW_GENERATING = 'AI_PREVIEW_GENERATING';
const AI_PREVIEW_READY = 'AI_PREVIEW_READY';
const AI_PREVIEW_FAILED = 'AI_PREVIEW_FAILED';
const PATTERN_COMPILING = 'PATTERN_COMPILING';
const PATTERN_READY = 'PATTERN_READY';
const PATTERN_FAILED = 'PATTERN_FAILED';
const AI_PREVIEW_STATES = [AI_PREVIEW_PENDING, AI_PREVIEW_GENERATING, AI_PREVIEW_READY, AI_PREVIEW_FAILED];
const PATTERN_STATES = [PATTERN_COMPILING, PATTERN_READY, PATTERN_FAILED];
const MODES = [{ value: 'auto', label: '按原图' }, { value: 'person', label: '人物' }, { value: 'cat', label: '猫' }, { value: 'dog', label: '狗' }];
const MAX_POLL_MS = 10 * 60 * 1000;
const TERMINAL_FAILURES = ['FAILED', 'CANCELLED', 'CANCELED', 'TIMEOUT', 'EXPIRED'];

function validateImage(info, size) {
  if (!info || !['jpeg', 'jpg', 'png'].includes(String(info.type || '').toLowerCase())) throw new Error('请选择 JPG 或 PNG 图片');
  if (!Number.isFinite(size) || size <= 0 || size > 8 * 1024 * 1024) throw new Error('图片大小须在 8 MB 以内');
  const width = Number(info.width), height = Number(info.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 64 || height < 64 || width > 4096 || height > 4096 || width * height > 16000000) throw new Error('图片边长须为 64～4096 像素，且不超过 1600 万像素');
  // Preserve original bytes/EXIF. The server/worker normalizes orientation once.
  if (info.orientation && !['up', 'up-mirrored', 'down', 'down-mirrored', 'left-mirrored', 'right', 'right-mirrored', 'left'].includes(info.orientation)) throw new Error('图片方向信息异常，请重新保存后重试');
  return true;
}

function requestId() {
  return 'beta-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
}

function normalizeAvailability(data) {
  const region = String((data || {}).providerRegion || '').toUpperCase();
  const betaLabelEnabled = !data || data.betaLabelEnabled !== false;
  const paymentEnabled = !!(data && data.paymentEnabled);
  return Object.assign({}, data || {}, {
    available: !!(data && data.available && region === 'CN' && betaLabelEnabled && !paymentEnabled),
    providerRegion: region,
    remainingToday: Math.max(0, Number((data || {}).remainingToday) || 0),
    consentVersion: (data || {}).consentVersion || CONSENT_VERSION,
    providerDisplayName: (data || {}).providerDisplayName || (data || {}).providerName || (data || {}).provider || '外部图像服务',
    overseas: region === 'OVERSEAS',
    publicAiEnabled: !!(data && data.publicAiEnabled),
    allowlistEnabled: !data || data.allowlistEnabled !== false,
    betaLabelEnabled,
    paymentEnabled: false,
    feedbackEnabled: !data || data.feedbackEnabled !== false,
    domesticProviderEnabled: !!(data && data.domesticProviderEnabled),
    overseasProviderEnabled: false,
    patternExperienceEnabled: !!(data && data.patternExperienceEnabled),
    patternCompilationEnabled: !!(data && (data.patternCompilationEnabled || data.patternExperienceEnabled)),
    pendingSettlementCount: Number.isSafeInteger(data?.pendingSettlementCount) && data.pendingSettlementCount > 0 ? data.pendingSettlementCount : 0,
    settlementLimitReached: data?.settlementLimitReached === true,
    maxConcurrentTasksPerUser: Math.max(0, Number(data && data.maxConcurrentTasksPerUser) || 0),
    patternLongAxis: [32, 40, 48].includes(Number(data && data.patternLongAxis)) ? Number(data.patternLongAxis) : 0
  });
}

function friendlyError(error) {
  const message = String(error && error.message || error || '');
  const code = String(error && typeof error.code === 'string' ? error.code : message);
  if (code === 'AI_CREDIT_UNSETTLED_TASKS') return '账号仍有积分任务待结算，预占积分仍保留。请稍后查看原任务，确认结算后再申请注销。';
  if (/STYLE_CREDIT_QUOTE_REQUIRED/.test(code)) return '当前积分模式需要先选择可用风格并确认报价，请重试读取风格';
  if (/QUOTE_EXPIRED|PRICE_CHANGED|POLICY_CHANGED/.test(code)) return '报价已过期或价格已更新，请重新获取报价后确认生成';
  if (/INSUFFICIENT_CREDITS/.test(code)) return '可用积分不足，请刷新余额；支付暂未开放';
  if (/IDEMPOTENCY_CONFLICT|QUOTE_MISMATCH/.test(code)) return '本次请求信息不一致，请查看生成历史后重新获取报价';
  if (/^(SESSION_CHANGED|ACCOUNT_IDENTITY_MISMATCH)$/.test(code)) return '登录状态已变化，请从当前账号的“我的图纸”重新进入';
  if (code === 'ACCOUNT_IDENTITY_REQUIRED') return '账号身份尚未确认，请重新登录后再试';
  if (/UNAUTHORIZED|401/.test(message)) return '登录已过期，请重新登录';
  if (/timeout|超时/i.test(message)) return '请求超时，请先到“我的图纸”查看进度，再重试本次生成';
  if (/network|request:fail|网络/i.test(message)) return '网络连接异常，请稍后重试或查看生成历史';
  if (/key|token|secret|Bearer|https?:|stack|exception|traceback|[a-z]:[\\/]|\/home\/|\/srv\//i.test(message)) return '服务暂时不可用，请稍后重试';
  if (/provider|seedream|retrodiffusion|retro diffusion|模型|火山|方舟|gpt-image|\b[A-Z][A-Z0-9]+_[A-Z0-9_]+\b/i.test(message)) return '当前风格暂时不可用，请稍后重试或换一种风格';
  return message.slice(0, 100) || '服务暂时不可用，请稍后重试';
}

function statusOf(task) { return String(task && task.status || '').trim().toUpperCase(); }

function aiPreviewStatusOf(task) {
  const explicit = String(task && task.aiPreviewStatus || '').trim().toUpperCase();
  const legacy = statusOf(task);
  // A terminal generation cannot remain queued/generating because a cached
  // explicit preview state lagged behind it. Preserve explicit READY: an
  // overall failure can describe pattern conversion after a usable reference.
  if ([AI_PREVIEW_PENDING, AI_PREVIEW_GENERATING].includes(explicit)) {
    if (legacy === 'SUCCESS') return AI_PREVIEW_READY;
    if (TERMINAL_FAILURES.includes(legacy)) return AI_PREVIEW_FAILED;
  }
  if (explicit) return AI_PREVIEW_STATES.includes(explicit) ? explicit : '';
  if (legacy === 'PENDING') return AI_PREVIEW_PENDING;
  if (legacy === 'PROCESSING') return AI_PREVIEW_GENERATING;
  if (legacy === 'SUCCESS') return AI_PREVIEW_READY;
  if (TERMINAL_FAILURES.includes(legacy)) return AI_PREVIEW_FAILED;
  return '';
}

function patternStatusOf(task) {
  if (task && task.patternCompilationDeferred === true) return '';
  const explicit = String(task && task.patternStatus || '').trim().toUpperCase();
  const aiState = aiPreviewStatusOf(task);
  if (explicit) {
    if (!PATTERN_STATES.includes(explicit)) return '';
    if (explicit === PATTERN_READY && (aiState !== AI_PREVIEW_READY || task.experiencePatternReady !== true)) return PATTERN_FAILED;
    return explicit;
  }
  const requested = task && (task.patternKind === 'EXPERIENCE_PATTERN'
    || ['REQUESTED', 'AVAILABLE', 'UNAVAILABLE'].includes(String(task.patternExperienceStatus || '').toUpperCase()));
  if (!requested) return '';
  if (aiState === AI_PREVIEW_PENDING || aiState === AI_PREVIEW_GENERATING) return PATTERN_COMPILING;
  if (aiState === AI_PREVIEW_READY && task.experiencePatternReady === true
      && String(task.patternExperienceStatus || '').toUpperCase() === 'AVAILABLE') return PATTERN_READY;
  return PATTERN_FAILED;
}

function experienceGridReady(task) {
  if (aiPreviewStatusOf(task) !== AI_PREVIEW_READY || task.resultKind !== RESULT_KIND
      || patternStatusOf(task) !== PATTERN_READY || task.patternReady !== false
      || task.experiencePatternReady !== true || task.patternKind !== 'EXPERIENCE_PATTERN') return false;
  const pattern = task.experiencePattern;
  if (!pattern || pattern.patternKind !== 'EXPERIENCE_PATTERN') return false;
  const size = require('./pattern-edit-guard').dimensions(pattern.mappedPixelData);
  if (!size || size.width !== Number(pattern.width) || size.height !== Number(pattern.height)) return false;
  // A legacy preview can display its grid alongside the reference. A standalone
  // grid must be a versioned snapshot supplied by the authenticated task read.
  return !!task.aiImageUrl || /^[a-f0-9]{64}$/i.test(pattern.gridSha256 || '');
}

function aiPreviewReady(task) {
  return aiPreviewStatusOf(task) === AI_PREVIEW_READY
    && task && task.resultKind === RESULT_KIND && !!task.aiImageUrl;
}

// A display URL and the private pixels retained for conversion have independent lifetimes.
function retainedConversionStatus(task) {
  if (!task || task.resultKind !== RESULT_KIND || aiPreviewStatusOf(task) !== AI_PREVIEW_READY
      || task.patternKind !== 'EXPERIENCE_PATTERN' || task.patternReady !== false
      || task.experiencePatternReady !== false) return '';
  if (task.patternStatus === PATTERN_COMPILING) return PATTERN_COMPILING;
  return task.patternStatus === PATTERN_FAILED && task.patternRetryAllowed === true ? PATTERN_FAILED : '';
}

module.exports = {
  PROFILE, CONSENT_VERSION, RESULT_KIND, MODES, MAX_POLL_MS, TERMINAL_FAILURES,
  AI_PREVIEW_PENDING, AI_PREVIEW_GENERATING, AI_PREVIEW_READY, AI_PREVIEW_FAILED,
  PATTERN_COMPILING, PATTERN_READY, PATTERN_FAILED,
  validateImage, requestId, normalizeAvailability, friendlyError, statusOf, retainedConversionStatus,
  aiPreviewStatusOf, patternStatusOf, aiPreviewReady, experienceGridReady
};
