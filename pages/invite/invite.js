const request = require('../../utils/request')
const { getSafeAreaLayout } = require('../../utils/safe-area')
const storage = require('../../utils/storage')
const analytics = require('../../utils/analytics')
const creditUi = require('../../utils/credit-ui')

Page({
  data: {
    inviteCode: '',
    inviteLoading: false,
    binding: false,
    inviteError: '',
    creditMode: creditUi.creditMode,
    inputCode: '',
    registeredCount: 0,
    paidCount: 0,
    nextReward: null,
    statusBarHeight: 20,
    navHeight: 32,
    capsuleWidth: 87
  },

  onLoad() {
    this.calcNavTop()
    this.setData({
      inputCode: storage.get(storage.KEYS.PENDING_INVITE_CODE, '')
    })
  },

  onShow() {
    const owner = storage.get(storage.KEYS.SESSION_ID, '')
    if (this._inviteOwner !== owner) {
      if (this._inviteOwner !== undefined) this.setData({ inputCode: '' })
      this._inviteOwner = owner
      this.setData({ inviteCode: '', inviteLoading: false, inviteError: '', registeredCount: 0, paidCount: 0, nextReward: null })
    }
    this.loadInviteCode()
  },

  onShareAppMessage() {
    const code = this.data.inviteCode || storage.get(storage.KEYS.MY_INVITE_CODE, '')
    return {
      title: '来和我一起玩拼豆，输入邀请码记录好友邀请',
      path: `/pages/convert/convert?inviteCode=${encodeURIComponent(code)}`,
      imageUrl: '/assets/icons/convert-icon-red-uhd.png'
    }
  },

  calcNavTop() {
    const layout = getSafeAreaLayout()
    const menuButton = layout.menuButton || {}
    this.setData({
      statusBarHeight: menuButton.top || layout.statusBarHeight || 20,
      navHeight: menuButton.height || 32,
      capsuleWidth: menuButton.width || 87
    })
  },

  onBack() {
    wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/profile/profile' }) })
  },

  loadInviteCode() {
    const owner = storage.get(storage.KEYS.SESSION_ID, '')
    if (!owner) {
      this.setData({ inviteLoading: false, inviteError: '请登录后查看邀请码' })
      return
    }
    const epoch = this._inviteRead = (this._inviteRead || 0) + 1
    const active = () => owner === storage.get(storage.KEYS.SESSION_ID, '') && epoch === this._inviteRead
    this.setData({ inviteLoading: true, inviteError: '' })
    return request.get('/invite/my-code')
      .then((data) => {
        if (!active()) return
        const inviteCode = data && data.inviteCode ? data.inviteCode : ''
        this.setData({
          inviteCode,
          inviteError: inviteCode ? '' : '邀请码暂未读取，请重试',
          registeredCount: data && data.registeredCount != null ? data.registeredCount : 0,
          paidCount: data && data.paidCount != null ? data.paidCount : 0,
          nextReward: data && data.nextReward ? data.nextReward : null
        })
        if (inviteCode) storage.set(storage.KEYS.MY_INVITE_CODE, inviteCode)
      })
      .catch(() => {
        if (active()) this.setData({ inviteError: '邀请码暂未读取，请重试' })
      })
      .finally(() => {
        if (active()) this.setData({ inviteLoading: false })
      })
  },

  onRetryInviteCode() {
    if (this.data.inviteLoading) return
    return this.loadInviteCode()
  },

  onInputCode(e) {
    this.setData({ inputCode: (e.detail.value || '').trim().toUpperCase() })
  },

  onSaveInputCode() {
    if (this.data.binding) return
    const owner = storage.get(storage.KEYS.SESSION_ID, '')
    if (!owner) { wx.showToast({ title: '请登录后绑定邀请码', icon: 'none' }); return }
    const code = this.data.inputCode || ''
    if (!code) {
      wx.showToast({ title: '请输入邀请码', icon: 'none' })
      return
    }
    this.setData({ binding: true })
    wx.showLoading({ title: '绑定中...', mask: true })
    return request.post('/invite/bind', { inviteCode: code })
      .then(() => {
        if (owner !== storage.get(storage.KEYS.SESSION_ID, '')) return
        storage.remove(storage.KEYS.PENDING_INVITE_CODE)
        wx.hideLoading()
        wx.showToast({ title: '绑定成功', icon: 'success' })
        analytics.track('invite_bind_result', {
          result: 'success',
          inviter_user_id: '',
          source: 'invite'
        }, { immediate: true })
        this.setData({ inputCode: '' })
      })
      .catch((err) => {
        if (owner !== storage.get(storage.KEYS.SESSION_ID, '')) return
        wx.hideLoading()
        wx.showToast({ title: err.message || '绑定失败', icon: 'none' })
        analytics.track('invite_bind_result', {
          result: 'fail',
          fail_reason: 'server_error',
          source: 'invite'
        }, { immediate: true })
      })
      .finally(() => { wx.hideLoading(); this.setData({ binding: false }) })
  },

  onCopyCode() {
    const code = this.data.inviteCode
    if (!code) {
      wx.showToast({ title: '邀请码为空', icon: 'none' })
      return
    }
    wx.setClipboardData({ data: code })
  },

  onShareInvite() {
    if (!this.data.inviteCode) return
    wx.showShareMenu({
      withShareTicket: false,
      menus: ['shareAppMessage']
    })
    wx.showToast({ title: '请点击右上角分享', icon: 'none' })
  },

  onOpenRecords() {
    wx.navigateTo({ url: '/pages/invite-records/invite-records' })
  }
})
