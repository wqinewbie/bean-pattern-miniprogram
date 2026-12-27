Page({
  data: {
  },

  onOpenWechatPrivacyGuide() {
    const fail = () => wx.showToast({ title: '暂时无法打开微信隐私指引', icon: 'none' });
    if (typeof wx.openPrivacyContract !== 'function') {
      fail();
      return;
    }
    try {
      wx.openPrivacyContract({ fail });
    } catch (_) {
      fail();
    }
  },

  onBack() {
    wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/profile/profile' }) });
  },
});
