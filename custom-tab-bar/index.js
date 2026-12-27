Component({
  data: {
    selected: 0,
    leaving: -1,
    transitioning: false,
    hidden: false,
    loginHidden: false,
  },

  lifetimes: {
    attached() {
      this.syncSelectedByRoute();
    }
  },

  pageLifetimes: {
    show() {
      this.syncSelectedByRoute();
    }
  },

  methods: {
    getRoute() {
      const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
      const currentPage = pages.length ? pages[pages.length - 1] : null;
      return currentPage && currentPage.route ? currentPage.route : '';
    },

    routeToIndex(route) {
      const map = {
        'pages/index/index': 0,
        'pages/convert/convert': 0,
        'pages/ai-generate/ai-generate': 0,
        'pages/profile/profile': 2,
        'pages/history/history': 1,
        'pages/my-patterns/my-patterns': 1,
      };
      return Object.prototype.hasOwnProperty.call(map, route) ? map[route] : 0;
    },

    getSelectedByRoute() {
      return this.routeToIndex(this.getRoute());
    },

    setSelected(index) {
      if (typeof index !== 'number' || index < 0) return;
      this.setData({
        selected: index,
        leaving: -1,
        transitioning: false,
      });
    },

    setHidden(hidden) {
      this.setData({ hidden: !!hidden });
    },

    setLoginHidden(hidden, modal) {
      if (!this._loginModals) this._loginModals = new Set();
      if (hidden) this._loginModals.add(modal);
      else this._loginModals.delete(modal);
      this.setData({ loginHidden: this._loginModals.size > 0 });
    },

    syncSelectedByRoute() {
      const selected = this.getSelectedByRoute();
      this.setData({
        selected,
        leaving: -1,
        transitioning: false,
      });
    },

    onTab(e) {
      const index = parseInt(e.currentTarget.dataset.index, 10);
      const url = e.currentTarget.dataset.url;
      const selected = this.getSelectedByRoute();

      if (Number.isNaN(index) || !url) return;
      if (this.data.transitioning || this.data.hidden || this.data.loginHidden) return;
      if (index === selected) {
        this.syncSelectedByRoute();
        return;
      }

      this.setData({ transitioning: true });
      // Commit after the current UI event: a login modal may open from the
      // same gesture. Recheck ownership before navigating behind it.
      setTimeout(() => {
        if (this.data.hidden || this.data.loginHidden) {
          this.setData({ leaving: -1, transitioning: false });
          return;
        }
        wx.switchTab({
          url,
          success: () => this.setData({ selected: index, leaving: -1, transitioning: false }),
          fail: () => {
            this.setData({ selected, leaving: -1, transitioning: false });
            wx.showToast({ title: '页面暂未打开，请重试', icon: 'none' });
          }
        });
      }, 0);
    }
  }
});
