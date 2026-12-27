const request = require('../../utils/request')
const { getSafeAreaLayout } = require('../../utils/safe-area')
const storage = require('../../utils/storage')
const creditUi = require('../../utils/credit-ui')

Page({
  data: {
    inviteCode: '',
    loading: false, loadError: '',
    creditMode: creditUi.creditMode,
    registeredCount: 0,
    paidCount: 0,
    records: [],
    statusBarHeight: 20,
    navHeight: 32,
    capsuleWidth: 87
  },

  onLoad() {
    this.calcNavTop()
  },

  onShow() {
    this.calcNavTop()
    this.loadData()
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

  loadData() {
    const owner = storage.get(storage.KEYS.SESSION_ID, '')
    if (this._inviteOwner !== owner) {
      this._inviteOwner = owner
      this.setData({ inviteCode: '', registeredCount: 0, paidCount: 0, records: [] })
    }
    if (!owner) { this.setData({ loading: false, loadError: '请先登录后查看邀请记录' }); return }
    const epoch = this._inviteRead = (this._inviteRead || 0) + 1
    this.setData({ loading: true, loadError: '' })
    return request.get('/invite/records')
      .then((data) => {
        if (owner !== storage.get(storage.KEYS.SESSION_ID, '') || epoch !== this._inviteRead) return
        this.setData({
          loading: false,
          inviteCode: data.inviteCode || '',
          registeredCount: data.registeredCount || 0,
          paidCount: data.paidCount || 0,
          records: Array.isArray(data.records) ? data.records : []
        })
      })
      .catch((err) => {
        if (owner !== storage.get(storage.KEYS.SESSION_ID, '') || epoch !== this._inviteRead) return
        this.setData({ loading: false, loadError: '邀请记录暂未读取，请检查网络后重试' })
      })
  }
})
