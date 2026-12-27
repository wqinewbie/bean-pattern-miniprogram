const request = require('../../utils/request');
const storage = require('../../utils/storage');
const login = require('../../utils/login-trigger');
const navigation = require('../../utils/flow-navigation');
const { wireId } = require('../../utils/save-protocol');
const { dimensions } = require('../../utils/pattern-edit-guard');
const { canPaintMappedCell, paintSavedThumbnail } = require('../../utils/saved-thumbnail');
const session = () => storage.get(storage.KEYS.SESSION_ID, '');
const {
  RESULT_KIND, AI_PREVIEW_READY, PATTERN_READY, PATTERN_FAILED,
  aiPreviewStatusOf, patternStatusOf
} = require('../../utils/ai-beta');
const { getSafeAreaLayout } = require('../../utils/safe-area');

const THUMB_RENDER_BATCH_SIZE = 4;

function scheduleIdle(callback, delay = 0) {
  if (typeof wx !== 'undefined' && wx.nextTick && delay === 0) {
    wx.nextTick(callback);
    return;
  }
  setTimeout(callback, delay);
}

Page({
  data: {
    loggedIn: false, loadError: '', thumbnailErrors: {},
    history: [],
    filteredHistory: [],
    keyword: '',
    loading: true,
    loadingMore: false,
    hasMore: true,
    page: 1,
    pageSize: 20,
    total: 0,
    statusBarHeight: 44,
    navHeight: 32,
    capsuleWidth: 87,
    searchFocused: false,
    viewMode: 'thumb',
    swipedOffsets: {},
    touchItemId: null,
    touchStartX: 0,
    touchLastX: 0,
    swipeOpenPx: 70,
    isSwiping: false,
    swipeOffset: 0,
  },
  _pendingSwipeOffset: null,
  _swipeRaf: null,
  _historyById: null,
  _historyRenderDataById: null,
  _thumbnailGeneration: 0,
  _thumbRenderTimer: null,

  onLoad() {
    this._historyById = {};
    this._historyRenderDataById = {};
    this.calcNavTop();
  },
  onHide() { this._visible = false; this._thumbnailGeneration++; },
  onUnload() {
    this._destroyed = true; ++this._historyEpoch;
    if (this._thumbRenderTimer) {
      clearTimeout(this._thumbRenderTimer);
      this._thumbRenderTimer = null;
    }
    this._thumbnailGeneration++;
  },
  onShow() {
    this._visible = true;
    const owner = storage.get(storage.KEYS.SESSION_ID, '');
    if (owner !== this._historyOwner) {
      this._historyOwner = owner;
      this._dataLoaded = false; this._historyMutating = null;
      this._historyEpoch = (this._historyEpoch || 0) + 1;
      this._historyById = {};
      this._historyRenderDataById = {};
      this.setData({ history: [], filteredHistory: [], keyword: '', loadingMore: false, swipedOffsets: {} });
    }
    this.setData({ loggedIn: !!owner });
    if (!owner) { this.setData({ loading: false, loadingMore: false, loadError: '' }); return; }
    this.calcNavTop();
    if (!this._dataLoaded || this._needsRefresh) {
      this.loadHistory(true);
    } else {
      this.scheduleRenderThumbnails();
    }
  },

  _historyCurrent(owner = this._historyOwner) { return !this._destroyed && !!owner && owner === session() && owner === this._historyOwner; },
  _syncExpiredHistory(owner) {
    if (!this._destroyed && this._visible && owner === this._historyOwner && !session()) { this.onShow(); return true; }
    return false;
  },
  onLogin() { login.showLogin(() => { if (this._visible && !this._destroyed) this.onShow(); }); },
  onRetry() { return this.loadHistory(true); },
  onCreate() { navigation.open('/pages/convert/convert'); },
  onClearSearch() { this.setData({ keyword: '' }); this.applyFilter(); },
  calcNavTop() {
    const layout = getSafeAreaLayout();
    const menuButton = layout.menuButton || {};
    this.setData({
      statusBarHeight: menuButton.top || layout.statusBarHeight || 44,
      navHeight: menuButton.height || 32,
      capsuleWidth: menuButton.width || 87,
    });
  },

  loadHistory(reset = false) {
    const owner = this._historyOwner;
    if (!this._historyCurrent(owner) || (!reset && (!this.data.hasMore || this.data.loading || this.data.loadingMore))) return Promise.resolve();
    const epoch = (this._historyEpoch || 0) + 1;
    this._historyEpoch = epoch;
    const current = () => this._historyCurrent(owner) && epoch === this._historyEpoch;
    this.setData({ loadError: '' });
    if (reset) {
      this._historyById = {};
      this._historyRenderDataById = {};
      this._thumbnailGeneration++;
      this.setData({
        page: 1,
        history: [],
        filteredHistory: [],
        thumbnailErrors: {},
        hasMore: true,
        loading: true
      });
    } else {
      if (!this.data.hasMore || this.data.loadingMore) return Promise.resolve();
      this.setData({ loadingMore: true });
    }

    return Promise.resolve().then(() => {
      if (!current()) return;
      return request.forOwner(owner, current).get('/history/list', {
        page: this.data.page,
        pageSize: this.data.pageSize
      })
        .then((res) => {
          if (!current()) return;
          const newItems = (Array.isArray(res.list) ? res.list : []).map((item) => {
            const sourceType = String(item.sourceType || '').toUpperCase();
            const isAiSource = sourceType === 'AI' || sourceType.includes('AI');
            const createdAt = this.formatTime(item.createdAt);
            const aiStyle = item.aiStyle || item.style || '';
            const isAiPreview = item.resultKind === RESULT_KIND || aiStyle === RESULT_KIND;
            const aiPreviewStatus = isAiPreview ? aiPreviewStatusOf(item) : '';
            const patternStatus = isAiPreview ? patternStatusOf(item) : '';
            const brand = item.brand || 'MARD';
            const colorCount = item.colorCount || 0;
            let mappedPixelData = [];
            try {
              mappedPixelData = item.mappedPixelData
                ? (typeof item.mappedPixelData === 'string' ? JSON.parse(item.mappedPixelData) : item.mappedPixelData)
                : [];
            } catch (e) { mappedPixelData = []; }
            const shape = dimensions(mappedPixelData);
            const hasMappedData = !!shape && mappedPixelData.every(row => row.every(canPaintMappedCell));
            const sizeLabel = hasMappedData ? shape.width + ' × ' + shape.height : '';
            const listItem = {
              taskId: item.taskId,
              isAiPreview,
              aiPreviewStatus,
              patternStatus,
              id: item.id,
              name: item.name || ('记录#' + item.id),
              dimensions: sizeLabel,
              colorCount,
              brand,
              aiStyle,
              metaText: isAiPreview
                ? ['AI 生成体验版', sizeLabel, aiPreviewStatus === AI_PREVIEW_READY ? '参考图已生成' : '参考图状态待刷新',
                  patternStatus === PATTERN_READY ? '体验图纸已生成' : (patternStatus === PATTERN_FAILED ? '本次无体验图纸' : ''),
                  '结果仅供参考', '可能与原图存在差异'].filter(Boolean).join(' · ')
                : isAiSource
                ? this.buildMetaText([sizeLabel, brand, colorCount + '色', aiStyle, createdAt])
                : this.buildMetaText([sizeLabel, brand, colorCount + '色', createdAt]),
              sourceUrl: isAiSource && !isAiPreview ? '' : (item.sourceUrl || ''),
              isAiSource,
              hasCanvasCover: hasMappedData,
              hasMappedData,
              boxId: item.boxId,
              createdAt,
              expiresAt: this.formatTime(item.expiresAt),
              expireText: item.expiresAt ? ('到期 ' + this.formatTime(item.expiresAt)) : '',
            };
            this._historyById[String(listItem.id)] = listItem;
            if (hasMappedData) {
              this._historyRenderDataById[String(listItem.id)] = {
                grid: mappedPixelData, shape, mapped: true, palette: []
              };
            }
            return listItem;
          });

          const history = reset ? newItems : [...this.data.history, ...newItems];

          const kw = (this.data.keyword || '').trim().toLowerCase();
          const filteredHistory = kw
            ? history.filter(h => (h.name || '').toLowerCase().includes(kw))
            : [...history];

          this._dataLoaded = true;
          this._needsRefresh = false;
          this.setData({
            history,
            filteredHistory,
            page: this.data.page + 1,
            hasMore: res.hasMore || false,
            total: res.total || 0,
            loading: false,
            loadingMore: false
          }, () => this.scheduleRenderThumbnails(60));
        })
        .catch(() => {
          if (this._syncExpiredHistory(owner)) return;
          if (!current()) return;
          this.setData({ loading: false, loadingMore: false, loadError: '记录暂时未能加载，请检查网络后重试。' });
        });
    });
  },

  onReachBottom() {
    if (this.data.keyword) return;
    this.loadHistory(false);
  },

  onPullDownRefresh() {
    this.loadHistory(true).finally(() => {
      wx.stopPullDownRefresh();
    });
  },

  onItemTap(e) {
    if (!this._historyCurrent() || Date.now() < (this._suppressTapUntil || 0)) return;
    const item = this._getHistoryById(e.currentTarget.dataset.id);
    if (!item) return;
    if (item.isAiPreview) {
      if (item.taskId) navigation.open('/pages/ai-result/ai-result?taskId=' + encodeURIComponent(item.taskId));
      else navigation.open('/pages/preview/preview?historyId=' + encodeURIComponent(item.id) + '&sourceType=HISTORY');
      return;
    }
    const isAi = item.isAiSource ? '&isAi=1' : '';
    navigation.open('/pages/preview/preview?historyId=' + encodeURIComponent(item.id) + '&sourceType=HISTORY' + isAi);
  },

  onBack() {
    wx.navigateBack({
      fail: () => {
        wx.switchTab({ url: '/pages/my-patterns/my-patterns' });
      }
    });
  },

  onSearchInput(e) {
    this.setData({ keyword: (e.detail.value || '').trim() }, () => {
      this.applyFilter();
    });
  },

  onSearchFocus() {
    this.setData({ searchFocused: true });
  },

  onSearchBlur() {
    this.setData({ searchFocused: false });
  },

  onToggleViewMode() {
    const nextMode = this.data.viewMode === 'thumb' ? 'list' : 'thumb';
    this.closeSwipe();
    this.setData({ viewMode: nextMode, thumbnailErrors: {} }, () => this.scheduleRenderThumbnails(60));
  },

  scheduleRenderThumbnails(delay = 0) {
    const generation = ++this._thumbnailGeneration;
    clearTimeout(this._thumbRenderTimer);
    this._thumbRenderTimer = setTimeout(() => {
      this._thumbRenderTimer = null;
      this.renderThumbnails(generation);
    }, delay);
  },

  renderThumbnails(generation = this._thumbnailGeneration) {
    const owner = this._historyOwner, epoch = this._historyEpoch;
    const current = () => this._visible && this._historyCurrent(owner) && epoch === this._historyEpoch
      && generation === this._thumbnailGeneration;
    const prefix = this.data.viewMode === 'thumb' ? '#histThumbCanvas' : '#histListCanvas';
    const rows = this.data.filteredHistory.filter(item => item.hasCanvasCover && !this.data.thumbnailErrors[item.id]);
    const batch = start => {
      if (!current()) return;
      for (const item of rows.slice(start, start + THUMB_RENDER_BATCH_SIZE)) {
        const id = wireId(item.id);
        if (!id) continue;
        const drawing = this._historyRenderDataById[id];
        if (!drawing) continue;
        const unavailable = () => {
          if (current() && this._historyRenderDataById[id] === drawing) {
            this.setData({ thumbnailErrors: { ...this.data.thumbnailErrors, [id]: true } });
          }
        };
        try {
          wx.createSelectorQuery().select(prefix + id).fields({ node: true, size: true }).exec(res => {
            if (!current() || this._historyRenderDataById[id] !== drawing) return;
            try {
              if (paintSavedThumbnail(res && res[0], drawing)) return;
            } catch (_) { /* The native canvas can disappear while the page is visible. */ }
            unavailable();
          });
        } catch (_) { unavailable(); }
      }
      if (start + THUMB_RENDER_BATCH_SIZE < rows.length) {
        scheduleIdle(() => batch(start + THUMB_RENDER_BATCH_SIZE), 16);
      }
    };
    batch(0);
  },

  applyFilter() {
    const history = this.data.history || [];
    const kw = (this.data.keyword || '').trim().toLowerCase();
    if (!kw) {
      this.setData({ filteredHistory: [...history] }, () => this.scheduleRenderThumbnails(60));
      return;
    }
    const filtered = history.filter(h => {
      const name = (h.name || '').toLowerCase();
      return name.includes(kw);
    });
    this.setData({ filteredHistory: filtered }, () => this.scheduleRenderThumbnails(60));
  },

  closeSwipe() {
    const offsets = { ...this.data.swipedOffsets };
    Object.keys(offsets).forEach(k => { offsets[k] = 0; });
    this._pendingSwipeOffset = null;
    this.setData({ swipedOffsets: offsets, touchItemId: null, touchLastX: 0, isSwiping: false, swipeOffset: 0 });
  },

  onTouchStart(e) {
    if (this.data.viewMode !== 'list') return;
    const id = e.currentTarget.dataset.id;
    this._swipeStartX = e.touches[0].pageX;
    const x = e.touches[0].pageX;
    const offsets = { ...this.data.swipedOffsets };
    Object.keys(offsets).forEach(k => {
      if (k !== String(id)) offsets[k] = 0;
    });
    this.setData({
      touchItemId: id,
      touchStartX: x,
      touchLastX: x,
      swipedOffsets: offsets,
      isSwiping: true,
      swipeOffset: offsets[String(id)] || 0,
    });
    this._pendingSwipeOffset = null;
  },

  onTouchMove(e) {
    if (this.data.viewMode !== 'list') return;
    if (!this.data.touchItemId) return;
    const x = e.touches[0].pageX;
    if (Math.abs(x - this._swipeStartX) > 8) this._suppressTapUntil = Date.now() + 400;
    const lastX = this.data.touchLastX;
    const currentOffset = this._pendingSwipeOffset !== null ? this._pendingSwipeOffset : (this.data.swipeOffset || 0);
    const deltaX = lastX - x;
    let newOffset = currentOffset - deltaX;
    newOffset = Math.max(-this.data.swipeOpenPx, Math.min(0, newOffset));
    this.data.touchLastX = x;
    this._scheduleSwipeOffset(newOffset);
  },

  _scheduleSwipeOffset(offset) {
    this._pendingSwipeOffset = offset;
    if (this._swipeRaf) return;
    const runner = () => {
      this._swipeRaf = null;
      const id = this.data.touchItemId;
      if (!id || this._pendingSwipeOffset === null) return;
      this.setData({ swipeOffset: this._pendingSwipeOffset });
    };
    if (wx.nextTick) {
      this._swipeRaf = true;
      wx.nextTick(runner);
    } else {
      this._swipeRaf = setTimeout(runner, 16);
    }
  },

  onTouchEnd(e) {
    if (this.data.viewMode !== 'list') return;
    if (!this.data.touchItemId) return;
    const id = this.data.touchItemId;
    const currentOffset = this._pendingSwipeOffset !== null ? this._pendingSwipeOffset : (this.data.swipeOffset || this.data.swipedOffsets[String(id)] || 0);
    const threshold = this.data.swipeOpenPx * 0.4;
    const snapOpen = Math.abs(currentOffset) > threshold;
    this.setData({
      [`swipedOffsets.${id}`]: snapOpen ? -this.data.swipeOpenPx : 0,
      swipeOffset: snapOpen ? -this.data.swipeOpenPx : 0,
      touchItemId: null,
      touchStartX: 0,
      touchLastX: 0,
      isSwiping: false,
    });
    this._pendingSwipeOffset = null;
  },

  // Historical save entry resolves through the result page and its existing save lock.
  onSaveToBox(e) {
    const input = e.currentTarget.dataset.item;
    const item = input && this._getHistoryById(input.id);
    if (!this._historyCurrent() || !item) return;
    this.onItemTap({ currentTarget: { dataset: { id: item.id } } });
  },
  onDelete(e) {
    const owner = this._historyOwner, item = this._getHistoryById(e.currentTarget.dataset.id);
    if (!this._historyCurrent(owner) || !item || this._historyDialog || this._historyMutating) return;
    this._historyDialog = true; this.closeSwipe();
    wx.showModal({ title: '删除记录', content: '确认删除此记录？删除后将无法从制作记录找回。', confirmText: '删除',
      success: async result => {
        if (!result.confirm || !this._historyCurrent(owner)) return;
        const mutation = this._historyMutating = {};
        try {
          await request.forOwner(owner, () => this._historyCurrent(owner)).delete('/history/delete/' + encodeURIComponent(item.id));
          if (!this._historyCurrent(owner)) return;
          wx.showToast({ title: '记录已删除', icon: 'success' });
          this.loadHistory(true);
        } catch (_) { if (this._syncExpiredHistory(owner)) return; if (this._historyCurrent(owner)) wx.showToast({ title: '删除未完成，请重试', icon: 'none' }); }
        finally { if (this._historyMutating === mutation) this._historyMutating = null; }
      }, complete: () => { this._historyDialog = false; }
    });
  },

  formatTime(timeStr) {
    if (!timeStr) return '';
    const d = new Date(timeStr);
    if (isNaN(d.getTime())) return timeStr;
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth()+1) + '-' + pad(d.getDate()) +
           ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  },

  buildMetaText(parts) {
    return (parts || []).filter(part => part !== undefined && part !== null && String(part).trim() !== '').join(' · ');
  },
  _getHistoryById(id) {
    const key = wireId(id);
    if (!key) return null;
    const item = (this._historyById && this._historyById[key]) || (this.data.history || []).find(h => String(h.id) === key);
    return item && wireId(item.id) === key ? { ...item, id: key } : null;
  },
});
