const request = require('../utils/request');
const storage = require('../utils/storage');
const beta = require('../utils/ai-beta');
const credits = require('../utils/style-credits');
const session = () => storage.get(storage.KEYS.SESSION_ID, '');

module.exports = function withTempBeta(page) {
  return Object.assign({}, page, {
    data: Object.assign({}, page.data, {
      tempAiBeta: true, stopped: false, paidTask: false, settlementReviewRequired: false,
      aiPreviewStatus: beta.AI_PREVIEW_PENDING, aiPreviewStatusLabel: '等待生成',
      patternStatus: '', patternStatusLabel: '',
      statusText: '任务已提交，正在等待生成 AI 参考图', betaError: '', styleName: '', creditLabel: ''
    }),
    onLoad(options) {
      this._betaAlive = true;
      this._betaVisible = false;
      this._betaOwner = session();
      this._betaStartedAt = Date.now();
      this._betaEpoch = 0;
      this._betaReviewRequired = false;
      const info = wx.getWindowInfo ? wx.getWindowInfo() : {};
      this.setData({ taskId: options.taskId || '', betaTopInset: (Number(info.statusBarHeight) || 24) + 48 });
    },
    onShow() {
      if (!this._betaAlive) return;
      this._betaVisible = true;
      this._betaEpoch++;
      if (!this.data.taskId || !session() || session() !== this._betaOwner) { this._invalidateBetaTask(); return; }
      if (this.data.stopped) {
        if (this._betaReviewRequired) return this.onRefreshBetaTask();
        return;
      }
      return this.pollBetaTask(this._betaEpoch);
    },
    onHide() { this._betaVisible = false; this._betaEpoch++; clearTimeout(this._betaTimer); },
    onUnload() { this._betaAlive = false; this.onHide(); },
    _betaPollCurrent(epoch) {
      return this._betaAlive && this._betaVisible && epoch === this._betaEpoch
        && !!this._betaOwner && session() === this._betaOwner;
    },
    _invalidateBetaTask() {
      this._betaReviewRequired = false;
      this.stopBetaPolling('任务不可用，请登录后从生成历史进入');
      this.setData({ taskId: '', styleName: '', creditLabel: '', creditStatus: '', betaError: '', paidTask: false, settlementReviewRequired: false,
        aiPreviewStatus: '', aiPreviewStatusLabel: '暂不可用', patternStatus: '', patternStatusLabel: '' });
    },
    stopBetaPolling(message) {
      this._betaEpoch++;
      clearTimeout(this._betaTimer);
      this.setData({ stopped: true, statusText: message });
    },
    async pollBetaTask(epoch) {
      if (!this._betaAlive || !this._betaVisible || epoch !== this._betaEpoch || this.data.stopped) return;
      if (!session() || session() !== this._betaOwner) { this._invalidateBetaTask(); return; }
      if (Date.now() - this._betaStartedAt >= beta.MAX_POLL_MS) { this.stopBetaPolling('等待时间较长，可稍后在我的图纸查看结果。离开页面后会继续处理，不会重复扣费。'); return; }
      try {
        const taskId = this.data.taskId;
        const task = await request.get('/ai/task/' + encodeURIComponent(taskId));
        if (!this._betaPollCurrent(epoch) || this.data.taskId !== taskId) return;
        if (task && task.taskId != null && task.taskId !== taskId) {
          this.stopBetaPolling('返回的任务与当前图纸不符，请重新查看结果。');
          return;
        }
        const aiPreviewStatus = beta.aiPreviewStatusOf(task);
        const patternStatus = beta.patternStatusOf(task);
        this._betaReviewRequired = credits.isSettlementReviewRequired(task);
        this.setData(Object.assign(credits.taskCreditSummary(task), {
          aiPreviewStatus,
          paidTask: task.billingMode === credits.PAID_PASS,
          settlementReviewRequired: this._betaReviewRequired,
          aiPreviewStatusLabel: aiPreviewStatus === beta.AI_PREVIEW_PENDING ? '等待生成'
            : (aiPreviewStatus === beta.AI_PREVIEW_GENERATING ? '正在生成'
              : (aiPreviewStatus === beta.AI_PREVIEW_READY ? '已生成' : '生成失败')),
          patternStatus,
          patternStatusLabel: this._betaReviewRequired ? '' : patternStatus === beta.PATTERN_COMPILING ? '等待或正在制作'
            : (patternStatus === beta.PATTERN_READY ? '体验图纸已生成'
              : (patternStatus === beta.PATTERN_FAILED ? '本次未生成体验图纸' : ''))
        }));
        if (aiPreviewStatus === beta.AI_PREVIEW_READY) {
          const hasReference = beta.aiPreviewReady(task);
          const conversion = beta.retainedConversionStatus(task);
          if (!hasReference && !beta.experienceGridReady(task) && !conversion) {
            this.stopBetaPolling(task.mediaTemporarilyUnavailable
              ? '生成已完成，图片暂时无法读取。请稍后刷新当前任务。'
              : '当前任务暂时没有可显示的结果，请稍后从我的图纸查看');
            return;
          }
          this.stopBetaPolling(conversion ? '查看图纸制作进度' : hasReference ? 'AI 参考图已生成' : '体验图纸已就绪');
          const redirectEpoch = this._betaEpoch;
          wx.redirectTo({ url: '/pages/ai-result/ai-result?taskId=' + encodeURIComponent(this.data.taskId), fail: () => {
            if (this._betaPollCurrent(redirectEpoch)) this.setData({ betaError: '打开结果失败，请从生成历史重试' });
          } });
          return;
        }
        if (aiPreviewStatus === beta.AI_PREVIEW_FAILED) {
          const summary = credits.taskCreditSummary(task);
          this.stopBetaPolling(task.billingMode === 'BONUS_CREDITS' || task.billingMode === credits.PAID_PASS
            ? (summary.creditLabel ? '本次没有生成参考图。' : '结算待确认，请刷新历史和余额。')
            : '本次未生成成功；请刷新余额确认体验次数。');
          this.setData({ betaError: task.billingMode === credits.PAID_PASS
            ? '可用次数请在“次数与订单”查看。'
            : beta.friendlyError(task.errorMessage || '可更换图片后重试') });
          return;
        }
        if (this._betaReviewRequired) {
          this.stopBetaPolling(credits.settlementReviewMessage(task));
          this.setData({ aiPreviewStatusLabel: '待核对', betaError: '' });
          return;
        }
        if (!aiPreviewStatus) { this.stopBetaPolling('任务状态异常，请稍后从生成历史重试'); return; }
        this.setData({
          statusText: aiPreviewStatus === beta.AI_PREVIEW_PENDING
            ? '任务正在排队，可离开并稍后查看历史'
            : '正在生成 AI 参考图；完成后可查看预览，再决定是否制作图纸',
          betaError: ''
        });
      } catch (err) {
        if (!this._betaPollCurrent(epoch)) return;
        if (/UNAUTHORIZED|403|404/.test(String(err.message || ''))) { this.stopBetaPolling('任务不可用或登录已过期，请从自己的历史进入'); return; }
        this.setData({ betaError: beta.friendlyError(err) });
      }
      if (this._betaPollCurrent(epoch)) this._betaTimer = setTimeout(() => this.pollBetaTask(epoch), 3000);
    },
    onRefreshBetaTask() {
      if (!this._betaAlive || !this._betaVisible || !this.data.stopped || !this.data.taskId || session() !== this._betaOwner) return;
      clearTimeout(this._betaTimer);
      this._betaStartedAt = Date.now();
      this.setData({ stopped: false, betaError: '', statusText: '正在刷新当前任务，不会重新提交生成。' });
      return this.pollBetaTask(++this._betaEpoch);
    },
    onViewPassOrders() {
      if (!this._betaAlive || !this._betaVisible || !this.data.paidTask || !this.data.stopped
          || !session() || session() !== this._betaOwner || this._openingOrders) return;
      const epoch = this._betaEpoch;
      this._openingOrders = true;
      wx.navigateTo({ url: '/pages/vip/vip?tab=credits',
        fail: () => {
          if (this._betaPollCurrent(epoch)) this.setData({ betaError: '无法打开次数与订单，请稍后重试。' });
        },
        complete: () => { this._openingOrders = false; }
      });
    },
    onGoHistory() {
      if (!this._betaAlive || !this._betaVisible) return;
      const owner = session();
      // Invalidate the poll at the user's leave intent, before onHide arrives.
      this.onHide();
      const epoch = this._betaEpoch;
      wx.switchTab({ url: '/pages/my-patterns/my-patterns', fail: () => {
        if (!this._betaAlive || epoch !== this._betaEpoch || session() !== owner) return;
        this._betaVisible = true;
        this.setData({ betaError: '暂时无法打开我的图纸，请重试' });
        if (!this.data.stopped && this._betaPollCurrent(epoch)) this.pollBetaTask(epoch);
      } });
    }
  });
};
