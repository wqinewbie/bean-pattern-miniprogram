const request = require('../../utils/request');
const vipApi = require('../../utils/vip-api');
const storage = require('../../utils/storage');
const { getSafeAreaLayout } = require('../../utils/safe-area');
const analytics = require('../../utils/analytics');
const credits = require('../../utils/style-credits');
const aiPassStore = require('../../utils/ai-pass-store');

Page({
  ...aiPassStore,
  data: {
    statusBarHeight: 44,
    vipTab: 'credits',
    showCatalog: false, loggedIn: false,
    creditWallet: null, creditPackages: [], creditUnitName: '金币', creditsPerYuan: null,
    creditLoading: false, creditError: '', walletError: '', paymentEnabled: false,
    aiPassPack: null, aiPassOrders: [], aiPassHasMore: false, aiPassCreationBlocked: true, aiPassLoading: false, aiPassBusy: false, aiPassMessage: '', aiPassReadError: '',

    // 会员状态
    isVip: false,
    vipExpireAt: null,
    aiQuota: 0,

    // 会员卡套餐（从后端获取）
    selectedVipId: null,
    vipPackages: [],
    vipPackagesLoading: false,

    // 次卡套餐（从后端获取）
    selectedCardId: null,
    cardPackages: [],
    cardPackagesLoading: false,

    // 优惠券
    selectedCouponId: null,
    availableCoupons: [],
    couponsLoading: false,
    selectedCouponIndex: 0,
    couponRange: ['不使用优惠券'],
    couponOptionsSelect: [{ text: '不使用优惠券', value: 0 }],
    selectedCouponDescription: '不使用优惠券',

    // 订单列表
    orders: [],
    ordersLoading: false,
    ordersPage: 1,
    ordersHasMore: true,
    ordersLoaded: false, ordersError: '',

    // 权益对比（从后端获取）
    privileges: [],
    privilegesLoading: false,

    // 临时 Beta 支付保持关闭
    isPaying: false,

    // 当前选中套餐价格
    currentPrice: 0,
    originalPrice: 0,
    discountedPrice: 0,
    selectedCardHasVipPrice: false,
  },

  noop() {},
  onToggleCatalog() { this.setData({ showCatalog: !this.data.showCatalog }); },
  onAccountLogin() { require('../../utils/login-trigger').showLogin(() => this.onShow()); },

  onLoad(options) {
    this.calcSafeAreas();
    // Old membership/card deep links now land on the unified credit catalog.
    this.setData({ vipTab: options && options.tab === 'orders' ? 'orders' : 'credits' });
  },

  onShow() {
    this._creditVisible = true;
    const owner = this.creditOwner();
    this.setData({ loggedIn: !!owner, aiPassBusy: !!this._aiPassAction });
    if (owner !== this._creditOwner) {
      this._creditOwner = owner;
      this.setData({ aiPassPack: null, aiPassOrders: [], aiPassHasMore: false, aiPassCreationBlocked: true, aiPassMessage: '', aiPassReadError: '' });
      this._ordersEpoch = (this._ordersEpoch || 0) + 1;
      this.setData({ creditWallet: null, creditPackages: [], orders: [], ordersLoading: false, ordersLoaded: false, ordersError: '', walletError: '', creditError: '' });
    }
    analytics.track('recharge_center_view', {
      source: 'vip_page',
      is_vip: this.data.isVip
    });
    this.loadCreditCenter();
    this.loadAiPassStore();

    if (this.data.vipTab === 'orders') {
      this.loadOrders(true);
    }
  },

  creditOwner() { return storage.get(storage.KEYS.SESSION_ID, ''); },
  onHide() { this._creditVisible = false; this._creditEpoch = (this._creditEpoch || 0) + 1; this._ordersEpoch = (this._ordersEpoch || 0) + 1; this._aiPassLoad = (this._aiPassLoad || 0) + 1; this.setData({ creditLoading: false, ordersLoading: false, aiPassLoading: false }); },
  onUnload() { this.onHide(); },
  async loadCreditCenter() {
    const owner = this.creditOwner();
    const epoch = (this._creditEpoch || 0) + 1;
    this._creditEpoch = epoch;
    if (!owner) { this.setData({ creditWallet: null, creditPackages: [], creditError: '请登录后查看积分和套餐', creditLoading: false }); return; }
    this.setData({ creditLoading: true, creditError: '', walletError: '' });
    const results = await Promise.allSettled([vipApi.getCreditWallet(), vipApi.getCreditPackages()]);
    if (!this._creditVisible || owner !== this.creditOwner() || epoch !== this._creditEpoch) return;
    try {
      if (results[0].status !== 'fulfilled') throw new Error('余额暂未读取，请刷新');
      this.setData({ creditWallet: credits.normalizeWallet(results[0].value) });
    } catch (_) { this.setData({ creditWallet: null, walletError: '余额暂未读取，请刷新' }); }
    try {
      if (results[1].status !== 'fulfilled') throw new Error('积分套餐暂未读取，请刷新');
      const catalog = credits.normalizePackages(results[1].value);
      this.setData({ creditPackages: catalog.packages, creditUnitName: catalog.unitName, creditsPerYuan: catalog.creditsPerYuan, paymentEnabled: false });
    } catch (_) { this.setData({ creditPackages: [], creditError: '积分套餐暂未读取，请刷新' }); }
    this.setData({ creditLoading: false });
  },

  calcSafeAreas() {
    try {
      const layout = getSafeAreaLayout();
      this.setData({ statusBarHeight: layout.statusBarHeight || 44 });
    } catch (e) {
      const windowInfo = wx.getWindowInfo ? wx.getWindowInfo() : {};
      const appBaseInfo = wx.getAppBaseInfo ? wx.getAppBaseInfo() : {};
      this.setData({ statusBarHeight: windowInfo.statusBarHeight || appBaseInfo.statusBarHeight || 44 });
    }
  },

  /**
   * 加载用户会员信息
   */
  loadVipInfo() {
    vipApi.getVipInfo()
      .then((data) => {
        const isVip = data.isVip || data.vip || data.vipLevel > 0 || false;
        const vipExpireAt = data.vipExpireAt || null;
        const aiQuota = data.aiQuota || 0;

        this.setData({ isVip, vipExpireAt, aiQuota });

        // 更新本地缓存
        if (vipExpireAt) {
          storage.set(storage.KEYS.VIP_EXPIRE, vipExpireAt);
        }

        // 根据当前tab加载对应数据
        if (this.data.vipTab === 'vip') {
          this.loadVipPackages();
          this.loadPrivileges();
          this.loadAvailableCoupons('VIP');
        } else if (this.data.vipTab === 'cards') {
          this.loadCardPackages();
          this.loadAvailableCoupons('CARD');
        }
      })
      .catch((err) => {
        console.error('加载会员信息失败', err);
        wx.showToast({ title: '加载失败，请重试', icon: 'none' });
      });
  },

  /**
   * 加载会员套餐列表
   */
  loadVipPackages() {
    if (this.data.vipPackagesLoading) return;

    this.setData({ vipPackagesLoading: true });

    vipApi.getVipPackages()
      .then((data) => {
        const packages = data || [];

        // 转换数据格式以适配现有UI
        const vipPackages = packages.map(pkg => {
          const remainingPurchaseCount = pkg.remainingPurchaseCount ?? pkg.remainingBuyCount ?? pkg.purchaseRemaining ?? null;
          return {
            id: pkg.packageCode,
            code: pkg.packageCode,
            name: pkg.packageName,
            price: pkg.price,
            originalPrice: pkg.originalPrice,
            tag: pkg.tag || '',
            durationDays: pkg.durationDays,
            aiQuotaGift: pkg.aiQuotaGift,
            remainingPurchaseCount,
            soldOut: remainingPurchaseCount !== null && remainingPurchaseCount <= 0,
          };
        });

        // 默认选中第一个可购买套餐
        const defaultVip = vipPackages.find(p => !p.soldOut) || null;
        const selectedVipId = defaultVip ? defaultVip.id : null;
        const currentPrice = defaultVip ? defaultVip.price : 0;

        this.setData({
          vipPackages,
          selectedVipId,
          currentPrice,
          vipPackagesLoading: false
        });
      })
      .catch((err) => {
        console.error('加载会员套餐失败', err);
        this.setData({ vipPackagesLoading: false });
        wx.showToast({ title: '加载套餐失败', icon: 'none' });
      });
  },

  /**
   * 加载次卡套餐列表
   */
  loadCardPackages() {
    if (this.data.cardPackagesLoading) return;

    this.setData({ cardPackagesLoading: true });

    vipApi.getCardPackages()
      .then((data) => {
        const packages = data || [];

        // 转换数据格式以适配现有UI
        const cardPackages = packages.map(pkg => {
          const remainingPurchaseCount = pkg.remainingPurchaseCount ?? pkg.remainingBuyCount ?? pkg.purchaseRemaining ?? null;
          return {
            id: pkg.packageCode,
            code: pkg.packageCode,
            name: pkg.packageName,
            count: pkg.aiQuota,
            price: pkg.price,
            originalPrice: pkg.originalPrice,
            isVipPrice: pkg.vipPrice,
            tag: pkg.tag || '',
            remainingPurchaseCount,
            soldOut: remainingPurchaseCount !== null && remainingPurchaseCount <= 0,
          };
        });

        // 默认选中第一个可购买套餐
        const defaultCard = cardPackages.find(p => !p.soldOut) || null;
        const selectedCardId = defaultCard ? defaultCard.id : null;
        const currentPrice = defaultCard ? (this.data.isVip && defaultCard.isVipPrice ? defaultCard.isVipPrice : defaultCard.price) : 0;

        const selectedCardHasVipPrice = this.data.isVip && !!(defaultCard && defaultCard.isVipPrice);

        this.setData({
          cardPackages,
          selectedCardId,
          currentPrice,
          selectedCardHasVipPrice,
          cardPackagesLoading: false
        });
      })
      .catch((err) => {
        console.error('加载次卡套餐失败', err);
        this.setData({ cardPackagesLoading: false });
        wx.showToast({ title: '加载套餐失败', icon: 'none' });
      });
  },

  /**
   * 加载可用优惠券
   */
  loadAvailableCoupons(category) {
    if (this.data.couponsLoading) return;

    this.setData({ couponsLoading: true });

    const url = category ? `/gift/coupons/${category.toLowerCase()}` : '/gift/coupons/all';

    request.get(url)
      .then((data) => {
        const coupons = Array.isArray(data) ? data : [];

        // 格式化优惠券数据
        // 后端 value 为百分比（如九折为 90），recalculatePrice 按 value/100 计算
        const formattedCoupons = coupons.map(coupon => {
          const rawValue = coupon.value || 0;
          const discountName = rawValue > 10 ? (rawValue / 10) + '' : rawValue + '';
          return {
            id: coupon.id,
            name: coupon.giftName,
            value: rawValue,
            expireAt: coupon.expireAt,
            description: discountName + '优惠券',
          };
        });

        const couponRange = ['不使用优惠券'].concat(
          formattedCoupons.map(c => c.description)
        );

        // 预计算当前选中优惠券的描述
        let selectedCouponDescription = '不使用优惠券';
        let selectedCouponIndex = 0;
        if (this.data.selectedCouponId) {
          const foundIndex = formattedCoupons.findIndex(c => c.id === this.data.selectedCouponId);
          const found = formattedCoupons[foundIndex];
          if (found) {
            selectedCouponDescription = found.description;
            selectedCouponIndex = foundIndex + 1;
          }
        }

        this.setData({
          availableCoupons: formattedCoupons,
          couponRange,
          selectedCouponIndex,
          selectedCouponDescription,
          couponsLoading: false
        });
        this._updateCouponOptionsSelect();

        // 重新计算价格（如果已选中优惠券）
        this.recalculatePrice();
      })
      .catch((err) => {
        console.error('加载优惠券失败', err);
        this.setData({ couponsLoading: false });
      });
  },

  /**
   * 加载权益对比
   */
  loadPrivileges() {
    if (this.data.privilegesLoading) return;

    this.setData({ privilegesLoading: true });

    vipApi.getPrivileges()
      .then((data) => {
        const privileges = data || [];

        // 转换数据格式以适配现有UI
        const formattedPrivileges = privileges.map(priv => ({
          name: priv.configName,
          normal: this.formatPrivilegeValue(priv.freeValue, priv.valueType),
          vip: this.formatPrivilegeValue(priv.vipValue, priv.valueType),
        }));

        this.setData({
          privileges: formattedPrivileges,
          privilegesLoading: false
        });
      })
      .catch((err) => {
        console.error('加载权益对比失败', err);
        this.setData({ privilegesLoading: false });
      });
  },

  /**
   * 格式化权益值，避免小程序页面直接展示 true / false
   */
  formatPrivilegeValue(value, valueType) {
    const normalized = String(value).toLowerCase();
    if (valueType === 'boolean' || normalized === 'true' || normalized === 'false') {
      return normalized === 'true' ? '' : '';
    }
    return value;
  },

  /**
   * 加载订单列表
   */
  loadOrders(refresh = false) {
    if (this.data.ordersLoading) return;

    // 如果是刷新，重置页码
    if (refresh) {
      this.setData({ ordersPage: 1, orders: [], ordersHasMore: true });
    }

    if (!refresh && !this.data.ordersHasMore) {
      return;
    }

    const owner = this.creditOwner();
    if (!owner) { this.setData({ orders: [], ordersLoading: false, ordersLoaded: false, ordersError: '请登录后查看订单' }); return; }
    const epoch = (this._ordersEpoch || 0) + 1;
    this._ordersEpoch = epoch;
    this.setData({ ordersLoading: true, ordersError: '' });

    vipApi.getOrderList({
      page: this.data.ordersPage,
      pageSize: 20
    })
      .then((data) => {
        if (!this._creditVisible || owner !== this.creditOwner() || epoch !== this._ordersEpoch) return;
        const newOrders = Array.isArray(data) ? data : (data.list || []);
        const hasMore = Array.isArray(data) ? newOrders.length >= 20 : !!data.hasMore;

        // 转换数据格式
        const formattedOrders = newOrders.map(order => ({
          id: order.id,
          orderNo: order.orderNo,
          type: this.getOrderTypeText(order.productType),
          detail: order.productName || order.planName || order.packageCode,
          validity: this.getOrderValidity(order),
          time: order.createdAt,
          amount: order.amount,
          status: this.getOrderStatusText(order.status, order.deliverStatus),
          statusCode: order.status,
          deliverStatus: order.deliverStatus,
        }));

        this.setData({
          orders: refresh ? formattedOrders : [...this.data.orders, ...formattedOrders],
          ordersPage: this.data.ordersPage + 1,
          ordersHasMore: hasMore,
          ordersLoading: false, ordersLoaded: true
        });
      })
      .catch((err) => {
        if (!this._creditVisible || owner !== this.creditOwner() || epoch !== this._ordersEpoch) return;
        this.setData({ ordersLoading: false, ordersError: '订单暂未读取，请刷新' });
        wx.showToast({ title: '加载订单失败', icon: 'none' });
      });
  },

  /**
   * 获取订单类型文本
   */
  getOrderTypeText(productType) {
    const typeMap = {
      'vip': '会员卡',
      'card': '次卡',
      'gift': '赠送',
    };
    return typeMap[productType] || '其他';
  },

  /**
   * 获取订单有效期文本
   */
  getOrderValidity(order) {
    if (order.validityStart && order.validityEnd) {
      return `${order.validityStart} - ${order.validityEnd}`;
    }
    return '未提供有效期';
  },

  /**
   * 获取订单状态文本
   */
  getOrderStatusText(status, deliverStatus) {
    if (status === 'PAID' && deliverStatus === 'SUCCESS') {
      return '已到账';
    }
    if (status === 'PAID' && deliverStatus === 'FAILED') {
      return '权益处理中';
    }
    if (status === 'PAID') {
      return '发放中';
    }
    const statusMap = {
      'PENDING': '待支付',
      'PAID': '支付成功',
      'TIMEOUT': '已超时',
      'CANCELLED': '已取消',
      'REFUNDED': '已退款',
    };
    return statusMap[status] || '未知';
  },

  /**
   * 切换Tab
   */
  onSwitchTab(e) {
    const tab = e.currentTarget.dataset.tab === 'orders' ? 'orders' : 'credits';
    this.setData({ vipTab: tab });
    if (tab === 'orders') this.loadOrders(true);
    else this.loadCreditCenter();
  },

  /**
   * 选择会员套餐
   */
  onSelectVipPlan(e) {
    const id = e.currentTarget.dataset.id;
    const selectedPackage = this.data.vipPackages.find(p => p.id === id);
    if (!selectedPackage || selectedPackage.soldOut) {
      wx.showToast({ title: '该套餐已达购买上限', icon: 'none' });
      return;
    }
    const currentPrice = selectedPackage.price;
    this.setData({
      selectedVipId: id,
      currentPrice,
      originalPrice: currentPrice
    });
    analytics.track('vip_product_click', {
      product_id: selectedPackage.code || selectedPackage.id,
      price: currentPrice,
      vip_days: selectedPackage.durationDays || 0,
      source: 'vip_page'
    });
    this.recalculatePrice();
  },

  /**
   * 选择次卡套餐
   */
  onSelectCardPlan(e) {
    const id = e.currentTarget.dataset.id;
    const selectedPackage = this.data.cardPackages.find(p => p.id === id);
    if (!selectedPackage || selectedPackage.soldOut) {
      wx.showToast({ title: '该套餐已达购买上限', icon: 'none' });
      return;
    }
    const currentPrice = this.data.isVip && selectedPackage.isVipPrice ? selectedPackage.isVipPrice : selectedPackage.price;
    this.setData({
      selectedCardId: id,
      currentPrice,
      originalPrice: currentPrice,
      selectedCardHasVipPrice: this.data.isVip && !!selectedPackage.isVipPrice
    });
    analytics.track('card_product_click', {
      product_id: selectedPackage.code || selectedPackage.id,
      price: currentPrice,
      quota_count: selectedPackage.count || 0,
      discount: this.data.isVip && selectedPackage.isVipPrice ? 'vip' : 'none',
      source: 'vip_page'
    });
    this.recalculatePrice();
  },

  _updateCouponOptionsSelect() {
    const opts = this.data.couponRange.map((text, index) => ({ text, value: index }));
    this.setData({ couponOptionsSelect: opts });
  },

  onCouponDropdownChange(e) {
    this._applyCouponIndex(e.detail);
  },

  /**
   * 选择优惠券
   */
  _applyCouponIndex(index) {
    index = Number(index) || 0;
    if (index === 0) {
      this.setData({ selectedCouponIndex: 0 });
      this.setData({ selectedCouponId: null, selectedCouponDescription: '不使用优惠券' });
      this.recalculatePrice();
      return;
    }
    const couponIndex = index - 1;
    if (couponIndex < 0 || couponIndex >= this.data.availableCoupons.length) {
      this.setData({ selectedCouponIndex: 0 });
      this.setData({ selectedCouponId: null, selectedCouponDescription: '不使用优惠券' });
      this.recalculatePrice();
      return;
    }
    const selectedCoupon = this.data.availableCoupons[couponIndex];
    this.setData({
      selectedCouponId: selectedCoupon.id,
      selectedCouponIndex: index,
      selectedCouponDescription: selectedCoupon.description
    });
    this.recalculatePrice();
  },

  onSelectCoupon(e) {
    this._applyCouponIndex(parseInt(e.detail.value));
  },

  /**
   * 重新计算展示价格（应用优惠券折扣）
   */
  recalculatePrice() {
    const { selectedCouponId, availableCoupons, originalPrice } = this.data;

    if (!selectedCouponId || !originalPrice) {
      this.setData({ discountedPrice: 0 });
      return;
    }

    const selectedCoupon = availableCoupons.find(c => c.id === selectedCouponId);
    if (!selectedCoupon) {
      this.setData({ discountedPrice: 0 });
      return;
    }

    // 计算折扣后的价格
    const discount = selectedCoupon.value / 100;
    const discountedPrice = (originalPrice * discount).toFixed(2);

    this.setData({ discountedPrice: parseFloat(discountedPrice) });
  },

  /**
   * 临时 Beta 不创建支付订单，也不调用微信支付。
   * 保留旧入口名称，直接调用同样只能收到关闭提示。
   */
  showPaymentDisabled() {
    this.setData({ isPaying: false });
    wx.showToast({ title: '体验版期间支付暂未开放', icon: 'none' });
  },

  onPay() {
    this.showPaymentDisabled();
  },

  purchaseVip() {
    this.showPaymentDisabled();
  },

  purchaseCard() {
    this.showPaymentDisabled();
  },

  callVirtualPay() {
    this.showPaymentDisabled();
  },

  /**
   * 分享小程序
   */
  onShareAppMessage() {
    return {
      title: '拼豆魔法屋 · AI 生成体验版',
      path: '/pages/convert/convert',
      imageUrl: '/assets/icons/convert-icon-red-uhd.png'
    };
  },

  /**
   * 订单列表滚动到底部
   */
  onOrdersScrollToLower() {
    if (this.data.vipTab === 'orders') {
      this.loadOrders(false);
    }
  },
  onRefreshOrders() { this.loadOrders(true); },

  /**
   * 返回
   */
  onBack() {
    wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/profile/profile' }) });
  },
});
