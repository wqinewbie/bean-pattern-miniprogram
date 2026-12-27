const request = require('../../utils/request');
const storage = require('../../utils/storage');
const { requireLogin, cacheProfile } = require('../../utils/profile-guard');

function isRemoteAvatarUrl(url) {
  return /^https?:\/\//i.test(url || '') && !/^https?:\/\/(?:tmp|usr|localhost|127\.0\.0\.1)(?:[/:]|$)/i.test(url);
}

Page({
  data: {
    avatarUrl: '',
    nickName: '',
    phone: '',
    submitting: false,
    isEditing: false,
    profileLoading: false,
    profileError: '',

    // 初始值用于检测变化
    initialAvatarUrl: '',
    initialNickName: '',
    initialPhone: '',
  },

  onLoad() {
    this._profileAlive = true;
    this._profileEpoch = 0;
    this._profileOwner = storage.get(storage.KEYS.SESSION_ID, '');
    if (!requireLogin()) return;
    this.loadProfileDraft();
  },

  onShow() {
    this._profileVisible = true;
    if (!this._profileCurrent()) {
      this._cancelProfileWork();
      this.setData({ avatarUrl: '', nickName: '', phone: '', initialAvatarUrl: '', initialNickName: '', initialPhone: '', isEditing: false });
    } else if (this._profileNeedsRefresh) {
      this.loadFreshProfile();
    }
  },

  onLoginSuccess() {
    // A deep link can enter this page before authentication. Resume its edit
    // intent with the freshly cached profile, never a former owner's draft.
    this._cancelProfileWork();
    this._profileOwner = storage.get(storage.KEYS.SESSION_ID, '');
    this._profileVisible = true;
    return this.loadFreshProfile();
  },

  loadFreshProfile() {
    if (!this._profileCurrent() || this.data.profileLoading) return Promise.resolve();
    const owner = this._profileOwner;
    const epoch = this._profileEpoch;
    this._profileNeedsRefresh = true;
    this.setData({ profileLoading: true, profileError: '', isEditing: false });
    return request.forOwner(owner, () => this._profileCurrent(epoch)).get('/user/profile')
      .then((profile) => {
        if (!this._profileCurrent(epoch)) return;
        cacheProfile(profile);
        this.loadProfileDraft();
        this.checkIfEdited();
        this._profileNeedsRefresh = false;
      })
      .catch(() => {
        if (this._profileCurrent(epoch)) this.setData({ profileError: '资料暂未读取，请重试后再编辑。' });
      })
      .finally(() => {
        if (this._profileCurrent(epoch)) this.setData({ profileLoading: false });
      });
  },

  onHide() { this._profileVisible = false; this._cancelProfileWork(); },
  onUnload() { this._profileAlive = false; this.onHide(); },
  _profileCurrent(epoch) {
    return this._profileAlive && !!this._profileOwner && this._profileOwner === storage.get(storage.KEYS.SESSION_ID, '')
      && (epoch === undefined || epoch === this._profileEpoch);
  },
  _cancelProfileWork() {
    this._profileEpoch = (this._profileEpoch || 0) + 1;
    if (this._profileUpload && typeof this._profileUpload.abort === 'function') this._profileUpload.abort();
    this._profileUpload = null;
    if (this._profileBackTimer) clearTimeout(this._profileBackTimer);
    this._profileBackTimer = null;
    if (this._profilePhoneLoading) wx.hideLoading();
    this._profilePhoneLoading = false;
    if (this.data.submitting) this.setData({ submitting: false });
    if (this.data.profileLoading) this.setData({ profileLoading: false });
  },

  loadProfileDraft() {
    const nickName = storage.get(storage.KEYS.NICK_NAME, '');
    const avatarUrl = storage.get(storage.KEYS.AVATAR_URL, '');
    const phone = storage.get(storage.KEYS.PHONE, '');
    this.setData({
      nickName,
      avatarUrl,
      phone,
      initialNickName: nickName,
      initialAvatarUrl: avatarUrl,
      initialPhone: phone,
    });
  },

  checkIfEdited() {
    const { avatarUrl, nickName, phone, initialAvatarUrl, initialNickName, initialPhone } = this.data;
    const isEditing = avatarUrl !== initialAvatarUrl || nickName !== initialNickName || phone !== initialPhone;
    this.setData({ isEditing });
  },

  onChooseAvatar(e) {
    if (!requireLogin() || !this._profileCurrent() || this.data.submitting || this.data.profileLoading || this.data.profileError) return;
    // Native chooseAvatar may return before onShow; keep its selection for the
    // same owner. No upload starts until the user presses Save on this page.
    this.setData({ avatarUrl: e.detail.avatarUrl }, () => {
      this.checkIfEdited();
    });
  },

  onNickNameInput(e) {
    if (!this._profileCurrent() || this.data.submitting || this.data.profileLoading || this.data.profileError) return;
    this.setData({ nickName: e.detail.value }, () => {
      this.checkIfEdited();
    });
  },

  onGetPhoneNumber(e) {
    if (!requireLogin() || !this._profileCurrent() || this.data.submitting || this.data.profileLoading || this.data.profileError || this._profilePhoneLoading) return;
    const epoch = this._profileEpoch;
    const code = e.detail.code;
    if (!code) {
      // 用户拒绝授权或出错
      if (e.detail.errMsg && e.detail.errMsg.indexOf('deny') === -1) {
        wx.showToast({ title: '获取手机号失败', icon: 'none' });
      }
      return;
    }
    this._profilePhoneLoading = true;
    wx.showLoading({ title: '授权中...', mask: true });
    return request.forOwner(this._profileOwner, () => this._profileCurrent(epoch)).post('/user/bind-phone-wx', { code })
      .then((phone) => {
        if (!this._profileCurrent(epoch)) return;
        this._profilePhoneLoading = false;
        wx.hideLoading();
        if (phone) {
          this.setData({ phone }, () => {
            this.checkIfEdited();
          });
          wx.showToast({ title: '手机号已授权', icon: 'success' });
        }
      })
      .catch((e) => {
        if (!this._profileCurrent(epoch)) return;
        this._profilePhoneLoading = false;
        wx.hideLoading();
        wx.showToast({ title: '手机号授权失败，请重试', icon: 'none' });
      });
  },

  onSubmit() {
    if (!requireLogin() || !this._profileCurrent() || this._profileVisible === false || this.data.submitting || this.data.profileLoading || this.data.profileError || this._profilePhoneLoading) return;
    const epoch = this._profileEpoch;
    const ownedRequest = request.forOwner(this._profileOwner, () => this._profileCurrent(epoch), task => { this._profileUpload = task; });
    const { nickName, avatarUrl, phone } = this.data;
    if (!nickName.trim()) {
      wx.showToast({ title: '请输入昵称', icon: 'none' });
      return;
    }

    this.setData({ submitting: true });
    // Only a newly selected avatar is a local file. A profile read can return
    // a relative or loopback media URL, which wx.uploadFile cannot reopen.
    const uploadAvatar = avatarUrl && avatarUrl !== this.data.initialAvatarUrl
      ? this.uploadAvatarIfNeeded(avatarUrl, ownedRequest) : Promise.resolve(avatarUrl);

    return uploadAvatar
      .then((finalAvatarUrl) => {
        if (!this._profileCurrent(epoch)) throw new Error('OPERATION_CANCELLED');
        return ownedRequest.post('/user/update', {
          nickName: nickName.trim(),
          avatarUrl: finalAvatarUrl || '',
        }).then(() => finalAvatarUrl);
      })
      .then((finalAvatarUrl) => {
        if (!this._profileCurrent(epoch)) return;
        storage.set(storage.KEYS.NICK_NAME, nickName.trim());
        storage.set(storage.KEYS.AVATAR_URL, finalAvatarUrl || avatarUrl || '');
        storage.set(storage.KEYS.PHONE, phone.trim());
        this.setData({
          avatarUrl: finalAvatarUrl || '',
          submitting: false,
          isEditing: false,
          initialNickName: nickName.trim(),
          initialAvatarUrl: finalAvatarUrl || avatarUrl || '',
          initialPhone: phone.trim(),
        });
        wx.showToast({ title: '保存成功！', icon: 'success' });
        this._profileBackTimer = setTimeout(() => {
          this._profileBackTimer = null;
          if (this._profileCurrent(epoch)) wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/profile/profile' }) });
        }, 350);
      })
      .catch((e) => {
        if (!this._profileCurrent(epoch)) return;
        this.setData({ submitting: false });
        wx.showToast({ title: '资料保存失败，请重试', icon: 'none' });
      });
  },

  uploadAvatarIfNeeded(avatarUrl, ownedRequest) {
    if (!avatarUrl || isRemoteAvatarUrl(avatarUrl)) {
      return Promise.resolve(avatarUrl);
    }
    return ownedRequest.uploadImage(avatarUrl)
      .then(data => {
        const url = data && (data.imageUrl || data.originalUrl || data.url);
        if (!isRemoteAvatarUrl(url) || !/^https:\/\//i.test(url)) throw new Error('AVATAR_UPLOAD_FAILED');
        return url;
      });
  },

  onBack() {
    if (this.data.submitting) { wx.showToast({ title: '正在保存，请稍候', icon: 'none' }); return; }
    const leave = () => wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/profile/profile' }) });
    if (!this.data.isEditing) { leave(); return; }
    wx.showModal({ title: '放弃资料修改？', content: '头像与昵称的修改尚未保存。', confirmText: '放弃修改', cancelText: '继续编辑', success: (res) => { if (res.confirm) leave(); } });
  },
});
