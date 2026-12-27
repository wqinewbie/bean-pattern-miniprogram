// Keep old subpage URLs reachable while the main navigation has three tabs.
const TABS = ['/pages/convert/convert', '/pages/my-patterns/my-patterns', '/pages/profile/profile'];
function open(url, options = {}) {
  const path = String(url || '').split('?')[0];
  if (!path.startsWith('/pages/')) return false;
  const { replace, ...callbacks } = options;
  if (TABS.includes(path)) wx.switchTab({ ...callbacks, url: path });
  else if (replace) wx.redirectTo({ ...callbacks, url });
  else wx.navigateTo({ ...callbacks, url });
  return true;
}
function backToWorkbench() {
  const pages = getCurrentPages();
  if (pages.length > 1) wx.navigateBack({ delta: 1,
    fail: () => wx.switchTab({ url: TABS[0] }) });
  else wx.switchTab({ url: TABS[0] });
}
module.exports = { open, TABS, backToWorkbench };
