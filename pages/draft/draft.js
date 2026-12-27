const request = require('../../utils/request');
const storage = require('../../utils/storage');
const login = require('../../utils/login-trigger');
const navigation = require('../../utils/flow-navigation');
const { wireId } = require('../../utils/save-protocol');
const { canPaintMappedCell, paintSavedThumbnail } = require('../../utils/saved-thumbnail');
const { compactDraftPreview } = require('../../utils/flow-library');
const { dimensions } = require('../../utils/pattern-edit-guard');
const session = () => storage.get(storage.KEYS.SESSION_ID, '');
const { getSafeAreaLayout } = require('../../utils/safe-area');
const { generateDraftName } = require('../../utils/name-helper');
const { showCapacityFullIfNeeded, showRequestErrorToast } = require('../../utils/capacity-toast');

Page({
  data: {
    loggedIn: false, loadError: '', savingDraft: false,
    loading: false,
    loadingMore: false,
    hasMore: true,
    page: 1,
    pageSize: 20,
    total: 0,
    draftCurrent: 0,
    draftLimit: 0,
    draftRuleText: '',
    draftRuleLoaded: false,
    drafts: [],
    filteredDrafts: [],
    keyword: '',
    statusBarHeight: 44,
    navHeight: 32,
    capsuleWidth: 87,
    searchFocused: false,
    viewMode: 'thumb', thumbnailErrors: {},
    swipedOffsets: {},
    touchItemId: null,
    touchStartX: 0,
    touchLastX: 0,
    swipeOpenPx: 140,
    isSwiping: false,
    swipeOffset: 0,
    showSaveModal: false,
    boxCapacityWarning: '',
    selectedDraft: null,
    patternName: '',
  },
  _pendingSwipeOffset: null,
  _swipeRaf: null,
  _draftById: null,
  _draftRenderCache: null,
  _thumbnailRenderToken: 0,

  onLoad() {
    this._draftEpoch = 0;
    this.calcNavTop();
  },

  onShow() {
    this._visible = true;
    const owner = session();
    if (owner !== this._draftOwner) {
      this._draftOwner = owner; ++this._draftEpoch;
      this._dataLoaded = false; this._needsRefresh = false; this._draftMutating = null;
      this._draftById = {}; this._draftRenderCache = {};
      ++this._thumbnailRenderToken;
      this.setData({ drafts: [], filteredDrafts: [], keyword: '', page: 1, loadingMore: false, thumbnailErrors: {},
        selectedDraft: null, showSaveModal: false, savingDraft: false, patternName: '', boxCapacityWarning: '',
        swipedOffsets: {}, draftRuleLoaded: false, draftRuleText: '', draftCurrent: 0, draftLimit: 0 });
    }
    this.setData({ loggedIn: !!owner });
    this.calcNavTop();
    if (!owner) { this.setData({ loading: false, hasMore: false, loadError: '' }); return; }
    this.loadDraftRule();
    if (!this._dataLoaded || this._needsRefresh) this.loadDrafts(true);
  },
  onHide() { this._visible = false; },
  onUnload() { this._destroyed = true; ++this._draftEpoch; ++this._thumbnailRenderToken; },
  _draftCurrent(owner = this._draftOwner) { return !this._destroyed && !!owner && owner === session() && owner === this._draftOwner; },
  _syncExpiredDraft(owner) {
    if (!this._destroyed && this._visible && owner === this._draftOwner && !session()) { this.onShow(); return true; }
    return false;
  },
  _draftApi(owner) { return request.forOwner(owner, () => this._draftCurrent(owner)); },
  onLogin() { login.showLogin(() => { if (this._visible && !this._destroyed) this.onShow(); }); },
  onRetry() { return this.loadDrafts(true); },
  onCreate() { navigation.open('/pages/draw/draw'); },
  onClearSearch() { this.setData({ keyword: '' }); this.applyFilter(); },
  onOpenMyPatterns() { navigation.open('/pages/my-patterns/my-patterns'); },
  loadDraftRule() {
    const owner = this._draftOwner;
    if (!this._draftCurrent(owner)) return Promise.resolve();
    return this._draftApi(owner).get('/privilege/check/draft-box')
      .then(rule => {
        if (!this._draftCurrent(owner)) return;
        const current = Number(rule.current || 0), limit = Number(rule.limit || 0);
        if (!Number.isFinite(limit) || limit <= 0 || rule.current === undefined) {
          this.setData({ draftRuleLoaded: false }); return;
        }
        this.setData({ draftCurrent: current, draftLimit: limit, draftRuleText: `${current}/${limit}`, draftRuleLoaded: true });
      }).catch(() => { if (this._syncExpiredDraft(owner)) return; if (this._draftCurrent(owner)) this.setData({ draftRuleLoaded: false }); });
  },

  calcNavTop() {
    const layout = getSafeAreaLayout();
    const menuButton = layout.menuButton || {};
    this.setData({
      statusBarHeight: menuButton.top || layout.statusBarHeight || 44,
      navHeight: menuButton.height || 32,
      capsuleWidth: menuButton.width || 87,
    });
  },

  onPullDownRefresh() {
    this.loadDrafts(true).finally(() => {
      wx.stopPullDownRefresh();
    });
  },

  loadDrafts(reset = false) {
    const owner = this._draftOwner;
    if (!this._draftCurrent(owner)) return Promise.resolve();
    if (!reset && (!this.data.hasMore || this.data.loading || this.data.loadingMore)) return Promise.resolve();
    const epoch = ++this._draftEpoch;
    const current = () => this._draftCurrent(owner) && epoch === this._draftEpoch;
    this._thumbnailRenderToken++;
    this.setData({ loadError: '' });
    if (reset) {
      this.setData({
        page: 1,
        hasMore: true,
        loading: true
      });
    } else {
      if (!this.data.hasMore || this.data.loadingMore) return;
      this.setData({ loadingMore: true });
    }

    const page = this.data.page;
    return request.forOwner(owner, current).get('/draft/list', {
      page,
      pageSize: this.data.pageSize
    })
      .then((res) => {
        if (!current()) return;
        this._draftById = this._draftById || {};
        this._draftRenderCache = this._draftRenderCache || {};
        if (reset) {
          const nextIds = {};
          (res.list || []).forEach((draft) => { nextIds[String(draft.id)] = true; });
          Object.keys(this._draftById).forEach((id) => {
            if (!nextIds[id]) {
              delete this._draftById[id];
              delete this._draftRenderCache[id];
            }
          });
        }

        const newItems = (res.list || []).map((draft) => {
          const id = String(draft.id);
          this._draftById[id] = draft;
          delete this._draftRenderCache[id];
          return this._buildDraftListItem(draft, this._getDraftRenderData(id));
        });

        const drafts = reset ? newItems : [...this.data.drafts, ...newItems];

        // 立即计算 filteredDrafts，避免显示空状态闪烁
        const kw = (this.data.keyword || '').trim().toLowerCase();
        const filteredDrafts = kw
          ? drafts.filter(d => (d.name || '').toLowerCase().includes(kw))
          : [...drafts];

        this._dataLoaded = true;
        this._needsRefresh = false;
        this.setData({
          drafts,
          filteredDrafts,
          thumbnailErrors: {},
          page: page + 1,
          hasMore: res.hasMore || false,
          total: res.total || 0,
          draftCurrent: res.total || 0,
          draftRuleText: this.data.draftRuleLoaded ? `${Number(res.total || 0)}/${Number(this.data.draftLimit || 0)}` : '',
          loading: false,
          loadingMore: false
        }, () => {
          setTimeout(() => this.renderVisibleThumbnails(), reset ? 40 : 120);
        });
      })
      .catch(() => {
        if (this._syncExpiredDraft(owner)) return;
        if (current()) this.setData({ loading: false, loadingMore: false, loadError: '草稿暂时未能加载，请检查网络后重试。' });
      });
  },

  onReachBottom() {
    if (this.data.keyword) return;
    this.loadDrafts(false);
  },

  _buildDraftListItem(draft, renderData) {
    const shape = renderData && renderData.shape;
    return {
      id: draft.id,
      sourceType: draft.sourceType,
      brand: draft.brand,
      colorCount: draft.colorCount,
      name: draft.name,
      gridSize: draft.gridSize,
      boxId: draft.boxId,
      sourceUrl: draft.sourceUrl || draft.coverUrl || '',
      createdAt: draft.createdAt,
      updatedAt: draft.updatedAt,
      expiresAt: draft.expiresAt,
      hasCanvas: !!shape,
      dimensions: shape ? shape.width + ' × ' + shape.height : ''
    };
  },

  _getDraftById(id) {
    if (!this._draftCurrent()) return null;
    const key = wireId(id);
    if (!key) return null;
    const item = (this._draftById && this._draftById[key]) || (this.data.drafts || []).find(d => String(d.id) === key);
    return item && wireId(item.id) === key ? { ...item, id: key } : null;
  },

  _parseMaybeJSON(value, fallback) {
    if (!value) return fallback;
    if (typeof value !== 'string') return value;
    try {
      return JSON.parse(value);
    } catch (e) {
      return fallback;
    }
  },

  _getDraftRenderData(id) {
    const key = String(id || '');
    const draft = this._getDraftById(key);
    if (!draft) return null;

    const cached = this._draftRenderCache && this._draftRenderCache[key];
    if (cached) return cached;

    let grid = this._parseMaybeJSON(draft.mappedPixelData, []);
    let shape = dimensions(grid);
    const mapped = !!shape && grid.every(row => row.every(canPaintMappedCell));
    let palette = [];
    if (!mapped) {
      const compact = compactDraftPreview(draft);
      grid = compact ? compact.gridData : [];
      palette = compact ? compact.colorPalette : [];
      shape = dimensions(grid);
    }
    const data = { grid, shape, mapped, palette };
    this._draftRenderCache = this._draftRenderCache || {};
    this._draftRenderCache[key] = data;
    return data;
  },

  // 渲染可见区域的缩略图（分批渲染，避免性能问题）
  renderVisibleThumbnails() {
    const { drafts, viewMode } = this.data;
    const displayDrafts = this.data.filteredDrafts || drafts;
    const needRenderDrafts = displayDrafts.filter(d => d.hasCanvas && !this.data.thumbnailErrors[d.id]);
    const renderToken = ++this._thumbnailRenderToken;

    if (needRenderDrafts.length === 0) return;

    // 分批渲染，每批3个，避免卡顿
    const batchSize = 3;
    let currentIndex = 0;

    const renderBatch = () => {
      if (renderToken !== this._thumbnailRenderToken) return;
      const batch = needRenderDrafts.slice(currentIndex, currentIndex + batchSize);
      if (batch.length === 0) return;

      batch.forEach(draft => {
        this.renderSingleThumbnail(draft.id, viewMode);
      });

      currentIndex += batchSize;
      if (currentIndex < needRenderDrafts.length) {
        setTimeout(renderBatch, 100); // 每批之间间隔100ms
      }
    };

    renderBatch();
  },

  // 渲染单个缩略图
  renderSingleThumbnail(draftId, viewMode) {
    const owner = this._draftOwner, token = this._thumbnailRenderToken;
    const draft = this._getDraftRenderData(draftId);
    if (!draft) return;
    const canvasId = viewMode === 'thumb' ? ('draftCanvas' + draftId) : ('draftListCanvas' + draftId);
    const query = wx.createSelectorQuery();
    query.select('#' + canvasId)
      .fields({ node: true, size: true })
      .exec((res) => {
        if (!this._draftCurrent(owner) || token !== this._thumbnailRenderToken) return;
        try {
          if (paintSavedThumbnail(res && res[0], draft)) return;
        } catch (_) { /* The platform canvas can become unavailable during layout. */ }
        this.setData({ thumbnailErrors: { ...this.data.thumbnailErrors, [draftId]: true } });
      });
  },

  // 点击草稿查看详情
  onItemTap(e) {
    if (Date.now() < (this._suppressTapUntil || 0)) return;
    const item = this._getDraftById(e.currentTarget.dataset.id);
    if (!item) return;
    navigation.open('/pages/draw/draw?draftId=' + encodeURIComponent(item.id));
  },

  // Legacy action handlers remain owner-bound for historical entry points.
  onContinueEdit(e) { this.onItemTap(e); },
  onSaveToBox(e) {
    if (this.data.savingDraft) return;
    this._draftCapacityRead = null;
    const item = this._getDraftById(e.currentTarget.dataset.id);
    if (!item) return;
    this.closeSwipe();
    const selectedDraft = { id: item.id, draftWriteToken: item.draftWriteToken || '' };
    this.setData({ showSaveModal: true, selectedDraft, patternName: item.name || '', boxCapacityWarning: '' });
  },
  onCloseSaveModal() {
    if (this.data.savingDraft) return;
    this._draftCapacityRead = null;
    this.setData({ showSaveModal: false, selectedDraft: null, patternName: '', boxCapacityWarning: '' });
  },
  onNameInput(e) { this.setData({ patternName: e.detail.value || '' }); },
  async onConfirmSaveToBox() {
    const owner = this._draftOwner, selectedDraft = this.data.selectedDraft;
    if (!this._draftCurrent(owner) || !selectedDraft || this.data.savingDraft) return;
    this._draftCapacityRead = null;
    this.setData({ savingDraft: true, boxCapacityWarning: '' });
    try {
      const result = await require('../../utils/trusted-box-save').save(this._draftApi(owner), owner,
        { type: 'DRAFT', id: String(selectedDraft.id), version: selectedDraft.draftWriteToken },
        String(this.data.patternName || '').trim() || generateDraftName(), wx, () => this._draftCurrent(owner));
      if (!this._draftCurrent(owner)) return;
      if (result.protocolSnapshotMatches === false) throw new Error('原请求图纸已保存，当前草稿尚未保存；请重新选择操作。');
      this.setData({ showSaveModal: false, selectedDraft: null, patternName: '', boxCapacityWarning: '' });
      wx.showToast({ title: '已保存到我的图纸', icon: 'success' });
      showCapacityFullIfNeeded(result, { type: 'box' });
      this.loadDrafts(true);
    } catch (err) {
      if (this._syncExpiredDraft(owner) || !this._draftCurrent(owner)) return;
      if (err && err.code === 'CAPACITY_FULL') this._showDraftBoxFull(owner, selectedDraft.id);
      else showRequestErrorToast(err, '保存未完成，请重试');
    }
    finally { if (this._draftCurrent(owner)) this.setData({ savingDraft: false }); }
  },
  _showDraftBoxFull(owner, draftId) {
    const read = this._draftCapacityRead = {};
    const current = () => read === this._draftCapacityRead && this._draftCurrent(owner)
      && this.data.showSaveModal && this.data.selectedDraft && this.data.selectedDraft.id === draftId;
    if (!current()) return;
    // The rejection is final even if this optional quota read fails or returns late.
    this.setData({ boxCapacityWarning: '图纸箱已满。本次未保存，原草稿仍在。' });
    this._draftApi(owner).get('/privilege/check/pattern-box').then(status => {
      if (!current() || !status) return;
      const { current: used, limit, canAdd } = status;
      if (!Number.isSafeInteger(used) || used < 0 || !Number.isSafeInteger(limit) || limit < 1) return;
      if (canAdd === false && used >= limit) {
        this.setData({ boxCapacityWarning: `图纸箱已满（${used}/${limit}）。本次未保存，原草稿仍在。` });
      } else if (canAdd === true && used < limit) {
        this.setData({ boxCapacityWarning: '已有空位。原草稿仍在，请再次点击保存。' });
      }
    }).catch(() => { if (this._draftCapacityRead === read) this._syncExpiredDraft(owner); });
  },
  onRename(e) {
    const owner = this._draftOwner, item = this._getDraftById(e.currentTarget.dataset.id);
    if (!item || this._draftDialog || this._draftMutating) return;
    this._draftDialog = true; this.closeSwipe();
    wx.showModal({ title: '修改草稿名称', editable: true, placeholderText: '输入新名称', content: item.name || '',
      success: async result => {
        if (!result.confirm || !this._draftCurrent(owner)) return;
        const name = String(result.content || '').trim();
        if (!name || name === item.name) return;
        const mutation = this._draftMutating = {};
        try {
          await this._draftApi(owner).put('/draft/rename', { id: item.id, name });
          if (this._draftCurrent(owner)) this.loadDrafts(true);
        } catch (_) { if (this._syncExpiredDraft(owner)) return; if (this._draftCurrent(owner)) wx.showToast({ title: '改名未完成，请重试', icon: 'none' }); }
        finally { if (this._draftMutating === mutation) this._draftMutating = null; }
      }, complete: () => { this._draftDialog = false; }
    });
  },
  onDeleteDraft(e) {
    const owner = this._draftOwner, item = this._getDraftById(e.currentTarget.dataset.id);
    if (!item || this._draftDialog || this._draftMutating) return;
    this._draftDialog = true; this.closeSwipe();
    wx.showModal({ title: '删除草稿', content: '确认删除这个草稿？删除后无法恢复。', confirmText: '删除',
      success: async result => {
        if (!result.confirm || !this._draftCurrent(owner)) return;
        const mutation = this._draftMutating = {};
        try {
          await this._draftApi(owner).delete('/draft/delete/' + encodeURIComponent(item.id));
          if (!this._draftCurrent(owner)) return;
          wx.showToast({ title: '草稿已删除', icon: 'success' });
          this.loadDraftRule(); this.loadDrafts(true);
        } catch (_) { if (this._syncExpiredDraft(owner)) return; if (this._draftCurrent(owner)) wx.showToast({ title: '删除未完成，请重试', icon: 'none' }); }
        finally { if (this._draftMutating === mutation) this._draftMutating = null; }
      }, complete: () => { this._draftDialog = false; }
    });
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
      // 搜索后重新渲染可见缩略图
      setTimeout(() => this.renderVisibleThumbnails(), 60);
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
    this.setData({ viewMode: nextMode, thumbnailErrors: {} }, () => {
      // 切换视图模式后重新渲染
      setTimeout(() => this.renderVisibleThumbnails(), 100);
    });
  },

  applyFilter() {
    const drafts = this.data.drafts || [];
    const kw = (this.data.keyword || '').trim().toLowerCase();
    if (!kw) {
      this.setData({ filteredDrafts: [...drafts] });
      return;
    }
    const filtered = drafts.filter(d => {
      const name = (d.name || '').toLowerCase();
      return name.includes(kw);
    });
    this.setData({ filteredDrafts: filtered });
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
      const next = this._pendingSwipeOffset;
      this.setData({
        swipeOffset: next
      });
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
});
