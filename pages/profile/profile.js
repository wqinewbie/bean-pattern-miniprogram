const request = require('../../utils/request');
const { API_BASE_URL, TEMP_EXTERNAL_API_BETA, TOOLS_ONLY_RELEASE } = require('../../utils/config');
const { cacheProfile, requireLogin } = require('../../utils/profile-guard');
const storage = require('../../utils/storage');
const store = require('../../utils/store');
const { getSafeAreaLayout } = require('../../utils/safe-area');
const analytics = require('../../utils/analytics');
const creditUi = require('../../utils/credit-ui');

const DEFAULT_NICKNAME = '魔法师小豆';
const EMPTY_STATS = { total: 0, success: 0, ai: 0, saved: 0 };

Page({
  data: {
    toolsOnlyRelease: TOOLS_ONLY_RELEASE === true,
    userInfo: null,
    isLoggedIn: false,
    stats: EMPTY_STATS,
    loading: false,
    
    // 新增弹窗状态
    showMagicPanel: false,
    showGiftPanel: false,
    showTaskPanel: false,
    showSettingsPanel: false,
    showLegacyTools: false,
    
    // AI魔法次数
    magicCount: 0,
    creditMode: creditUi.creditMode,
    creditWallet: null, creditLoading: false, walletError: '',
    
    // 礼品包
    gifts: [],
    availableGiftCount: 0,
    giftTab: 'available',
    giftTabs: [],
    visibleGifts: [],
    
    // Never present a failed status read as an actionable zero balance.
    checkinLoading: false, checkinLoaded: false, checkinError: '',
    tasksLoading: false, tasksError: '',
    // 签到
    checkinStatus: {
      continuousDays: 0,
      totalDays: 0,
      canClaim: false,
      checkedInToday: false,
      calendar: {},
      requiredDays: 3,
      rewardValue: 1
    },

    // 任务
    tasks: [],
    draftCount: 0,
    
    // 设置（实际生效值）
    cloudProcess: true,
    watermarkEnabled: true,
    watermarkText: '',
    // 设置面板草稿（面板内操作只改草稿，确认后才同步到实际值）
    draftWatermarkEnabled: true,
    draftWatermarkText: '',
    
    // VIP状态
    isVip: false,
    canCustomizeWatermark: false,
    watermarkPrivilegeLoaded: false,
    
    // 待完成任务数
    pendingTaskCount: 0,
    
    // 用户信息
    phone: '',
    inviteCode: '',
    
    // 安全区域
    statusBarHeight: 44,
    subTopSafePx: 20,
    subHeaderHeightPx: 88,
    
    // 反馈
    feedbackText: '',

    // 消息中心
    notifications: [],
    unreadCount: 0,

    // 帮助中心
    helpFaqs: [],

    // 防重复点击
    processing: false,
    taskActionProcessingCode: '',
    pendingShareTaskCode: '',
  },
  _taskRefreshSeq: 0,
  _navigatingFromPanel: false,

  syncTabBar() {
    const tabBar = this.getTabBar && this.getTabBar();
    if (tabBar && typeof tabBar.setSelected === 'function') {
      tabBar.setSelected(2);
    }
    this.updateTabBarVisibility();
  },

  updateTabBarVisibility() {
    const tabBar = this.getTabBar && this.getTabBar();
    if (tabBar && typeof tabBar.setHidden === 'function') {
      tabBar.setHidden(this.shouldHideTabBar());
    }
  },

  shouldHideTabBar() {
    return !!(this._navigatingFromPanel || this.data.showMagicPanel || this.data.showGiftPanel || this.data.showTaskPanel || this.data.showSettingsPanel);
  },

  setTabBarHidden(hidden) {
    const tabBar = this.getTabBar && this.getTabBar();
    if (tabBar && typeof tabBar.setHidden === 'function') {
      tabBar.setHidden(!!hidden);
    }
  },

  numberPatch(nextValues) {
    const patch = {};
    Object.keys(nextValues || {}).forEach((key) => {
      const value = Number(nextValues[key] || 0);
      if (Number(this.data[key] || 0) !== value) {
        patch[key] = value;
      }
    });
    return patch;
  },

  persistGiftCount(gifts) {
    const availableGiftCount = this.calcAvailableGiftCount(gifts || []);
    storage.set(storage.KEYS.AVAILABLE_GIFT_COUNT, availableGiftCount);
    return availableGiftCount;
  },

  onLoad() {
    this.calcSafeAreas();
    this.loadWatermarkSetting();
    this.loadLocalData();
    this.loadHelpFaqs();
  },

  calcSafeAreas() {
    try {
      const layout = getSafeAreaLayout();
      this.setData({
        statusBarHeight: layout.statusBarHeight || 44,
        subTopSafePx: layout.statusBarHeight || 20,
        subHeaderHeightPx: layout.navHeight || 88,
      });
    } catch (e) {
      const windowInfo = wx.getWindowInfo ? wx.getWindowInfo() : {};
      const appBaseInfo = wx.getAppBaseInfo ? wx.getAppBaseInfo() : {};
      this.setData({ statusBarHeight: windowInfo.statusBarHeight || appBaseInfo.statusBarHeight || 44 });
    }
  },

  onShow() {
    this.syncProfileOwner();
    creditUi.showWallet(this);
    this._navigatingFromPanel = false;
    this.syncTabBar();
    this.calcSafeAreas();
    this.loadProfile();
    this.syncWatermarkConfigFromServer();
    this.loadLocalData();
    this.loadNotifications();
    this.setData({ processing: false, taskActionProcessingCode: '' });
  },

  onHide() {
    creditUi.hideWallet(this);
    const tabBar = this.getTabBar && this.getTabBar();
    if (tabBar && typeof tabBar.setHidden === 'function') {
      tabBar.setHidden(this.shouldHideTabBar());
    }
  },

  onUnload() {
    creditUi.hideWallet(this);
    const tabBar = this.getTabBar && this.getTabBar();
    if (tabBar && typeof tabBar.setHidden === 'function') {
      tabBar.setHidden(false);
    }
  },

  syncProfileOwner() {
    const owner = storage.get(storage.KEYS.SESSION_ID, '');
    if (owner === this._profileOwner) return;
    this._profileOwner = owner;
    this._taskRefreshSeq++;
    this._checkinRead = (this._checkinRead || 0) + 1;
    this.setData({ checkinLoading: false, checkinLoaded: false, checkinError: '', tasksLoading: false, tasksError: '', magicCount: 0, gifts: [], visibleGifts: [], giftTabs: [], availableGiftCount: 0,
      tasks: [], pendingTaskCount: 0, pendingShareTaskCode: '', inviteCode: '', notifications: [], unreadCount: 0,
      showMagicPanel: false, showGiftPanel: false, showTaskPanel: false, showLegacyTools: false, _checkinStateDirty: false,
      checkinStatus: { continuousDays: 0, totalDays: 0, canClaim: false, checkedInToday: false,
        requiredDays: 3, rewardValue: 0, rewardLabel: '奖励内容以服务端记录为准' } });
  },

  loadCreditWallet() { return creditUi.loadWallet(this); },

  onLoginSuccess() {
    this.syncProfileOwner();
    if (this.data.creditMode) creditUi.showWallet(this);
    this.loadProfile();
  },

  loadLocalData() {
    // 加载本地存储的数据
    const checkedIn = storage.get(storage.KEYS.CHECKED_IN, false);
    const sessionId = storage.get(storage.KEYS.SESSION_ID, '');
    const cachedMagicCount = Number(storage.get(storage.KEYS.MAGIC_COUNT, this.data.magicCount || 0) || 0);
    const cachedAvailableGiftCount = Number(storage.get(storage.KEYS.AVAILABLE_GIFT_COUNT, this.data.availableGiftCount || 0) || 0);
    const gifts = sessionId
      ? (this.data.gifts || [])
      : (storage.getJSON(storage.KEYS.GIFTS, null) || this.getDefaultGifts());
    const watermarkText = storage.get(storage.KEYS.WATERMARK_TEXT, '');
    const draftCount = this.getDraftCount();
    const inviteCode = storage.get(storage.KEYS.MY_INVITE_CODE, '');
    
    this.setData({
      checkedIn,
      ...this.numberPatch({
        magicCount: sessionId ? cachedMagicCount : 0,
        availableGiftCount: sessionId ? cachedAvailableGiftCount : this.calcAvailableGiftCount(gifts),
      }),
      ...(sessionId ? {} : {
        gifts,
      }),
      watermarkText,
      draftCount,
      inviteCode,
    });
  },

  calcPendingTaskCount(checkedIn, tasks) {
    let count = 0;
    if (!checkedIn) count++;
    tasks.forEach(t => {
      if (!t.done) count++;
    });
    return count;
  },

  calcPendingTaskCountFromServer(tasks) {
    let count = 0;
    if (Array.isArray(tasks)) {
      tasks.forEach((task) => {
        if ((task.rewardBlocked || task.paymentBlocked) && task.handlerType !== 'CHECKIN') return;
        if ((task.status || 0) !== 2) {
          count += 1;
        }
      });
    }
    return count;
  },

  formatLocalDate(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  },

  getDraftCount() {
    const drafts = storage.getJSON(storage.KEYS.DRAFTS, null) || storage.getJSON('draftPatterns', null) || [];
    return Array.isArray(drafts) ? drafts.length : 0;
  },

  getDefaultTasks() {
    return [
      { id: 'share', name: '分享到微信好友', reward: '奖励 1次 AI魔法', count: 1, done: false, actionText: '去分享' },
      { id: 'invite', name: '邀请好友注册', reward: '奖励 2次 AI魔法', count: 2, done: false, actionText: '去邀请' },
    ];
  },

  loadTasksFromServer() {
    const sessionId = storage.get(storage.KEYS.SESSION_ID, '');
    if (!sessionId) return Promise.resolve([]);
    const refreshSeq = ++this._taskRefreshSeq;
    this.setData({ tasksLoading: true, tasksError: '' });
    const applyTasks = (tasks) => {
      if (sessionId === storage.get(storage.KEYS.SESSION_ID, '') && refreshSeq === this._taskRefreshSeq) {
        this.setData({
          tasks, tasksLoading: false, tasksError: '',
          pendingTaskCount: this.calcPendingTaskCountFromServer(tasks)
        });
      }
      return tasks;
    };

    return request.get('/task/list')
      .then((taskListData) => {
        const taskConfigs = (taskListData && taskListData.tasks) || [];
        const needsLegacyProgress = taskConfigs.some((task) => task.status === undefined && task.progressId === undefined);

        if (!needsLegacyProgress) {
          const tasks = this.filterVisibleTasks(
            taskConfigs.map((task) => this.normalizeTaskCenterItem(task))
          );
          return applyTasks(tasks);
        }

        return request.get('/task/progress').then((taskProgress) => {
          const progressMap = {};

          if (Array.isArray(taskProgress)) {
            taskProgress.forEach((p) => {
              progressMap[p.taskCode] = p;
            });
          }

          const tasks = this.filterVisibleTasks(taskConfigs.map((config) => {
            const progress = progressMap[config.taskCode] || null;
            return this.normalizeTaskCenterItem(config, progress);
          }));

          return applyTasks(tasks);
        });
      })
      .catch((err) => {
        if (sessionId === storage.get(storage.KEYS.SESSION_ID, '') && refreshSeq === this._taskRefreshSeq) {
          this.setData({ tasksLoading: false, tasksError: '任务暂未读取，请检查网络后重试' });
        }
        return [];
      });
  },

  updateTaskLocally(taskCode, patch) {
    const tasks = (this.data.tasks || []).map((task) => {
      if (task.taskCode !== taskCode) return task;
      const nextPatch = typeof patch === 'function' ? patch(task) : patch;
      return { ...task, ...nextPatch };
    });
    this.setData({
      tasks,
      pendingTaskCount: this.calcPendingTaskCountFromServer(tasks)
    });
  },

  markTaskClaimedLocally(taskCode) {
    this.updateTaskLocally(taskCode, {
      status: 2,
      done: true,
      canClaim: false,
      actionText: '已完成'
    });
  },

  markTaskProgressLocally(taskCode, progress) {
    const status = Number((progress && progress.status !== undefined ? progress.status : 1) || 0);
    this.updateTaskLocally(taskCode, (task) => ({
      status,
      done: status === 2,
      canClaim: status === 1,
      progressId: progress && progress.id ? progress.id : task.progressId,
      currentCount: progress && progress.currentCount !== undefined ? progress.currentCount : task.currentCount,
      targetCount: progress && progress.targetCount !== undefined ? progress.targetCount : task.targetCount,
      actionText: status === 1 ? '领取奖励' : (status === 2 ? '已完成' : task.actionText)
    }));
  },

  normalizeTaskCenterItem(config, progress) {
    if (!config) return this.normalizeTaskCenterItem({}, progress);
    const status = Number((config.status !== undefined ? config.status : progress && progress.status) || 0);
    const currentCount = Number((config.currentCount !== undefined ? config.currentCount : progress && progress.currentCount) || 0);
    const targetCount = Number((config.targetCount !== undefined ? config.targetCount : progress && progress.targetCount) || 1);

    // 优先使用新的 rewardItems 字段
    let rewardValue = 1;
    let rewardText = '奖励礼包';
    let rewardType = config.rewardType;

    if (config.rewardItems && config.rewardItems.length > 0) {
      // 使用第一个奖励项的信息
      const firstReward = config.rewardItems[0];
      rewardValue = Number(firstReward.value || 1);
      rewardText = firstReward.displayText || '奖励礼包';
      rewardType = firstReward.type;
    } else {
      // 向后兼容：使用旧字段
      rewardValue = Number(config.rewardValue || 1);
      rewardText = config.handlerType === 'CHECKIN' ? '奖励礼品包' : '奖励礼包';
    }

    const actionText = config.handlerType === 'CHECKIN'
      ? (status === 1 ? '领取奖励' : '去签到')
      : (config.handlerType === 'FIRST_RECHARGE_GIFT' || config.handlerType === 'REGISTER_GIFT')
        ? (status === 1 ? '领取礼包' : (config.handlerType === 'FIRST_RECHARGE_GIFT' ? '去充值' : '待领取'))
        : (config.handlerType === 'INVITE_REGISTER' || config.handlerType === 'INVITE_RECHARGE')
          ? (status === 1 ? '领取礼包' : '去邀请')
          : config.handlerType === 'REVIEW_TASK'
            ? ((status === 1 || config.canClaim) ? '领取奖励' : (status === 2 ? '已完成' : '去提交'))
            : (status === 1 ? '领取奖励' : '去完成');
    const progressDisplay = config.progressText || (config.handlerType === 'REVIEW_TASK' ? '' : `${currentCount}/${targetCount}`);

    const rewardUi = creditUi.rewardState(config);
    return {
      id: config.taskCode,
      taskCode: config.taskCode,
      taskName: config.taskName,
      taskType: config.taskType || '',
      description: config.description || '',
      rewardType,
      rewardValue,
      rewardText: rewardUi.rewardBlockMessage || rewardText,
      ...rewardUi,
      rewardClaimable: config.rewardClaimable,
      rewardBlockCode: config.rewardBlockCode,
      rewardItems: config.rewardItems || [],
      actionText,
      progressDisplay,
      handlerType: config.handlerType || 'GENERIC_PROGRESS',
      bizCategory: config.bizCategory || 'EVENT_TASK',
      progressText: config.progressText || `${currentCount}/${targetCount}`,
      status,
      currentCount,
      targetCount,
      progressId: config.progressId || (progress && progress.id ? progress.id : null),
      done: config.done !== undefined ? !!config.done : status === 2,
      canClaim: config.canClaim !== undefined ? !!config.canClaim : status === 1
    };
  },

  filterVisibleTasks(tasks) {
    return (tasks || []).filter((task) => {
      const isOnceTask = task && task.taskType === 'ONCE';
      const isFinished = task && (task.done || Number(task.status || 0) === 2);
      return !(isOnceTask && isFinished);
    });
  },

  getDefaultGifts() {
    return [];
  },

  calcAvailableGiftCount(gifts) {
    return (gifts || []).filter((gift) => {
      if (gift.tabStatus) return gift.tabStatus === 'available';

      const now = Date.now();
      const expireTime = gift.expireAt ? new Date(gift.expireAt).getTime() : 0;
      const expired = gift.status === 2 || (expireTime && expireTime <= now);
      const used = gift.status === 1;
      return !expired && !used;
    }).length;
  },

  loadNotifications() {
    const sessionId = storage.get(storage.KEYS.SESSION_ID, '');
    const epoch = this._notificationEpoch = (this._notificationEpoch || 0) + 1;
    if (!sessionId) {
      this.setData({ notifications: [], unreadCount: 0 });
      return;
    }

    // 从后端获取通知列表
    return request.get('/notification/list', { limit: 50 })
      .then(notifications => {
        if (sessionId !== storage.get(storage.KEYS.SESSION_ID, '') || epoch !== this._notificationEpoch) return;
        if (Array.isArray(notifications)) {
          const unreadCount = notifications.filter(item => !item.read).length;
          this.setData({ notifications, unreadCount });
        }
      })
      .catch(err => {
        if (sessionId !== storage.get(storage.KEYS.SESSION_ID, '') || epoch !== this._notificationEpoch) return;
        console.error('加载通知失败:', err);
        this.setData({ notifications: [], unreadCount: 0 });
      });
  },

  loadHelpFaqs() {
    if (TEMP_EXTERNAL_API_BETA === true) {
      this.setData({ helpFaqs: [
        {
          question: '如何开始创建拼豆图纸？',
          answer: '选择“转图纸”上传图片，拖拽、缩放确认裁剪范围后生成图纸。AI 生成体验版也从上传图片开始，当前仅使用国内服务；选图、裁剪确认后立即生成 AI 预览，再按需制作拼豆图纸。',
        },
        {
          question: 'AI 体验如何使用积分？',
          answer: 'AI 体验向白名单限量开放，使用服务端发放的赠送积分。各风格消耗不同，请先查看本次报价和可用余额，再确认生成。本版本充值和支付暂未开放。',
        },
        {
          question: '生成的图纸可以编辑吗？',
          answer: '普通图片生成的方形图纸可进入编辑并保存修订；矩形图纸暂不支持旧画板编辑。AI 结果仅作为体验参考，不开放专业图纸编辑，可能与原图存在差异，不保证身份或专业制作质量。',
        },
        {
          question: '如何查看和保存结果？',
          answer: '可查看原图、拼豆效果图和色号图，在本人历史中重新打开结果。按页面按钮并授权后可保存图片到相册；AI 效果图和色号图保留体验标识。本版本不提供一键生成分享海报。',
        },
      ] });
      return;
    }
    const faqs = [
      {
        question: '如何开始创建我的第一个拼豆图纸？',
        answer: '您可以选择"图片转图纸"上传照片，或使用"AI一键生成"输入文字描述，系统会自动为您生成拼豆图纸。',
      },
      {
        question: '什么是魔法值？如何获取？',
        answer: '魔法值用于生成AI图纸和使用高级功能。您可以通过签到、完成任务领取礼品包，兑换后获得魔法值，也可以通过充值会员或购买次卡获得。',
      },
      {
        question: '生成的图纸可以修改吗？',
        answer: '可以！点击图纸进入预览页面后，可以进行颜色替换、尺寸调整等编辑操作。',
      },
      {
        question: '如何保存和分享我的作品？',
        answer: '在预览页面点击"保存"可将图纸保存到"我的图纸"，点击"分享"可生成海报分享给好友。',
      },
    ];
    this.setData({ helpFaqs: faqs });
  },

  markNotificationsRead() {
    const sessionId = storage.get(storage.KEYS.SESSION_ID, '');
    if (!sessionId) return;

    // 调用后端接口标记所有通知为已读
    request.post('/notification/mark-all-read')
      .then(() => {
        const notifications = (this.data.notifications || []).map(item => ({ ...item, read: true }));
        this.setData({ notifications, unreadCount: 0 });
      })
      .catch(err => {
        console.error('标记已读失败:', err);
      });
  },

  loadProfile(options = {}) {
    const showLoading = !!options.showLoading;
    const nickName = storage.get(storage.KEYS.NICK_NAME, '');
    const avatarUrl = storage.get(storage.KEYS.AVATAR_URL, '');
    const phone = storage.get(storage.KEYS.PHONE, '');
    const vipExpire = storage.get(storage.KEYS.VIP_EXPIRE, '');
    const isVip = vipExpire && new Date(vipExpire) > new Date();

    this.setData({
      isLoggedIn: !!storage.get(storage.KEYS.SESSION_ID, ''),
      userInfo: { nickName: nickName || DEFAULT_NICKNAME, avatarUrl },
      phone,
      isVip: !!isVip,
      canCustomizeWatermark: !!isVip,
      watermarkPrivilegeLoaded: false,
    });

    const sessionId = storage.get(storage.KEYS.SESSION_ID, '');
    if (!sessionId) return;

    if (showLoading) this.setData({ loading: true });
    const includeLegacy = !this.data.creditMode || this.data.showLegacyTools;
    return Promise.all([
      request.get('/user/profile'),
      includeLegacy ? request.get('/user/stats').catch(() => null) : Promise.resolve(null),
      includeLegacy ? request.get('/gift/my').catch(() => null) : Promise.resolve(null),
      includeLegacy ? this.loadTasksFromServer() : Promise.resolve(null),
      includeLegacy ? request.get('/invite/my-code').catch(() => null) : Promise.resolve(null)
    ])
      .then(([profile, stats, gifts, tasks, inviteData]) => {
        if (sessionId !== storage.get(storage.KEYS.SESSION_ID, '')) return;
        if (profile && profile.nickName) {
          storage.set(storage.KEYS.NICK_NAME, profile.nickName);
          storage.set(storage.KEYS.AVATAR_URL, profile.avatarUrl || '');
          storage.set(storage.KEYS.PHONE, profile.phone || '');
        }
        if (profile && profile.aiQuota !== undefined) {
          storage.set(storage.KEYS.MAGIC_COUNT, Number(profile.aiQuota || 0));
        }

        const normalizedGifts = Array.isArray(gifts) ? this.normalizeGifts(gifts) : (this.data.gifts || []);
        const availableGiftCount = this.persistGiftCount(normalizedGifts);
        const giftTabs = this.buildGiftTabs(normalizedGifts);
        const visibleGifts = this.filterGiftsByTab(normalizedGifts, this.data.giftTab);

        const inviteCode = inviteData && inviteData.inviteCode ? inviteData.inviteCode : storage.get(storage.KEYS.MY_INVITE_CODE, '');

        const serverIsVip = !!(profile && profile.vipExpireAt && new Date(profile.vipExpireAt) > new Date());

        this.setData({
          userInfo: {
            nickName: (profile && profile.nickName) || nickName || DEFAULT_NICKNAME,
            avatarUrl: (profile && profile.avatarUrl) || avatarUrl || ''
          },
          stats: stats || EMPTY_STATS,
          phone: (profile && profile.phone) || phone || '',
          inviteCode,
          isVip: serverIsVip,
          canCustomizeWatermark: this.data.watermarkPrivilegeLoaded ? this.data.canCustomizeWatermark : serverIsVip,
          ...this.numberPatch({
            magicCount: profile && profile.aiQuota !== undefined ? Number(profile.aiQuota || 0) : this.data.magicCount,
            availableGiftCount,
          }),
          gifts: normalizedGifts,
          giftTabs,
          visibleGifts,
          ...(showLoading ? { loading: false } : {})
        });

        if (inviteCode) {
          storage.set(storage.KEYS.MY_INVITE_CODE, inviteCode);
        }
      })
      .catch(() => {
        if (showLoading) this.setData({ loading: false });
      });
  },

  refreshProfileQuietly() {
    return this.loadProfile();
  },

  onToggleLegacyTools() {
    const showLegacyTools = !this.data.showLegacyTools;
    this.setData({ showLegacyTools });
    if (showLegacyTools) return this.loadProfile();
  },

  // ─── 弹框控制 ───
  onShowMagicPanel() {
    if (this.data.creditMode) this.loadCreditWallet();
    analytics.track('quota_panel_view', {
      source: 'profile',
      ai_quota: this.data.magicCount,
      is_vip: this.data.isVip
    });
    this.setData({ showMagicPanel: true }, () => this.updateTabBarVisibility());
  },

  onShowGiftPanel() {
    const normalizedGifts = this.data.gifts || [];
    this.setData({
      showGiftPanel: true,
      giftTabs: this.buildGiftTabs(normalizedGifts),
      visibleGifts: this.filterGiftsByTab(normalizedGifts, this.data.giftTab)
    }, () => this.updateTabBarVisibility());
  },

  onShowTaskPanel() {
    analytics.track('task_panel_view', {
      source: 'profile',
      task_count: (this.data.tasks || []).length
    });
    this.setData({ showTaskPanel: true }, () => this.updateTabBarVisibility());
    // 加载签到状态和任务列表
    this.loadCheckinStatus();
    this.loadTasksFromServer();
  },

  onShowTaskPanelFromMagic() {
    analytics.track('task_panel_view', {
      source: 'quota_panel',
      task_count: (this.data.tasks || []).length
    });
    this.setData({ showMagicPanel: false, showTaskPanel: true }, () => this.updateTabBarVisibility());
    this.loadCheckinStatus();
    this.loadTasksFromServer();
  },

  onShowSettings() {
    this.setData({
      showSettingsPanel: true,
      draftWatermarkEnabled: this.data.watermarkEnabled,
      draftWatermarkText: this.data.watermarkText,
    }, () => this.updateTabBarVisibility());
  },

  onShowFeedback() {
    wx.navigateTo({ url: '/pages/help-center/help-center' });
  },

  onShowPrivacy() {
    wx.navigateTo({ url: '/pages/privacy-policy/privacy-policy' });
  },

  onOpenInvitePage() {
    wx.navigateTo({ url: '/pages/invite/invite' });
  },

  onGoTutorial() {
    wx.navigateTo({ url: '/pages/tutorial-play/tutorial-play' });
  },

  onCloseAllPanels() {
    this._navigatingFromPanel = false;
    this.setData({
      showMagicPanel: false,
      showGiftPanel: false,
      showTaskPanel: false,
      showSettingsPanel: false,
    }, () => this.updateTabBarVisibility());
  },

  // ─── AI魔法弹框操作 ───
  onGoCards() {
    this.navigateFromPanel('/pages/vip/vip?tab=cards');
  },

  navigateToVipTab(tab = 'vip') {
    const url = '/pages/vip/vip?tab=' + tab;
    if (this.shouldHideTabBar()) {
      this.navigateFromPanel(url);
      return;
    }
    wx.navigateTo({ url });
  },

  navigateFromPanel(url) {
    this._navigatingFromPanel = true;
    this.setTabBarHidden(true);
    this.setData({
      showMagicPanel: false,
      showGiftPanel: false,
      showTaskPanel: false,
      showSettingsPanel: false,
    }, () => {
      this.setTabBarHidden(true);
      wx.navigateTo({
        url,
        fail: () => {
          this._navigatingFromPanel = false;
          this.updateTabBarVisibility();
        }
      });
    });
  },

  normalizeGifts(gifts) {
    const now = Date.now();
    return (gifts || []).map((gift) => {
      const expireTime = gift.expireAt ? new Date(gift.expireAt).getTime() : 0;
      const expired = gift.status === 2 || (expireTime && expireTime <= now);
      const used = gift.status === 1;
      const expiringSoon = !expired && !used && expireTime && expireTime - now <= 3 * 24 * 60 * 60 * 1000;
      const tabStatus = expired ? 'expired' : used ? 'used' : 'available';
      const rewardUi = creditUi.rewardState(gift);
      return {
        ...gift,
        ...rewardUi,
        subtitle: this.getGiftSourceLabel(gift),
        expireText: this.formatGiftExpire(gift.expireAt),
        isPackageGift: gift.giftCode === 'GIFT_PACKAGE',
        expiringSoon,
        tabStatus,
        statusText: expired ? '已过期' : used ? '已使用' : (rewardUi.rewardBlocked || rewardUi.paymentBlocked) ? '暂不可用' : '可使用',
        statusClass: expired ? 'expired' : used ? 'used' : 'available',
        itemClass: expired ? 'gift-item--expired' : used ? 'gift-item--used' : '',
        canUse: tabStatus === 'available' && !rewardUi.rewardBlocked && !rewardUi.paymentBlocked
      };
    });
  },

  buildGiftTabs(gifts) {
    const arr = Array.isArray(gifts) ? gifts : [];
    const count = (status) => arr.filter((gift) => gift && gift.tabStatus === status).length;
    return [
      { key: 'available', label: this.data.creditMode ? '未使用' : '可使用', count: count('available') },
      { key: 'used', label: '已使用', count: count('used') },
      { key: 'expired', label: '已过期', count: count('expired') }
    ];
  },

  filterGiftsByTab(gifts, tab) {
    return (gifts || []).filter((gift) => gift && gift.tabStatus === tab);
  },

  onGiftTabChange(e) {
    const tab = e.detail.tab || 'available';
    this.setData({
      giftTab: tab,
      visibleGifts: this.filterGiftsByTab(this.data.gifts, tab)
    });
  },

  // ─── 礼品包操作 ───
  formatGiftExpire(expireAt) {
    if (!expireAt) return '';
    const d = new Date(expireAt);
    if (Number.isNaN(d.getTime())) return expireAt;
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  },

  getGiftSourceLabel(gift) {
    const source = String(gift?.source || '').toUpperCase();
    if (source.startsWith('INVITE_REGISTER_GIFT:')) return '来自邀请好友注册奖励';
    if (source.startsWith('INVITE_RECHARGE_GIFT:')) return '来自邀请好友充值奖励';
    if (source.startsWith('REGISTER_GIFT:')) return '来自注册礼包';
    if (source.startsWith('FIRST_RECHARGE_GIFT:')) return '来自首冲礼包';
    if (source.startsWith('GIFT_PACKAGE:')) return '来自礼包发放';
    if (source === 'GIFT_PACKAGE') return '来自礼包兑换';
    if (source === 'TASK') return '来自任务奖励';
    if (source === 'PURCHASE') return '来自购买赠送';
    if (gift?.giftCategory === 'PACKAGE') return '来自礼包奖励';
    if (gift?.giftCategory === 'COUPON') return '优惠券';
    return gift?.giftCategory || '系统发放';
  },

  onUseGift(e) {
    if (!requireLogin()) return;
    if (this.data.processing) return;
    const gift = e.detail.gift;
    if (!gift) return;
    const rewardUi = creditUi.rewardState(gift);
    if (rewardUi.rewardBlocked || rewardUi.paymentBlocked) { wx.showToast({ title: rewardUi.rewardBlockMessage, icon: 'none' }); return; }

    const giftCode = String(gift.giftCode || '').toUpperCase();
    const usageMode = String(gift.usageMode || '').toUpperCase();
    const targetTab = String(gift.targetTab || '').toLowerCase();
    const giftCategory = String(gift.giftCategory || '').toUpperCase();

    // 优先使用后端明确返回的使用方式（纯跳转，不消耗）
    if (usageMode === 'JUMP_VIP' && (targetTab === 'vip' || targetTab === 'cards')) {
      this.navigateFromPanel(`/pages/vip/vip?tab=${targetTab}&couponId=${gift.id}`);
      return;
    }

    // 优惠券类型：跳转到VIP页面预选，不消耗（在支付时才核销）
    const isCouponType = giftCategory === 'COUPON'
      || giftCode === 'VIP_COUPON'
      || giftCode === 'CARD_COUPON'
      || giftCode === 'VIP_CARD_COUPON'
      || giftCode.endsWith('_COUPON');
    if (isCouponType) {
      let tab = targetTab;
      if (tab !== 'vip' && tab !== 'cards') {
        tab = giftCode.includes('CARD') ? 'cards' : 'vip';
      }
      this.navigateFromPanel(`/pages/vip/vip?tab=${tab}&couponId=${gift.id}`);
      return;
    }

    // 礼包类型：走后端兑换（拆包获取内容物）
    // 其他礼品：走后端使用逻辑
    this.setData({ processing: true });
    const redeemNow = giftCode === 'GIFT_PACKAGE';
    request.post('/gift/use', { giftId: gift.id, redeemNow })
      .then((result) => {
        wx.showToast({ title: redeemNow ? '兑换成功' : '使用成功', icon: 'success' });
        analytics.track('reward_grant_result', {
          result: 'success',
          reward_type: giftCategory === 'COUPON' ? 'coupon' : 'gift',
          reward_value: 1,
          scene: 'gift_panel'
        }, { immediate: true });
        this.applyGiftUseResult(result);
        this.markGiftUsedLocally(gift.id);
        this.refreshGiftState();
      })
      .catch((err) => {
        wx.showToast({ title: creditUi.rewardError(err, redeemNow ? '兑换失败' : '使用失败'), icon: 'none' });
      })
      .finally(() => {
        this.setData({ processing: false });
      });
  },

  applyGiftUseResult(result) {
    const user = result && result.user;
    if (!user) return;

    const nextData = {};
    if (user.aiQuota !== undefined) {
      const magicCount = Number(user.aiQuota || 0);
      storage.set(storage.KEYS.MAGIC_COUNT, magicCount);
      Object.assign(nextData, this.numberPatch({ magicCount }));
    }
    if (user.vipExpireAt !== undefined) {
      const vipExpireAt = user.vipExpireAt || '';
      const isVip = !!(vipExpireAt && new Date(vipExpireAt) > new Date());
      storage.set(storage.KEYS.VIP_EXPIRE, vipExpireAt);
      nextData.isVip = isVip;
      if (!this.data.watermarkPrivilegeLoaded) {
        nextData.canCustomizeWatermark = isVip;
      }
    }

    if (Object.keys(nextData).length > 0) {
      this.setData(nextData);
    }
  },

  markGiftUsedLocally(giftId) {
    const gifts = (this.data.gifts || []).map((gift) => (
      gift.id === giftId
        ? { ...gift, status: 1, usedAt: new Date().toISOString() }
        : gift
    ));
    const normalizedGifts = this.normalizeGifts(gifts);
    const availableGiftCount = this.persistGiftCount(normalizedGifts);
    this.setData({
      gifts: normalizedGifts,
      ...this.numberPatch({ availableGiftCount }),
      giftTabs: this.buildGiftTabs(normalizedGifts),
      visibleGifts: this.filterGiftsByTab(normalizedGifts, this.data.giftTab)
    });
  },

  refreshGiftState() {
    Promise.all([
      request.get('/user/profile').catch(() => null),
      request.get('/user/stats').catch(() => null),
      request.get('/gift/my').catch(() => null)
    ])
      .then(([profile, stats, gifts]) => {
        const normalizedGifts = Array.isArray(gifts) ? this.normalizeGifts(gifts) : this.data.gifts;
        const availableGiftCount = this.persistGiftCount(normalizedGifts);
        const nextData = {
          gifts: normalizedGifts,
          ...this.numberPatch({ availableGiftCount }),
          giftTabs: this.buildGiftTabs(normalizedGifts),
          visibleGifts: this.filterGiftsByTab(normalizedGifts, this.data.giftTab)
        };

        if (profile) {
          nextData.isVip = !!(profile.vipExpireAt && new Date(profile.vipExpireAt) > new Date());
          if (profile.aiQuota !== undefined) {
            const magicCount = Number(profile.aiQuota || 0);
            storage.set(storage.KEYS.MAGIC_COUNT, magicCount);
            Object.assign(nextData, this.numberPatch({ magicCount }));
          }
        }
        if (stats) {
          nextData.stats = stats;
        }

        this.setData(nextData);
      });
  },

  activateVipTrial() {
    const expireDate = new Date();
    expireDate.setDate(expireDate.getDate() + 3);
    storage.set(storage.KEYS.VIP_EXPIRE, expireDate.toISOString());
    this.setData({ isVip: true });
  },

  removeGift(giftId) {
    const gifts = this.data.gifts.filter(g => g.id !== giftId);
    storage.setJSON(storage.KEYS.GIFTS, gifts);
    const availableGiftCount = this.persistGiftCount(gifts);
    this.setData({
      gifts,
      ...this.numberPatch({ availableGiftCount }),
      giftTabs: this.buildGiftTabs(gifts),
      visibleGifts: this.filterGiftsByTab(gifts, this.data.giftTab)
    });
  },

  // ─── 任务中心操作 ───

  // 加载签到状态
  loadCheckinStatus() {
    const sessionId = storage.get(storage.KEYS.SESSION_ID, '');
    if (!sessionId) return Promise.resolve(null);
    const read = this._checkinRead = (this._checkinRead || 0) + 1;
    const current = () => sessionId === storage.get(storage.KEYS.SESSION_ID, '') && read === this._checkinRead;
    this.setData({ checkinLoading: true, checkinError: '' });
    return request.get('/checkin/status')
      .then((data) => {
        if (!current()) return;
        if (!data || typeof data !== 'object') throw new Error('签到状态未读取');
        if (data) {
          // 如果刚刚完成签到或领取，服务器数据可能还未同步
          // 保留本地已更新的关键状态，避免按钮闪烁
          if (this.data._checkinStateDirty) {
            data.canClaim = this.data.checkinStatus.canClaim;
            data.checkedInToday = this.data.checkinStatus.checkedInToday;
            data.continuousDays = this.data.checkinStatus.continuousDays;
            this.setData({ _checkinStateDirty: false });
          }

          // 处理签到日历数据，转换为数组格式方便渲染
          const calendar = data.calendar || {};
          const calendarArray = [];
          const today = new Date();

          // 生成最近7天的日历
          for (let i = 6; i >= 0; i--) {
            const date = new Date(today);
            date.setDate(date.getDate() - i);
            const dateStr = this.formatLocalDate(date);
            calendarArray.push({
              date: dateStr,
              day: date.getDate(),
              checked: calendar[dateStr] || false
            });
          }

          const requiredDays = Number(data.requiredDays || this.data.checkinStatus.requiredDays || 3);
          const continuousDays = Number(data.continuousDays || 0);
          const remainingDays = data.canClaim ? 0 : Math.max(requiredDays - continuousDays, 0);

          this.setData({
            checkinLoading: false, checkinLoaded: true, checkinError: '',
            checkinStatus: {
              ...this.data.checkinStatus,
              ...data,
              ...creditUi.rewardState(data),
              rewardLabel: this.data.creditMode ? '领取服务端奖励' : `领取奖励 +${data.rewardValue || 0}次AI`,
              remainingDays,
              calendarArray: calendarArray
            }
          });
        }
      })
      .catch((err) => {
        if (current()) this.setData({ checkinLoading: false, checkinError: '签到状态暂未读取，请检查网络后重试' });
      });
  },

  // 执行签到
  onCheckin() {
    if (!this.data.checkinLoaded || this.data.checkinLoading || this.data.checkinError) return;
    if (!requireLogin()) return;
    if (this.data.processing) return;
    this.setData({ processing: true });
    request.post('/checkin/do')
      .then((result) => {
        if (result && result.success) {
          wx.showToast({
            title: result.message || '签到成功',
            icon: 'success'
          });
          // 立即更新本地状态，使按钮即时变化
          const newContinuousDays = result.continuousDays || 0;
          const canClaim = result.canClaim || false;
          this.setData({
            _checkinStateDirty: true,
            'checkinStatus.checkedInToday': true,
            'checkinStatus.continuousDays': newContinuousDays,
            'checkinStatus.canClaim': canClaim
          });
          // 如果签到后达到领取条件，更新任务列表中的签到任务状态
          if (canClaim) {
            const tasks = (this.data.tasks || []).map(task => {
              if (task.handlerType === 'CHECKIN') {
                return {
                  ...task,
                  status: 1,
                  done: false,
                  canClaim: true,
                  actionText: '领取奖励',
                  currentCount: newContinuousDays,
                  progressDisplay: `连续签到${newContinuousDays}/${task.targetCount || 3}天`
                };
              }
              return task;
            });
            this.setData({
              tasks,
              pendingTaskCount: this.calcPendingTaskCountFromServer(tasks)
            });
          } else {
            // 签到后未达领取条件，更新任务状态为"已签到"
            const tasks = (this.data.tasks || []).map(task => {
              if (task.handlerType === 'CHECKIN') {
                return {
                  ...task,
                  status: 2,
                  done: true,
                  canClaim: false,
                  actionText: '已完成',
                  currentCount: newContinuousDays,
                  progressDisplay: `连续签到${newContinuousDays}/${task.targetCount || 3}天`
                };
              }
              return task;
            });
            this.setData({
              tasks,
              pendingTaskCount: this.calcPendingTaskCountFromServer(tasks)
            });
          }
          // 异步刷新，确保服务端数据一致
          this.loadCheckinStatus();
          this.refreshProfileQuietly();
        }
      })
      .catch((err) => {
        wx.showToast({
          title: err.message || '签到失败',
          icon: 'none'
        });
      })
      .finally(() => {
        this.setData({ processing: false });
      });
  },

  // 领取签到奖励
  onClaimCheckinReward() {
    if (!this.data.checkinLoaded || this.data.checkinLoading || this.data.checkinError) return;
    if (!requireLogin()) return;
    if (this.data.processing) return;
    const rewardUi = creditUi.rewardState(this.data.checkinStatus);
    if (rewardUi.rewardBlocked) { wx.showToast({ title: rewardUi.rewardBlockMessage, icon: 'none' }); return; }
    this.setData({ processing: true });
    request.post('/checkin/claim')
      .then((result) => {
        if (result && result.success) {
          wx.showToast({
            title: result.message || '领取成功',
            icon: 'success'
          });
          // 立即更新 checkinStatus，确保按钮即时变化
          this.setData({
            _checkinStateDirty: true,
            'checkinStatus.canClaim': false,
            'checkinStatus.continuousDays': 0,
            'checkinStatus.checkedInToday': true
          });
          // 立即更新任务列表中的签到任务状态
          const tasks = (this.data.tasks || []).map(task => {
            if (task.handlerType === 'CHECKIN') {
              return {
                ...task,
                status: 2,
                done: true,
                canClaim: false,
                actionText: '已完成',
                currentCount: task.targetCount || task.currentCount
              };
            }
            return task;
          });
          this.setData({
            tasks,
            pendingTaskCount: this.calcPendingTaskCountFromServer(tasks)
          });
          // 异步刷新，确保服务端数据一致
          this.loadCheckinStatus();
          this.refreshProfileQuietly();
        }
      })
      .catch((err) => {
        wx.showToast({
          title: creditUi.rewardError(err, '领取失败'),
          icon: 'none'
        });
      })
      .finally(() => {
        this.setData({ processing: false });
      });
  },

  onCheckIn() {
    this.onCheckin();
  },

  onDoTask(e) {
    if (this.data.processing) return;
    const task = (e.detail && e.detail.task) || e.currentTarget.dataset.task;
    if (!task) return;
    const taskCode = task.taskCode || '';
    const rewardUi = creditUi.rewardState(task);
    if (rewardUi.paymentBlocked || rewardUi.rewardBlocked && (task.handlerType !== 'CHECKIN' || task.canClaim)) {
      wx.showToast({ title: rewardUi.rewardBlockMessage, icon: 'none' }); return;
    }

    if (task.handlerType === 'CHECKIN') {
      if (task.canClaim) {
        this.onClaimCheckinReward();
      } else {
        this.onCheckin();
      }
      return;
    }

    if (task.handlerType === 'FIRST_RECHARGE_GIFT' || task.handlerType === 'REGISTER_GIFT') {
      if (task.canClaim) {
        this.setData({ processing: true, taskActionProcessingCode: taskCode });
        request.post('/task/claim-benefit', { taskCode: task.taskCode })
          .then(() => {
            wx.showToast({ title: '领取成功！', icon: 'success' });
            analytics.track('reward_grant_result', {
              result: 'success',
              reward_type: task.rewardType || 'gift',
              reward_value: task.rewardValue || 1,
              scene: task.taskCode || task.handlerType || 'task'
            }, { immediate: true });
            this.markTaskClaimedLocally(task.taskCode);
            this.refreshProfileQuietly();
          })
          .catch((err) => {
            wx.showToast({ title: creditUi.rewardError(err, '领取失败'), icon: 'none' });
          })
          .finally(() => {
            this.setData({ processing: false, taskActionProcessingCode: '' });
          });
      } else if (task.handlerType === 'FIRST_RECHARGE_GIFT') {
        this.navigateFromPanel('/pages/vip/vip');
      } else {
        wx.showToast({ title: '注册成功后即可领取', icon: 'none' });
      }
      return;
    }

    if (task.handlerType === 'INVITE_REGISTER' || task.handlerType === 'INVITE_RECHARGE') {
      if (task.canClaim) {
        this.setData({ processing: true, taskActionProcessingCode: taskCode });
        request.post('/task/claim-benefit', { taskCode: task.taskCode })
          .then(() => {
            wx.showToast({ title: '礼包已入包', icon: 'success' });
            analytics.track('reward_grant_result', {
              result: 'success',
              reward_type: task.rewardType || 'gift',
              reward_value: task.rewardValue || 1,
              scene: task.taskCode || task.handlerType || 'task'
            }, { immediate: true });
            this.markTaskClaimedLocally(task.taskCode);
            this.refreshProfileQuietly();
          })
          .catch((err) => {
            wx.showToast({ title: creditUi.rewardError(err, '领取失败'), icon: 'none' });
          })
          .finally(() => {
            this.setData({ processing: false, taskActionProcessingCode: '' });
          });
      } else {
        this.navigateFromPanel('/pages/invite/invite');
      }
      return;
    }

    if (task.handlerType === 'REVIEW_TASK') {
      if (task.canClaim && task.progressId) {
        this.setData({ processing: true, taskActionProcessingCode: taskCode });
        request.post('/task/claim', { progressId: task.progressId })
          .then(() => {
            wx.showToast({ title: '领取成功！', icon: 'success' });
            analytics.track('reward_grant_result', {
              result: 'success',
              reward_type: task.rewardType || 'gift',
              reward_value: task.rewardValue || 1,
              scene: task.taskCode || task.handlerType || 'task'
            }, { immediate: true });
            this.markTaskClaimedLocally(task.taskCode);
            this.refreshProfileQuietly();
          })
          .catch((err) => {
            wx.showToast({ title: creditUi.rewardError(err, '领取失败'), icon: 'none' });
          })
          .finally(() => {
            this.setData({ processing: false, taskActionProcessingCode: '' });
          });
        return;
      }
      this.navigateFromPanel(`/pages/review-task-submit/review-task-submit?taskCode=${encodeURIComponent(task.taskCode)}&taskName=${encodeURIComponent(task.taskName || '')}`);
      return;
    }

    if (task.canClaim && task.progressId) {
      this.setData({ processing: true, taskActionProcessingCode: taskCode });
      request.post('/task/claim', { progressId: task.progressId })
        .then(() => {
          wx.showToast({ title: '领取成功！', icon: 'success' });
          analytics.track('reward_grant_result', {
            result: 'success',
            reward_type: task.rewardType || 'gift',
            reward_value: task.rewardValue || 1,
            scene: task.taskCode || task.handlerType || 'task'
          }, { immediate: true });
          this.markTaskClaimedLocally(task.taskCode);
          this.refreshProfileQuietly();
        })
        .catch((err) => {
          wx.showToast({ title: creditUi.rewardError(err, '领取失败'), icon: 'none' });
        })
        .finally(() => {
          this.setData({ processing: false, taskActionProcessingCode: '' });
        });
      return;
    }

    if (task.taskCode === 'daily_share') {
      this.setData({ pendingShareTaskCode: task.taskCode });
      wx.showShareMenu({
        withShareTicket: true,
        success: () => {
          wx.showToast({ title: '请点击右上角分享', icon: 'none' });
        }
      });
      return;
    }

    if (task.taskCode === 'invite_friend') {
      wx.showToast({ title: '邀请功能开发中', icon: 'none' });
      return;
    }

    this.setData({ processing: true, taskActionProcessingCode: taskCode });
    request.post('/task/complete', { taskCode: task.taskCode })
      .then((progress) => {
        wx.showToast({ title: '任务完成！', icon: 'success' });
        this.markTaskProgressLocally(task.taskCode, progress);
        this.refreshProfileQuietly();
      })
      .catch((err) => {
        wx.showToast({ title: err.message || '操作失败', icon: 'none' });
      })
      .finally(() => {
        this.setData({ processing: false, taskActionProcessingCode: '' });
      });
  },

  addMagicCount(count) {
    const magicCount = this.data.magicCount + count;
    storage.set(storage.KEYS.MAGIC_COUNT, magicCount);
    this.setData({ magicCount });
  },

  onShareAppMessage() {
    const taskCode = this.data.pendingShareTaskCode;
    if (taskCode === 'daily_share') {
      request.post('/task/complete', { taskCode })
        .then((progress) => {
          this.setData({ pendingShareTaskCode: '' });
          this.markTaskProgressLocally(taskCode, progress);
          this.refreshProfileQuietly();
        })
        .catch(() => {});
    }

    return {
      title: '拼豆魔法屋 - 一起制作喜欢的拼豆图纸',
      path: '/pages/convert/convert',
      imageUrl: '/assets/icons/convert-icon-red-uhd.png'
    };
  },

  // ─── 设置操作 ───
  onCloudProcessChange(e) {
    const enabled = !!e.detail.value;
    this.setData({ cloudProcess: enabled });
    wx.showToast({ title: enabled ? '已开启云端处理' : '已关闭云端处理', icon: 'none' });
  },

  openWatermarkMembership() {
    if (creditUi.paymentClosed) {
      wx.showToast({ title: '会员自定义水印暂未开放', icon: 'none' });
      return;
    }
    this.onCloseAllPanels();
    this.navigateToVipTab('vip');
  },

  onWatermarkChange(e) {
    const enabled = !!e.detail.value;
    if (!this.data.canCustomizeWatermark) {
      this.setData({ draftWatermarkEnabled: true });
      this.openWatermarkMembership();
      return;
    }
    this.setData({ draftWatermarkEnabled: enabled });
  },

  onWatermarkTextChange(e) {
    if (!this.data.canCustomizeWatermark) {
      this.openWatermarkMembership();
      return;
    }
    this.setData({ draftWatermarkText: e.detail.value });
  },

  onCustomWatermarkTap() {
    if (!this.data.canCustomizeWatermark) {
      this.openWatermarkMembership();
    }
  },

  async onConfirmSettings() {
    const { draftWatermarkEnabled } = this.data;
    const draftWatermarkText = String(this.data.draftWatermarkText || '').trim();

    // 有自定义权限时才同步到服务器，避免本地VIP缓存和后端权限不一致时报错。
    if (this.data.canCustomizeWatermark) {
      try {
        wx.showLoading({ title: '保存中...', mask: true });

        await request.post('/watermark/user-config', {
          enabled: draftWatermarkEnabled ? 1 : 0,
          customText: draftWatermarkText
        });

        // 只有服务器确认成功后才提交离线配置；失败时保留原配置和待重试输入。
        storage.set(storage.KEYS.WATERMARK_ENABLED, draftWatermarkEnabled);
        storage.set(storage.KEYS.WATERMARK_TEXT, draftWatermarkText);
        store.set('watermarkConfig', {
          ...(store.get('watermarkConfig', null) || {}),
          enabled: draftWatermarkEnabled,
          text: draftWatermarkText
        });

        wx.hideLoading();
        this.setData({
          watermarkEnabled: draftWatermarkEnabled,
          watermarkText: draftWatermarkText,
        });
        this.onCloseAllPanels();
        wx.showToast({ title: '设置已保存', icon: 'success' });
      } catch (e) {
        wx.hideLoading();
        console.error('[profile] 保存水印配置失败', e);
        if (e && e.message && e.message.indexOf('VIP') !== -1) {
          // 权限已被服务器撤回，旧的关闭水印缓存不能继续用于导出。
          store.set('watermarkConfigLoaded', false);
          store.set('canCustomizeWatermark', false);
          store.set('watermarkConfig', {
            enabled: true, text: '', isVip: false, canCustomize: false
          });
          storage.remove(storage.KEYS.WATERMARK_ENABLED);
          storage.remove(storage.KEYS.WATERMARK_TEXT);
          this.setData({
            isVip: false,
            canCustomizeWatermark: false,
            watermarkPrivilegeLoaded: true,
            watermarkEnabled: true,
            watermarkText: '',
            draftWatermarkEnabled: true,
            draftWatermarkText: '',
          });
          await this.syncWatermarkConfigFromServer();
          this.onCloseAllPanels();
          wx.showToast({ title: '仅VIP可自定义水印', icon: 'none' });
          return;
        }
        wx.showToast({ title: '保存失败，请重试', icon: 'error' });
      }
    } else {
      this.onCloseAllPanels();
    }
  },

  loadWatermarkSetting() {
    const enabled = storage.get(storage.KEYS.WATERMARK_ENABLED, null);
    const text = storage.get(storage.KEYS.WATERMARK_TEXT, '');
    this.setData({ 
      watermarkEnabled: enabled !== false,
      watermarkText: text,
    });
  },

  syncWatermarkConfigFromServer() {
    const sessionId = storage.get(storage.KEYS.SESSION_ID, '');
    if (!sessionId) return Promise.resolve(null);

    return request.get('/watermark/user-config')
      .then((config) => {
        if (!config) return null;
        const canCustomizeWatermark = !!config.canCustomize;
        const watermark = config.watermark || {};
        const app = getApp && getApp();
        const mergedWatermark = {
          ...(store.get('watermarkConfig', null) || {}),
          ...watermark,
          isVip: !!config.isVip,
          canCustomize: canCustomizeWatermark
        };

        if (app && app.globalData) {
          app.globalData.watermarkConfig = {
            ...(app.globalData.watermarkConfig || {}),
            ...mergedWatermark
          };
          app.globalData.watermarkConfigLoaded = true;
        }
        store.set('appName', config.appName || store.get('appName', ''));
        store.set('watermarkConfig', mergedWatermark);
        store.set('canCustomizeWatermark', canCustomizeWatermark);

        const nextData = {
          isVip: !!config.isVip,
          canCustomizeWatermark,
          watermarkPrivilegeLoaded: true
        };
        nextData.watermarkEnabled = watermark.enabled !== false;
        nextData.watermarkText = watermark.text || '';
        nextData.draftWatermarkEnabled = watermark.enabled !== false;
        nextData.draftWatermarkText = watermark.text || '';
        storage.set(storage.KEYS.WATERMARK_ENABLED, nextData.watermarkEnabled);
        storage.set(storage.KEYS.WATERMARK_TEXT, nextData.watermarkText);
        this.setData(nextData);
        return config;
      })
      .catch(() => null);
  },

  // ─── 清除魔法痕迹 ───
  onClearTrace() {
    wx.showModal({
      title: '清除魔法痕迹',
      content: '将清除本地缓存和使用记录，确认继续？',
      success: (res) => {
        if (res.confirm) {
          wx.clearStorageSync();
          const tasks = this.getDefaultTasks();
          const gifts = this.getDefaultGifts();
          const pendingTaskCount = this.calcPendingTaskCount(false, tasks);
          this.setData({
            userInfo: null,
    isLoggedIn: false,
            stats: EMPTY_STATS,
            magicCount: 0,
            checkedIn: false,
            tasks,
            gifts,
            pendingTaskCount,
          });
          wx.showToast({ title: '已清除', icon: 'success' });
        }
      }
    });
  },

  // ─── 反馈 ───
  onFeedbackInput(e) {
    this.setData({ feedbackText: e.detail.value });
  },

  onSendFeedback() {
    if (!requireLogin()) return;
    const text = this.data.feedbackText.trim();
    if (!text) {
      wx.showToast({ title: '请先写下建议', icon: 'none' });
      return;
    }
    request.post('/feedback/submit', { content: text, category: 'SUGGESTION' })
      .then(() => {
        wx.showToast({ title: '小豆已经收到你的建议啦！', icon: 'success' });
        this.setData({ feedbackText: '' });
      })
      .catch(() => {
        wx.showToast({ title: '发送失败，请重试', icon: 'none' });
      });
  },

  // ─── 其他导航 ───
  onEditProfile() {
    if (!requireLogin()) return;
    wx.navigateTo({ url: '/pages/edit-profile/edit-profile' });
  },

  onNotifications() {
    if (!requireLogin()) return;
    wx.navigateTo({ url: '/pages/notifications/notifications' });
  },

  onVip() {
    this.navigateToVipTab(this.data.creditMode ? 'credits' : 'vip');
  },

  onGoHistory() {
    if (!requireLogin()) return;
    wx.navigateTo({ url: '/pages/history/history' });
  },

  onGoDraft() {
    if (!requireLogin()) return;
    wx.navigateTo({ url: '/pages/draft/draft' });
  },

  onGoMyPatterns() {
    if (!requireLogin()) return;
    wx.switchTab({ url: '/pages/my-patterns/my-patterns' });
  },

  onLogout() {
    wx.showModal({
      title: '退出登录',
      content: '确认退出登录？',
      success: (res) => {
        if (res.confirm) {
          storage.clearSession();
          storage.remove(storage.KEYS.VIP_EXPIRE);
          this.setData({
            userInfo: null,
    isLoggedIn: false,
            stats: EMPTY_STATS,
            isVip: false,
            phone: '',
            pendingTaskCount: 0,
          });
          wx.showToast({ title: '已退出登录', icon: 'success' });
        }
      }
    });
  },

});
