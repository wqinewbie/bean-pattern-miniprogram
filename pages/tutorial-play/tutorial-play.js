function safeDecode(value) { try { return decodeURIComponent(String(value || '')); } catch (_) { return String(value || ''); } }
Page({
  data: { videoUrl: '', title: '拼豆教程', description: '', showError: false },
  onLoad(options = {}) {
    const videoUrl = safeDecode(options.url);
    this.setData({ videoUrl: /^https:\/\//i.test(videoUrl) ? videoUrl : '', title: safeDecode(options.title) || '拼豆教程', description: safeDecode(options.desc) });
  },
  onVideoError() { this.setData({ showError: true }); },
  onVideoLoaded() { this.setData({ showError: false }); },
  onRetry() { this.setData({ showError: false }); },
  onHelp() { wx.redirectTo({ url: '/pages/help-center/help-center' }); },
  onBack() { wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/profile/profile' }) }); }
});
