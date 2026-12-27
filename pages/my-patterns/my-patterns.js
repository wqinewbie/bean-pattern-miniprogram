const request = require('../../utils/request');
const storage = require('../../utils/storage');
const login = require('../../utils/login-trigger');
const navigation = require('../../utils/flow-navigation');
const library = require('../../utils/flow-library');
const { getDpr } = require('../../utils/canvas2d/core');
const { API_BASE_URL } = require('../../utils/config');
const session = () => storage.get(storage.KEYS.SESSION_ID, '');
const PAGE_SIZE = 20;
const MAX_FETCHES = 8;
const TASK_REFRESH_BATCH = 4;

function thumbnailSize(row, displayPixels) {
  const side = Math.max(row.width, row.height);
  // At this scale the card can show every bead, but the narrow cells of a
  // fixed 256px thumbnail can shrink below one screen pixel and disappear.
  if (side > 0 && side <= 256 && displayPixels >= side && displayPixels * Math.floor(256 / side) < 256) {
    return side * 2 * Math.ceil(128 / side);
  }
  return 256;
}

Page({
  data: {
    patterns: [], partialPatterns: [], filteredPatterns: [], keyword: '', filter: 'recent', viewMode: 'thumb',
    filters: [{ key: 'recent', label: '最近' }, { key: 'box', label: '已入箱' }, { key: 'favorite', label: '收藏' },
      { key: 'focus', label: '继续拼' }, { key: 'draft', label: '画板草稿' }],
    loading: false, loadingMore: false, hasMore: false, loadError: '', loggedIn: false, refreshAvailable: false, refreshing: false,
    thumbnailPixels: 0
  },
  onLoad() { this._refreshEpoch = 0; this._refreshWork = null; this._epoch = 0; this._pollGeneration = 0; this._rows = {}; this._sources = {}; this._displayRows = []; this._thumbnailUrls = {}; },
  onShow() {
    this._visible = true;
    const tab = this.getTabBar ? this.getTabBar() : this.selectComponent('#appTabBar');
    if (tab && tab.setSelected) tab.setSelected(1);
    this.loadPatterns(true);
  },
  onHide() {
    this._visible = false; ++this._epoch; ++this._refreshEpoch;
    this._refreshWork = null;
    if (!this._destroyed && this.data.refreshing) this.setData({ refreshing: false });
    clearTimeout(this._pollTimer); clearTimeout(this._thumbTimer);
  },
  onUnload() { this._destroyed = true; this.onHide(); this._rows = {}; this._sources = {}; },
  current(owner, epoch) { return !this._destroyed && this._visible && owner === session() && epoch === this._epoch; },
  _syncExpiredLibrary(owner) {
    if (owner && !this._destroyed && this._visible && owner === this._owner && !session()) { this.loadPatterns(true); return true; }
    return false;
  },
  async loadPatterns(reset = false) {
    if (!reset && (this._loadingEpoch === this._epoch || this.data.loading || this.data.loadingMore || !this.data.hasMore)) return;
    ++this._pollGeneration;
    clearTimeout(this._pollTimer);
    const owner = session();
    if (reset) {
      ++this._epoch;
      this._pollTaskQueue = [];
      this._taskRefreshFailed = false;
      this._pollUntil = Date.now() + 2 * 60 * 1000;
      this._sources = Object.fromEntries(Object.keys(library.SOURCES).map(k => [k, { page: 1, hasMore: true, rows: [], frontier: Infinity, error: false }]));
      this._displayRows = [];
      this.setData({ partialPatterns: [] });
      if (owner !== this._owner) {
        this._rows = {}; this._thumbnailUrls = {};
        this.setData({ patterns: [], filteredPatterns: [], keyword: '', filter: 'recent' });
      }
      this._owner = owner;
    }
    if (!owner) {
      this._sources = {}; this._rows = {}; this._displayRows = []; this._thumbnailUrls = {};
      this.setData({ patterns: [], partialPatterns: [], filteredPatterns: [], loading: false, loadingMore: false, hasMore: false, loggedIn: false, loadError: '' });
      return;
    }
    const epoch = this._epoch, valid = () => this.current(owner, epoch);
    this._loadingEpoch = epoch;
    const api = request.forOwner(owner, valid);
    const target = (reset ? 0 : this._displayRows.length) + PAGE_SIZE;
    // A reset clears the buffered list even for the same owner; keep its empty state hidden until loading finishes.
    this.setData({ loggedIn: true, loading: reset, loadingMore: !reset, loadError: '' });
    const failed = new Set();
    let fetched = 0;
    while (valid()) {
      this.publishRows(target);
      if (this._displayRows.length >= target || fetched >= MAX_FETCHES) break;
      const boundary = library.watermark(this._sources);
      const kinds = Object.keys(this._sources).filter(kind => {
        const source = this._sources[kind];
        return source.hasMore && source.frontier === boundary && !failed.has(kind);
      }).slice(0, MAX_FETCHES - fetched);
      if (!kinds.length) break;
      fetched += kinds.length;
      await Promise.all(kinds.map(async kind => {
        const source = this._sources[kind];
        try {
          const response = await api.get(library.SOURCES[kind], { page: source.page, pageSize: PAGE_SIZE });
          if (!valid()) return;
          const list = Array.isArray(response.list) ? response.list : [];
          if (!list.length && response.hasMore === true) throw Error('EMPTY_LIBRARY_PAGE');
          const unique = new Map(source.rows.map(row => [String(kind === 'TASK' ? row.taskId : row.id), row]));
          list.forEach(row => unique.set(String(kind === 'TASK' ? row.taskId : row.id), row));
          source.rows = [...unique.values()]; source.page++;
          source.hasMore = response.hasMore === true; source.error = false;
          source.frontier = source.hasMore ? Math.min(source.frontier, library.sortTime(kind, list[list.length - 1])) : -Infinity;
        } catch (_) { if (valid()) { source.error = true; failed.add(kind); } }
      }));
    }
    if (!valid()) {
      if (!this._destroyed && this._visible && owner === this._owner && !session()) return this.loadPatterns(true);
      return;
    }
    this.publishRows(target);
    this.setData({ loading: false, loadingMore: false });
    this._loadingEpoch = null;
    this.scheduleTaskRefresh(owner, epoch);
  },
  publishRows(target = Math.max(this._displayRows.length, (this.data.partialPatterns || []).length)) {
    const records = library.merge(Object.fromEntries(Object.entries(this._sources).map(([kind, s]) => [kind, s.rows])), API_BASE_URL);
    const canonical = new Map(records.flatMap(row => row.aliases.map(key => [key, row])));
    const shown = new Set(), displayed = [];
    this._displayRows.forEach(previous => {
      const next = canonical.get(previous.key);
      if (!next || shown.has(next.key)) return;
      displayed.push(Object.assign({}, next, { sortTime: previous.sortTime })); shown.add(next.key);
    });
    const tail = displayed[displayed.length - 1];
    const remaining = records.filter(row => !shown.has(row.key));
    // Offset endpoints can receive new records between reads. Hold a new head
    // for explicit refresh instead of inserting it into the displayed prefix.
    const afterTail = remaining.filter(row => !tail || library.compare(row, tail) >= 0);
    const boundary = library.watermark(this._sources);
    const safe = afterTail.filter(row => row.sortTime > boundary);
    const appended = safe.slice(0, Math.max(0, target - displayed.length));
    displayed.push(...appended);
    this._displayRows = displayed;
    // A failed first source leaves the complete ordering unknown. Keep the
    // ordered prefix conservative, but expose explicitly labeled known rows
    // so a failed optional source cannot hide the user's entire pattern box.
    const partial = !displayed.length && Object.values(this._sources).some(s => s.error)
      ? records.slice(0, target) : [];
    const visible = displayed.length ? displayed : partial;
    const previousRows = this._rows;
    const urls = {};
    for (const row of visible) {
      const previous = previousRows[row.key];
      if (previous && previous.coverFailureEpoch === this._epoch && previous.coverUrl === row.coverUrl) {
        row.coverFailureEpoch = this._epoch;
      }
      const url = this._thumbnailUrls[row.key];
      if (!previous || (!url && !previous.thumbnailFailures)
          || JSON.stringify(previous.grid) !== JSON.stringify(row.grid)) continue;
      if (url) {
        urls[row.key] = url;
        row.thumbnailVersion = previous.thumbnailVersion;
        row.thumbnailSize = previous.thumbnailSize;
      }
      if (previous.thumbnailFailureEpoch === this._epoch) {
        row.thumbnailFailureEpoch = this._epoch;
        row.thumbnailFailures = previous.thumbnailFailures;
      }
    }
    this._thumbnailUrls = urls;
    this._rows = Object.fromEntries(visible.map(row => [row.key, row]));
    const patterns = displayed.map(({ grid, ...row }) => row);
    const partialPatterns = partial.map(({ grid, ...row }) => row);
    this.setData({ patterns, partialPatterns, hasMore: Object.values(this._sources).some(s => s.hasMore) || afterTail.length > appended.length,
      refreshAvailable: afterTail.length < remaining.length,
      loadError: Object.values(this._sources).some(s => s.error) ? '部分记录未加载，点此重试' : '' });
    this.applyFilter();
  },
  applyFilter() {
    const filteredPatterns = library.filter(this.data.patterns.length ? this.data.patterns : this.data.partialPatterns || [], this.data.filter, this.data.keyword)
      .map(row => {
        const full = this._rows[row.key];
        if (full && this.data.thumbnailPixels && full.thumbnailSize
            && full.thumbnailSize !== thumbnailSize(full, this.data.thumbnailPixels)) delete this._thumbnailUrls[row.key];
        return Object.assign({}, row, { thumbnailUrl: this._thumbnailUrls[row.key] || '',
          coverFailed: !!(full && !full.hasGrid && full.coverUrl && full.coverFailureEpoch === this._epoch),
          thumbnailEpoch: this._epoch, thumbnailVersion: full && full.thumbnailVersion || 0 });
      });
    this.setData({ filteredPatterns }, () => this.renderThumbnails());
  },
  scheduleTaskRefresh(owner, epoch) {
    clearTimeout(this._pollTimer);
    const generation = this._pollGeneration = (this._pollGeneration || 0) + 1;
    const current = () => this.current(owner, epoch) && generation === this._pollGeneration;
    const pending = [...new Set(this.data.patterns.filter(row => row.needsRefresh && row.taskId).map(row => row.taskId))];
    if (!current() || !pending.length || Date.now() >= this._pollUntil) return;
    const queue = (this._pollTaskQueue || []).filter(id => pending.includes(id));
    this._pollTaskQueue = queue.concat(pending.filter(id => !queue.includes(id)));
    this._pollTimer = setTimeout(async () => {
      if (!current()) return;
      // Refresh displayed IDs, including older pages. Rotate a small batch so
      // long-running tasks cannot starve later records or flood the service.
      const ids = this._pollTaskQueue.splice(0, TASK_REFRESH_BATCH);
      this._pollTaskQueue.push(...ids);
      const api = request.forOwner(owner, current);
      const results = await Promise.all(ids.map(async id => {
        try {
          const task = await api.get('/ai/task/' + encodeURIComponent(id));
          if (!task || String(task.taskId) !== id) throw Error('TASK_REFRESH_MISMATCH');
          return task;
        } catch (_) { return null; }
      }));
      if (!this._destroyed && this._visible && owner === this._owner && !session()) { this.loadPatterns(true); return; }
      if (!current()) return;
      const source = this._sources.TASK;
      const updated = new Map(results.filter(Boolean).map(task => [String(task.taskId), task]));
      source.rows = source.rows.map(row => updated.get(String(row.taskId)) || row);
      // Keep page/frontier/error and displayed ordering from the list reads.
      this._taskRefreshFailed = results.some(task => !task);
      this.publishRows();
      if (this._taskRefreshFailed) this.setData({ loadError: '部分任务状态暂未更新，点此重试' });
      this.scheduleTaskRefresh(owner, epoch);
    }, 5000);
  },
  onLogin() { login.showLogin(() => { if (this._visible && !this._destroyed) this.loadPatterns(true); }); },
  onCreate() { navigation.open('/pages/convert/convert'); },
  onOpenBoard() { navigation.open('/pages/draw/draw'); },
  onFilter(e) { this.setData({ filter: e.currentTarget.dataset.filter }); this.applyFilter(); },
  onSearchInput(e) { this.setData({ keyword: e.detail.value || '' }); this.applyFilter(); },
  onClearSearch() { this.setData({ keyword: '' }); this.applyFilter(); },
  onToggleViewMode() {
    this.setData({ viewMode: this.data.viewMode === 'thumb' ? 'list' : 'thumb', thumbnailPixels: 0 }, () => this.applyFilter());
  },
  onResize() {
    this._thumbLayout = null;
    this.setData({ thumbnailPixels: 0 }, () => this.measureThumbnail());
  },
  measureThumbnail() {
    if (!this._visible || this.data.thumbnailPixels || !this.data.filteredPatterns.length
        || typeof wx.createSelectorQuery !== 'function') return;
    const measurement = this._thumbLayout = {};
    const view = this.data.viewMode;
    wx.createSelectorQuery().in(this).select('.library-thumb').boundingClientRect(rect => {
      if (!rect || this._thumbLayout !== measurement || this.data.viewMode !== view || !this._visible) return;
      const pixels = Math.floor(Math.min(rect.width, rect.height) * getDpr());
      if (pixels > 0) this.setData({ thumbnailPixels: pixels }, () => {
        if (this._visible && this._thumbLayout === measurement) this.applyFilter();
      });
    }).exec();
  },
  onRetry() { return this.loadPatterns(this._taskRefreshFailed || this.data.hasMore !== true); },
  onReachBottom() { return this.loadPatterns(false); },
  onPullDownRefresh() {
    if (this._refreshWork) return this._refreshWork;
    const refreshEpoch = ++this._refreshEpoch;
    this.setData({ refreshing: true });
    const work = this.loadPatterns(true).finally(() => {
      if (this._refreshEpoch !== refreshEpoch) return;
      this._refreshWork = null;
      if (!this._destroyed) this.setData({ refreshing: false });
      wx.stopPullDownRefresh();
    });
    this._refreshWork = work;
    return work;
  },
  item(e) { return this._owner === session() ? this._rows[e.currentTarget.dataset.key] : null; },
  currentThumbnail(e) {
    const { key, src, epoch, version } = e.currentTarget.dataset;
    const full = this._rows[key];
    if (!full || !this.current(this._owner, Number(epoch)) || !src || this._thumbnailUrls[key] !== src
        || (full.thumbnailVersion || 0) !== Number(version)) return null;
    return full;
  },
  onCoverError(e) {
    const { key, src, epoch } = e.currentTarget.dataset;
    const full = this._rows[key];
    if (!full || !src || full.coverUrl !== src || full.hasGrid || full.coverFailureEpoch === this._epoch
        || !this.current(this._owner, Number(epoch))) return;
    full.coverFailureEpoch = this._epoch;
    this.applyFilter();
  },
  onThumbnailLoad(e) {
    const full = this.currentThumbnail(e);
    if (full) full.thumbnailFailures = 0;
  },
  onThumbnailError(e) {
    const full = this.currentThumbnail(e);
    if (!full) return;
    full.thumbnailFailures = (full.thumbnailFailureEpoch === this._epoch ? full.thumbnailFailures : 0) + 1;
    full.thumbnailFailureEpoch = this._epoch;
    delete this._thumbnailUrls[full.key];
    this.applyFilter();
  },
  onItemTap(e) {
    const row = this.item(e); if (!row) return;
    if (row.kind === 'DRAFT') navigation.open('/pages/draw/draw?draftId=' + encodeURIComponent(row.id));
    else if (row.kind === 'HISTORY' && row.boxId && !row.ai) navigation.open('/pages/preview/preview?historyId=' + encodeURIComponent(row.id) + '&sourceType=HISTORY');
    else if (row.boxId) navigation.open('/pages/' + (this.data.filter === 'focus' ? 'focus-mode/focus-mode' : 'preview/preview') + '?boxId=' + encodeURIComponent(row.boxId));
    else if (row.kind === 'TASK' || row.ai && row.taskId) navigation.open('/pages/' + (row.running || row.failed ? 'generating/generating' : 'ai-result/ai-result') + '?taskId=' + encodeURIComponent(row.taskId));
    else navigation.open('/pages/preview/preview?historyId=' + encodeURIComponent(row.id) + '&sourceType=HISTORY');
  },
  onMore(e) {
    const row = this.item(e); if (!row) return;
    if (row.kind === 'TASK' && (!row.historyId || row.running)) { this.onItemTap(e); return; }
    const owner = session(), epoch = this._epoch;
    const actions = row.kind === 'BOX' ? [row.favorite ? '取消收藏' : '收藏', '改名', '删除']
      : row.kind === 'DRAFT' ? ['改名', '删除'] : ['查看结果', '删除'];
    wx.showActionSheet({ itemList: actions, success: result => {
      if (!this.current(owner, epoch)) return;
      const action = actions[result.tapIndex];
      if (action === '改名') this.rename(row, owner, epoch);
      else if (action === '删除') this.remove(row, owner, epoch);
      else if (action === '查看结果') this.onItemTap(e);
      else this.favorite(row, owner, epoch);
    } });
  },
  async favorite(row, owner, epoch) {
    try {
      await request.forOwner(owner, () => this.current(owner, epoch)).put('/box/favorite', { boxId: row.id, isFavorite: !row.favorite });
      if (this.current(owner, epoch)) {
        const source = this._sources.BOX;
        source.rows = source.rows.map(item => String(item.id) === row.id ? Object.assign({}, item, { isFavorite: !row.favorite }) : item);
        this.publishRows();
      }
    } catch (_) { if (this._syncExpiredLibrary(owner)) return; if (this.current(owner, epoch)) wx.showToast({ title: '收藏未完成，请重试', icon: 'none' }); }
  },
  rename(row, owner, epoch) {
    // Old history records have no rename endpoint; save first through their result page.
    if (row.kind === 'HISTORY') { wx.showToast({ title: '打开结果并保存后可改名', icon: 'none' }); return; }
    wx.showModal({ title: '修改名称', editable: true, placeholderText: row.name, success: async result => {
      if (!result.confirm || !this.current(owner, epoch)) return;
      const name = String(result.content || '').trim();
      if (!name) return;
      try {
        await request.forOwner(owner, () => this.current(owner, epoch)).put('/' + row.kind.toLowerCase() + '/rename', { id: row.id, name });
        if (this.current(owner, epoch)) this.loadPatterns(true);
      } catch (_) { if (this._syncExpiredLibrary(owner)) return; if (this.current(owner, epoch)) wx.showToast({ title: '改名失败，请重试', icon: 'none' }); }
    } });
  },
  remove(row, owner, epoch) {
    wx.showModal({ title: '删除这条记录？', content: '仅删除当前记录，其他独立版本会保留。', confirmText: '删除', success: async result => {
      if (!result.confirm || !this.current(owner, epoch)) return;
      try {
        const kind = row.kind === 'TASK' ? 'history' : row.kind.toLowerCase();
        const id = row.kind === 'TASK' ? row.historyId : row.id;
        if (!id || row.running) return;
        await request.forOwner(owner, () => this.current(owner, epoch)).delete('/' + kind + '/delete/' + encodeURIComponent(id));
        if (this.current(owner, epoch)) this.loadPatterns(true);
      } catch (_) { if (this._syncExpiredLibrary(owner)) return; if (this.current(owner, epoch)) wx.showToast({ title: '删除失败，请重试', icon: 'none' }); }
    } });
  },
  renderThumbnails() {
    this.measureThumbnail();
    clearTimeout(this._thumbTimer);
    const { exportCanvasToTempFilePath } = require('../../utils/canvas2d/export');
    const owner = this._owner, epoch = this._epoch;
    const generation = this._thumbGeneration = (this._thumbGeneration || 0) + 1;
    const current = () => this.current(owner, epoch) && generation === this._thumbGeneration;
    let index = 0;
    const rows = this.data.filteredPatterns.filter(row => row.hasGrid && !row.thumbnailUrl);
    const batch = () => {
      if (!current()) return;
      rows.slice(index, index + 4).forEach(row => {
        this.createSelectorQuery().select('#thumb_' + row.canvasId).fields({ node: true, size: true }).exec(async result => {
          if (!current()) return;
          const field = result && result[0], full = this._rows[row.key];
          if (!field || !field.node || !full || !full.grid.length) return;
          if (full.thumbnailFailureEpoch === epoch && full.thumbnailFailures >= 2) return;
          const canvas = field.node;
          const longest = Math.max(full.width, full.height);
          const size = thumbnailSize(full, this.data.thumbnailPixels);
          let context;
          try {
            context = canvas.getContext('2d');
            if (!context) return;
            canvas.width = size;
            canvas.height = size;
          } catch (_) {
            // Keep the card openable if its offscreen canvas is unavailable.
            return;
          }
          context.fillStyle = '#FFFDF7'; context.fillRect(0, 0, size, size);
          const scale = size / longest;
          const dx = (size - full.width * scale) / 2, dy = (size - full.height * scale) / 2;
          full.grid.forEach((line, y) => line.forEach((cell, x) => {
            if (!cell || cell.isTransparent || cell.transparent || cell.isExternal || cell.id === 0 || cell.id === '0') return;
            const hex = typeof cell === 'string' ? cell : cell.hex;
            const color = /^#[0-9a-f]{6}$/i.test(hex || '') ? hex : ['r', 'g', 'b'].every(k => Number.isFinite(cell[k])) ? 'rgb(' + cell.r + ',' + cell.g + ',' + cell.b + ')' : '';
            if (!color) return;
            // Shared edges also preserve transparent gaps in oversized legacy grids.
            const left = Math.round(dx + x * scale), top = Math.round(dy + y * scale);
            const right = Math.round(dx + (x + 1) * scale), bottom = Math.round(dy + (y + 1) * scale);
            context.fillStyle = color; context.fillRect(left, top, right - left, bottom - top);
          }));
          // Static library covers must participate in normal scrolling and tab
          // layering. The drawing canvas stays outside the visible viewport.
          try {
            const path = await exportCanvasToTempFilePath(canvas,
              { width: size, height: size, fileType: 'png', maxRetry: 0, timeout: 2000 }, this);
            if (!current() || this._rows[row.key] !== full) return;
            if (this.data.thumbnailPixels && size !== thumbnailSize(full, this.data.thumbnailPixels)) return;
            if (!path) throw Error('EMPTY_THUMBNAIL_PATH');
            this._thumbnailUrls[row.key] = path;
            full.thumbnailSize = size;
            full.thumbnailVersion = generation;
            const position = this.data.filteredPatterns.findIndex(item => item.key === row.key);
            if (position >= 0) {
              const prefix = 'filteredPatterns[' + position + ']';
              this.setData({ [prefix + '.thumbnailUrl']: path, [prefix + '.thumbnailVersion']: generation });
            }
          } catch (_) {
            if (current() && this._rows[row.key] === full && full.thumbnailFailureEpoch === epoch) {
              full.thumbnailFailures = 2;
            }
          }
        });
      });
      index += 4;
      if (index < rows.length) this._thumbTimer = setTimeout(batch, 16);
    };
    this._thumbTimer = setTimeout(batch, 30);
  }
});
