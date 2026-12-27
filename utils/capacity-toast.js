const DEFAULT_MESSAGES = {
  box: '图纸箱容量已满',
  draft: '草稿箱容量已满'
};
const analytics = require('./analytics');

function getCapacityFullMessage(result, type = 'box') {
  const current = result && Number(result.capacityCurrent);
  const limit = result && Number(result.capacityLimit);
  const base = DEFAULT_MESSAGES[type] || DEFAULT_MESSAGES.box;
  if (Number.isFinite(current) && Number.isFinite(limit) && limit > 0) {
    return `本次已保存（${current}/${limit}）。新增${type === 'draft' ? '草稿' : '图纸'}前请管理空间`;
  }
  return `本次已保存。${base}，新增前请管理空间`;
}

function showCapacityFullIfNeeded(result, options = {}) {
  if (!result || !result.capacityFull) return false;
  const type = options.type || 'box';
  analytics.track('capacity_limit_hit', {
    container_type: type === 'draft' ? 'draft' : 'pattern_box',
    used_count: Number(result.capacityCurrent || 0),
    capacity_limit: Number(result.capacityLimit || 0),
    is_vip: !!result.isVip
  }, { immediate: true });
  const delay = options.delay == null ? 700 : options.delay;
  const duration = options.duration || 2200;
  setTimeout(() => {
    wx.showToast({
      title: getCapacityFullMessage(result, type),
      icon: 'none',
      duration
    });
  }, delay);
  return true;
}

function showRequestErrorToast(err, fallback = '保存失败') {
  const title = (err && err.message) || fallback;
  wx.showToast({ title, icon: 'none', duration: 2200 });
}

module.exports = {
  getCapacityFullMessage,
  showCapacityFullIfNeeded,
  showRequestErrorToast
};
