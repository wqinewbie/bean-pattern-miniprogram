const { prepareKit, rowsFor, copyText, SMALL_COUNT } = require('./model');

Component({
  properties: {
    colors: { type: Array, value: [] },
    total: { type: Number, value: 0 },
    brand: { type: String, value: '' },
    startOpen: { type: Boolean, value: false }
  },
  data: {
    expanded: false, valid: false, rows: [], colorCount: 0, smallCount: 0, checkedCount: 0,
    sort: 'count', smallOnly: false, limit: SMALL_COUNT, copyState: ''
  },
  lifetimes: {
    attached() {
      this._attached = true;
      this._resetKit(this.data.startOpen);
    },
    detached() {
      this._attached = false;
      this._kit = null;
      clearTimeout(this._copyTimer);
      this._copy = null;
    }
  },
  observers: {
    'colors, total, brand'() {
      if (this._attached) this._resetKit(this.data.expanded);
    }
  },
  methods: {
    _resetKit(expanded) {
      const { colors, total, brand } = this.data;
      const kit = prepareKit(colors, total, brand);
      this._kit = kit;
      clearTimeout(this._copyTimer);
      this._copy = null;
      this._checked = new Set();
      this.setData({ valid: !!kit, expanded, checkedCount: 0, smallOnly: false, copyState: '',
        colorCount: kit ? kit.items.length : 0, smallCount: kit ? kit.smallCount : 0,
        rows: kit && expanded ? rowsFor(kit, this.data.sort, false, this._checked) : [] });
    },
    toggleOpen() {
      if (!this._kit) return;
      const expanded = !this.data.expanded;
      this.setData({ expanded, rows: expanded ? rowsFor(this._kit, this.data.sort, this.data.smallOnly, this._checked) : [] });
    },
    changeView(e) {
      if (!this._kit) return;
      const action = e.currentTarget.dataset.action;
      const sort = action === 'code' || action === 'count' ? action : this.data.sort;
      const smallOnly = action === 'small' ? !this.data.smallOnly : this.data.smallOnly;
      this.setData({ sort, smallOnly, rows: rowsFor(this._kit, sort, smallOnly, this._checked) });
    },
    toggleReady(e) {
      const position = Number(e.currentTarget.dataset.position);
      const row = this.data.rows[position];
      if (!row || row.index !== Number(e.currentTarget.dataset.index)) return;
      const checked = !this._checked.has(row.index);
      if (checked) this._checked.add(row.index);
      else this._checked.delete(row.index);
      this.setData({ ['rows[' + position + '].checked']: checked, checkedCount: this._checked.size });
    },
    copyAll() {
      if (!this._kit || this._copy) return;
      const flight = {};
      this._copy = flight;
      this.setData({ copyState: '' });
      const finish = copyState => {
        if (flight !== this._copy || !this._attached) return;
        clearTimeout(this._copyTimer);
        this._copy = null;
        this.setData({ copyState });
      };
      const fail = () => finish('未能复制，请重试或截屏保留清单。');
      this._copyTimer = setTimeout(() => finish('未收到复制结果，请检查剪贴板或重试。'), 10000);
      try {
        wx.setClipboardData({ data: copyText(this._kit), success: () => finish('已复制全部色号和用量'), fail });
      } catch (_) { fail(); }
    }
  }
});
