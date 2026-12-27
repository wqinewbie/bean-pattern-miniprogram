const request = require('../../utils/request');
const storage = require('../../utils/storage');
const { cacheProfile } = require('../../utils/profile-guard');

Component({
  data: {
    visible: false,
    isFirstLogin: true,
    submitting: false,
    errorMessage: ''
  },

  lifetimes: {
    attached() { this._loginDetached = false; },
    detached() {
      this._loginDetached = true;
      this._loginEpoch = (this._loginEpoch || 0) + 1;
      this._loginCallback = null;
      this._updateLoginTabHidden(false);
    }
  },

  pageLifetimes: {
    show() { if (this.data.visible) this._updateLoginTabHidden(true); }
  },

  methods: {
    _updateLoginTabHidden(hidden) {
      if (hidden) {
        const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
        const page = pages.length ? pages[pages.length - 1] : null;
        const tab = page && typeof page.getTabBar === 'function' ? page.getTabBar() : null;
        if (this._loginTabBar && this._loginTabBar !== tab) this._loginTabBar.setLoginHidden(false, this);
        this._loginTabBar = tab && typeof tab.setLoginHidden === 'function' ? tab : null;
        if (this._loginTabBar) this._loginTabBar.setLoginHidden(true, this);
      } else if (this._loginTabBar) {
        this._loginTabBar.setLoginHidden(false, this);
        this._loginTabBar = null;
      }
    },

    _closeLoginSurfaces(epoch) {
      if (this._loginDetached || epoch !== this._loginEpoch || this.data.visible) return;
      this._updateLoginTabHidden(false);
      this.triggerEvent('visibilitychange', { visible: false });
    },

    show(options = {}) {
      this._loginEpoch = (this._loginEpoch || 0) + 1;
      const everRegistered = storage.get(storage.KEYS.EVER_REGISTERED, '');
      this._loginCallback = options.callback || null;
      this._updateLoginTabHidden(true);
      this.triggerEvent('visibilitychange', { visible: true });
      this.setData({
        visible: true,
        isFirstLogin: !everRegistered,
        submitting: false,
        errorMessage: ''
      });
    },

    hide() {
      this._loginEpoch = (this._loginEpoch || 0) + 1;
      const epoch = this._loginEpoch;
      this._loginCallback = null;
      this.setData({ visible: false, submitting: false }, () => this._closeLoginSurfaces(epoch));
    },

    onClose() {
      const app = getApp();
      if (app && typeof app.suppressSilentLogin === 'function') {
        app.suppressSilentLogin();
      }
      this.hide();
      this.triggerEvent('close');
    },

    onWxLogin() {
      if (this.data.submitting || !this.data.visible || this._loginDetached) return;
      const epoch = this._loginEpoch = (this._loginEpoch || 0) + 1;
      let expectedOwner = storage.get(storage.KEYS.SESSION_ID, '');
      const identity = require('../../utils/account-identity');
      let expectedIdentityEpoch = identity.epoch();
      const isCurrent = () => !this._loginDetached && epoch === this._loginEpoch
        && expectedOwner === storage.get(storage.KEYS.SESSION_ID, '') && expectedIdentityEpoch === identity.epoch();
      this.setData({ submitting: true, errorMessage: '' });

      const app = getApp();

      return new Promise((resolve, reject) => {
        wx.login({
          success: (res) => {
            if (!res.code) {
              reject(new Error('NO_CODE'));
              return;
            }
            resolve(res.code);
          },
          fail: (err) => reject(err || new Error('WX_LOGIN_FAILED'))
        });
      })
        .then((code) => {
          if (!isCurrent()) return;
          return request.post('/auth/login', { code });
        })
        .then((ret) => {
          if (!isCurrent()) return;
          const sessionId = ret && ret.sessionId;
          if (!sessionId) throw new Error('NO_SESSION');

          require('../../utils/account-identity').acceptLogin(ret, sessionId);
          expectedOwner = sessionId;
          expectedIdentityEpoch = identity.epoch();
          if (!isCurrent()) return;
          storage.set(storage.KEYS.EVER_REGISTERED, true);
          if (app && typeof app.resumeSilentLogin === 'function') {
            app.resumeSilentLogin();
          }

          const profile = ret.profile || {};
          if (profile.nickName) storage.set(storage.KEYS.NICK_NAME, profile.nickName);
          if (profile.avatarUrl) storage.set(storage.KEYS.AVATAR_URL, profile.avatarUrl);
          cacheProfile(profile);

          const vipExpire = profile.vipExpireAt || profile.vipExpire || '';
          if (vipExpire) storage.set(storage.KEYS.VIP_EXPIRE, vipExpire);

          const aiQuota = Number(profile.aiQuota !== undefined ? profile.aiQuota : profile.magicCount);
          const magicCount = Number.isNaN(aiQuota) ? 0 : aiQuota;
          storage.set(storage.KEYS.MAGIC_COUNT, magicCount);

          this.setData({ visible: false, submitting: false }, () => this._closeLoginSurfaces(epoch));
          wx.showToast({ title: '登录成功', icon: 'success' });

          if (app && typeof app.fetchWatermarkConfig === 'function') {
            app.fetchWatermarkConfig();
          }

          const callback = this._loginCallback;
          this._loginCallback = null;
          this.triggerEvent('loginsuccess', { profile });

          if (typeof callback === 'function') {
            setTimeout(() => { if (isCurrent()) callback(); }, 100);
          }
        })
        .catch(() => {
          if (!isCurrent()) return;
          this.setData({ errorMessage: '登录未完成，图片和编辑内容仍保留。请检查网络后重试。' });
          wx.showToast({ title: '登录失败，请重试', icon: 'none' });
        })
        .finally(() => {
          if (isCurrent()) this.setData({ submitting: false });
        });
    },
    onPrivacy() {
      if (this.data.submitting) return;
      wx.navigateTo({ url: '/pages/privacy-policy/privacy-policy' });
    }
  }
});
