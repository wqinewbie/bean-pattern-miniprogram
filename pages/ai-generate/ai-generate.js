// Historical links enter the same tab workbench without keeping a duplicate page.
const entry = require('../../utils/workbench-entry');
const { getSafeAreaLayout } = require('../../utils/safe-area');
Page({
  data: { openingFailed: false, contentTop: 88 },
  onLoad(options = {}) {
    this.setData({ contentTop: getSafeAreaLayout().headerSafeTop });
    entry.queue({ ...options, mode: 'ai' });
    this.openWorkbench();
  },
  openWorkbench() {
    wx.switchTab({ url: '/pages/convert/convert', fail: () => this.setData({ openingFailed: true }) });
  }
});
