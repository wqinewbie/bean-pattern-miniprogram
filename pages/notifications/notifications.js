const request = require('../../utils/request');
const storage = require('../../utils/storage');
const analytics = require('../../utils/analytics');

Page({
  data: {
    notifications: [],
    loading: false,
    loadError: '',
    hasSession: false,
  },

  onLoad() {
  },

  onShow() {
    this.loadNotifications();
  },

  loadNotifications() {
    const sessionId = storage.get(storage.KEYS.SESSION_ID, '');
    const epoch = this._notificationRead = (this._notificationRead || 0) + 1;
    if (sessionId !== this._notificationOwner) {
      this._notificationOwner = sessionId;
      this.setData({ notifications: [] });
    }
    this.setData({ hasSession: !!sessionId, loadError: '' });
    if (!sessionId) {
      this.setData({ notifications: [], loading: false });
      return;
    }

    this.setData({ loading: true });
    return request.get('/notification/list', { limit: 50 })
      .then((notifications) => {
        if (sessionId !== storage.get(storage.KEYS.SESSION_ID, '') || epoch !== this._notificationRead) return;
        this.setData({
          notifications: Array.isArray(notifications) ? notifications.map(item => {
            const actionType = String(item.actionType || 'NONE').toUpperCase();
            const actionValue = String(item.actionValue || '');
            const hasAction = actionValue && (actionType === 'GIFT' || ((actionType === 'PAGE' || actionType === 'NAVIGATE') && actionValue.indexOf('/pages/') === 0));
            return { ...item, hasAction: !!hasAction };
          }) : [],
          loading: false,
        });
        this.markNotificationsRead();
      })
      .catch((err) => {
        if (sessionId !== storage.get(storage.KEYS.SESSION_ID, '') || epoch !== this._notificationRead) return;
        console.error('加载通知失败:', err);
        this.setData({ loading: false, loadError: '消息暂未读取，请检查网络后重试。' });
      });
  },

  onHide() { this._notificationRead = (this._notificationRead || 0) + 1; },
  onUnload() { this.onHide(); },
  onOpenProfile() { wx.switchTab({ url: '/pages/profile/profile' }); },

  markNotificationsRead() {
    const sessionId = storage.get(storage.KEYS.SESSION_ID, '');
    if (!sessionId) return;

    request.post('/notification/mark-all-read')
      .then(() => {
        if (sessionId !== storage.get(storage.KEYS.SESSION_ID, '')) return;
        const notifications = (this.data.notifications || []).map(item => ({ ...item, read: true }));
        this.setData({ notifications });
      })
      .catch((err) => {
        console.error('标记已读失败:', err);
      });
  },

  onNotificationTap(e) {
    const item = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.item) || {};
    const actionType = String(item.actionType || 'NONE').toUpperCase();
    const actionValue = item.actionValue || '';
    if (!actionValue || actionType === 'NONE') return;
    analytics.track('notification_open', {
      notification_type: item.notificationType || item.type || actionType.toLowerCase(),
      target_page: actionValue
    }, { immediate: true });

    if (actionType === 'PAGE' || actionType === 'NAVIGATE') {
      if (String(actionValue).indexOf('/pages/') === 0) {
        require('../../utils/flow-navigation').open(actionValue);
      }
      return;
    }

    if (actionType === 'GIFT') {
      wx.switchTab({ url: '/pages/profile/profile' });
    }
  },

  onBack() {
    wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/profile/profile' }) });
  },
});
