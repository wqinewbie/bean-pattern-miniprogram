// Compatibility entry for choosing a saved pattern; membership and quota are read-only.
const request = require('../../utils/request');
const storage = require('../../utils/storage');
const loginTrigger = require('../../utils/login-trigger');
const navigation = require('../../utils/flow-navigation');
const entry = require('../../utils/workbench-entry');
function openMaker(mode) {
  const cancel = entry.queue({ mode });
  navigation.open('/pages/convert/convert', { fail: () => {
    cancel();
    wx.showToast({ title: '暂时无法打开制作，请重试', icon: 'none' });
  } });
}
const { safeUrl } = require('../../utils/flow-library');
const { API_BASE_URL, TOOLS_ONLY_RELEASE } = require('../../utils/config');
const session = () => storage.get(storage.KEYS.SESSION_ID, '');

Page({
  data: {
    toolsOnlyRelease: TOOLS_ONLY_RELEASE === true,
    patterns: [], loading: false, loadingMore: false, hasMore: false,
    page: 1, pageSize: 20, total: 0, loggedIn: false, loadError: '', statusBarHeight: 44
  },
  onLoad() {
    this._epoch = 0;
    const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
    this.setData({ statusBarHeight: info.statusBarHeight || 24 });
  },
  onShow() { this._visible = true; return this.loadPatterns(true); },
  onHide() { this._visible = false; ++this._epoch; },
  onUnload() { this._destroyed = true; this.onHide(); },
  current(owner, epoch) {
    return !this._destroyed && this._visible && !!owner && owner === session() && epoch === this._epoch;
  },
  onLogin() {
    loginTrigger.showLogin(() => { if (this._visible && !this._destroyed) this.loadPatterns(true); });
  },
  onReachBottom() { return this.loadPatterns(false); },
  onPullDownRefresh() { return this.loadPatterns(true).finally(() => wx.stopPullDownRefresh()); },
  async loadPatterns(reset = false) {
    if (!reset && (!this.data.hasMore || this.data.loading || this.data.loadingMore)) return;
    const owner = session(), epoch = ++this._epoch;
    if (reset) {
      this.setData({ page: 1, patterns: [], hasMore: true, loading: !!owner, total: 0 });
      this._owner = owner;
    }
    if (!owner) {
      this.setData({ patterns: [], loading: false, loadingMore: false, loggedIn: false, hasMore: false, loadError: '' });
      return;
    }
    const current = () => this.current(owner, epoch), page = this.data.page;
    this.setData({ loggedIn: true, loadingMore: !reset, loadError: '' });
    try {
      const data = await request.forOwner(owner, current).get('/box/list', { page, pageSize: this.data.pageSize });
      if (!current()) return;
      const list = Array.isArray(data) ? data : Array.isArray(data && data.list) ? data.list : [];
      const newItems = list.map(item => ({
        id: item.id, name: item.name || '未命名图纸', gridSize: item.gridSize || 32,
        colorCount: item.colorCount || 0, brand: item.brand || 'MARD',
        coverUrl: safeUrl(item.coverUrl || item.sourceUrl, API_BASE_URL), createdAt: item.createdAt
      }));
      const rows = new Map((reset ? [] : this.data.patterns).map(item => [String(item.id), item]));
      newItems.forEach(item => rows.set(String(item.id), item));
      this.setData({ patterns: [...rows.values()], page: page + 1,
        hasMore: !!(data && data.hasMore === true && list.length), total: Number(data && data.total) || rows.size,
        loading: false, loadingMore: false });
    } catch (_) {
      if (!this._destroyed && this._visible && owner === this._owner && !session()) { this.loadPatterns(true); return; }
      if (current()) this.setData({ loading: false, loadingMore: false, loadError: '图纸暂时未能加载，请检查网络后重试。' });
    }
  },
  onRetry() { return this.loadPatterns(!this.data.patterns.length); },
  onSelectPattern(e) {
    if (this._owner !== session() || !this._visible) return;
    const id = String(e.currentTarget.dataset.item && e.currentTarget.dataset.item.id || '');
    if (!this.data.patterns.some(item => String(item.id) === id)) return;
    navigation.open('/pages/focus-mode/focus-mode?boxId=' + encodeURIComponent(id));
  },
  onBack() { wx.navigateBack({ fail: () => navigation.open('/pages/my-patterns/my-patterns') }); },
  onGoConvert() { openMaker('direct'); },
  onGoAI() {
    if (this.data.toolsOnlyRelease) { wx.showToast({ title: 'AI 生成尚未开放，请先使用图片转图纸', icon: 'none' }); return; }
    openMaker('ai');
  },
  onGoDraw() { navigation.open('/pages/draw/draw'); }
});
