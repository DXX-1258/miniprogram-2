const app = getApp();
const notices = require('../../services/notices');
const api = require('../../services/api');
const sound = require('../../services/sound');

const POLL_INTERVAL = 5000; // 会话列表轮询间隔（毫秒）

Page({
  data: {
    chatList: [],
    myOpenid: "",
    loading: true,
    totalUnread: 0,
    noticeUnread: 0,
    noticePreview: '',
    serviceLastText: '',
    serviceUnread: 0,
    serviceTimeText: '',
    verifyCards: []
  },

  onShow() {
    const userInfo = app.globalData.userInfo || wx.getStorageSync("userInfo") || {};
    const myOpenid = app.globalData.openid || userInfo.openid || "";

    if (!myOpenid) {
      this.setData({ loading: false });
      return;
    }

    this.setData({ myOpenid });
    this.loadChatSession();
    this.loadService();
    this.loadNotice();
    this.loadVerifyCards();
    this.checkReviewPrompt();
    this.startPolling();
  },

  onHide() {
    this.stopPolling();
  },

  onUnload() {
    this.stopPolling();
  },

  onPullDownRefresh() {
    this.loadChatSession();
    this.loadNotice(() => wx.stopPullDownRefresh());
    this.loadVerifyCards();
  },

  /* ------------------------- 系统通知 ------------------------- */

  async loadNotice(done) {
    try {
      const list = await notices.loadAll();
      const unread = list.filter(n => n.unread).length;
      // 取最新一条未读作为预览文案
      const latest = list.find(n => n.unread) || list[0];
      const preview = latest
        ? (latest.title + (latest.amountText ? '  ' + latest.amountText : ''))
        : '到账 · 冻结 · 客服 · 投诉提醒';
      this.setData({ noticeUnread: unread, noticePreview: preview });
      // 系统通知未读并入底部「消息」tab 角标
      this.updateTabBadge(this.data.totalUnread + unread);
    } catch (e) {
      console.error('加载系统通知失败', e);
    }
    if (done) done();
  },

  goNotice() {
    wx.navigateTo({ url: '/pages/notice/notice' });
  },

  startPolling() {
    if (this.pollTimer) return;
    this.pollTick = 0;
    this.pollTimer = setInterval(() => {
      this.loadChatSession();
      this.loadService();
      this.loadNotice();
      this.pollTick = (this.pollTick || 0) + 1;
      if (this.pollTick % 4 === 0) this.loadVerifyCards();
    }, POLL_INTERVAL);
  },

  /* ------------------------- 待验收任务卡片 ------------------------- */
  // 云端读取我发布的、已有侠客提交凭证但尚未验收的任务，不依赖微信订阅消息模板
  async loadVerifyCards() {
    try {
      const rows = await api.call('list', { scope: 'mine' });
      const cards = [];
      (rows || []).forEach(t => {
        const waiting = (t.members || []).filter(m => m.proof && !m.settled);
        if (!waiting.length) return;
        cards.push({
          taskId: t.id,
          title: t.title || '江湖令任务',
          count: waiting.length,
          memberUid: waiting[0].uid,
          peerName: waiting[0].peerName || '侠客'
        });
      });
      this.setData({ verifyCards: cards });
    } catch (e) {
      // 轮询失败静默，不打扰用户
    }
  },

  goVerify(e) {
    const { taskid, member } = e.currentTarget.dataset;
    if (!taskid) return;
    wx.navigateTo({
      url: '/pages/taskPublishedList/taskPublishedList?taskId=' + encodeURIComponent(taskid) +
        (member ? '&member=' + encodeURIComponent(member) : '')
    });
  },

  /* ------------------------- 互评弹窗提醒 ------------------------- */
  // 雇主：只在整单完成（所有侠客都结清）后提醒一次，可一键批量评价；不再逐人打扰。
  // 侠客：自己的报酬结清后评价雇主，一对一，每个任务只提醒一次。
  async checkReviewPrompt() {
    if (this.reviewPromptShown) return;
    try {
      const mine = await api.call('list', { scope: 'mine', history: true });
      const done = (mine || []).find(t => t.state === 'DONE' &&
        !wx.getStorageSync('jh_review_done_prompt_' + t.id));
      if (done) {
        this.reviewPromptShown = true;
        wx.setStorageSync('jh_review_done_prompt_' + done.id, 1);
        wx.showModal({
          title: '任务已完成，评价本次合作？',
          content: '一次给整单打分，一键评价所有已结算侠客；需要的话也可单独调整某一位。',
          confirmText: '去评价', cancelText: '稍后',
          success: r => {
            if (r.confirm) {
              wx.navigateTo({ url: '/pages/review/review?taskId=' + encodeURIComponent(done.id) });
            }
          }
        });
        return;
      }
      const rows = await api.call('list', { scope: 'joined', history: true });
      const target = (rows || []).find(t => t.state === 'DONE' && t.me && t.me.settled &&
        !wx.getStorageSync('jh_review_prompted_taker_' + t.id));
      if (!target) return;
      this.reviewPromptShown = true;
      wx.setStorageSync('jh_review_prompted_taker_' + target.id, 1);
      wx.showModal({
        title: '雇主已验收，去评价一下？',
        content: '报酬已到账，给雇主打个分，让更多侠客放心接单。',
        confirmText: '去评价', cancelText: '稍后',
        success: r => {
          if (r.confirm) {
            wx.navigateTo({
              url: '/pages/review/review?taskId=' + encodeURIComponent(target.id) +
                '&target=' + encodeURIComponent(target.owner || '') +
                '&role=' + encodeURIComponent('侠客评雇主')
            });
          }
        }
      });
    } catch (e) {}
  },

  stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  },

  /* ------------------------- 会话列表 ------------------------- */

  // 会话列表由云函数返回，昵称头像已经在服务端拼好了，前端不用再一个个查用户
  async loadChatSession(done) {
    try {
      const res = await wx.cloud.callFunction({
        name: "chat",
        data: { action: "sessions" }
      });

      const r = res.result || {};
      if (!r.success) throw new Error(r.msg || "加载会话失败");

      const list = (r.data || []).map(item => {
        return Object.assign({}, item, {
          letter: (item.nickName || "微").charAt(0),
          timeText: this.formatListTime(item.lastTime)
        });
      });

      const totalUnread = list.reduce((sum, i) => sum + (i.unread || 0), 0);

      // 私聊新消息提示音：停在本页时全局轮询不响，由本页负责
      if (this.chatReady) {
        const seen = this.chatSeenTimes || (this.chatSeenTimes = {});
        list.forEach(it => {
          const ms = this.timeMs(it.lastTime);
          const prev = seen[it._id] || 0;
          if (ms > prev) {
            seen[it._id] = ms;
            if (Number(it.unread) > 0) sound.play("msg_" + it._id + "_" + ms);
          }
        });
      } else {
        const seen = this.chatSeenTimes = {};
        list.forEach(it => { seen[it._id] = this.timeMs(it.lastTime); });
        this.chatReady = true;
      }

      this.setData({
        chatList: list,
        loading: false,
        totalUnread
      });

      // 云端没拼出昵称/头像的，前端自己补
      this.hydrateProfiles(list);

      // tabBar 角标 = 聊天未读 + 系统通知未读 + 客服未读
      this.updateTabBadge(totalUnread + this.data.noticeUnread + this.data.serviceUnread);
    } catch (err) {
      console.error("加载会话列表失败", err);
      this.setData({ loading: false });
    }

    if (done) done();
  },

  /* ------------------------- 头像 / 昵称兜底 ------------------------- */
  // 场景：chat 云函数旧版本只返回会话原始数据，没有拼对方昵称头像。
  // 这里用已部署的 jhUser.getTrust 补，结果按 openid 缓存在内存里，轮询不会重复请求。

  async hydrateProfiles(list) {
    if (!this.profileCache) this.profileCache = {};
    const need = [];
    (list || []).forEach(it => {
      const t = it.targetOpenid;
      if (!t) return;
      if (this.profileCache[t]) return;                       // 已经查过
      if (it.avatarUrl && it.nickName && it.nickName !== "微信用户") return; // 云端已给全
      if (need.indexOf(t) === -1) need.push(t);
    });

    if (!need.length) {
      this.applyProfiles();
      return;
    }

    // 一轮最多补 6 个，避免同时打太多云函数
    const batch = need.slice(0, 6);
    await Promise.all(batch.map(t => this.fetchProfile(t)));
    this.applyProfiles();
  },

  async fetchProfile(openid) {
    try {
      const res = await wx.cloud.callFunction({
        name: "jhUser",
        data: { op: "getTrust", params: { openid, skip: 0 } }
      });
      const r = res.result || {};
      const profile = r.success && r.data && r.data.profile;
      this.profileCache[openid] = profile || { name: "", avatarUrl: "" };
    } catch (e) {
      // 失败也记一笔，避免每 5 秒重试一次
      this.profileCache[openid] = { name: "", avatarUrl: "" };
      console.warn("[message] 补昵称头像失败", openid, e);
    }
  },

  applyProfiles() {
    const cache = this.profileCache || {};
    const list = (this.data.chatList || []).map(it => {
      const p = cache[it.targetOpenid];
      if (!p) return it;

      const nameOk = it.nickName && it.nickName !== "微信用户";
      const name = nameOk ? it.nickName : (p.name || it.nickName || "微信用户");
      const score = it.trustScore;
      const trustScore = (score === null || score === undefined)
        ? (Number.isFinite(p.trustScore) ? p.trustScore : null)
        : score;

      return Object.assign({}, it, {
        nickName: name,
        letter: name.charAt(0),
        avatarUrl: it.avatarUrl || p.avatarUrl || "",
        verified: it.verified || !!p.verified,
        trustScore
      });
    });
    this.setData({ chatList: list });
  },

  // 把未读总数显示在底部「消息」tab 上（tabBar 第 2 个，index 为 1）
  timeMs(v) {
    if (!v) return 0;
    const d = v instanceof Date ? v : new Date(v);
    const ms = d.getTime();
    return isNaN(ms) ? 0 : ms;
  },

  updateTabBadge(count) {
    if (count > 0) {
      wx.setTabBarBadge({
        index: 1,
        text: count > 99 ? "99+" : String(count),
        fail: () => {}
      });
    } else {
      wx.removeTabBarBadge({ index: 1, fail: () => {} });
    }
  },

  // 列表时间：今天只显示时分，昨天显示"昨天"，更早显示日期
  formatListTime(value) {
    if (!value) return "";
    const d = value instanceof Date ? value : new Date(value);
    if (isNaN(d.getTime())) return "";

    const now = new Date();
    const pad = n => (n < 10 ? "0" + n : "" + n);
    const hm = pad(d.getHours()) + ":" + pad(d.getMinutes());

    if (d.toDateString() === now.toDateString()) return hm;

    const yesterday = new Date(now.getTime() - 86400000);
    if (d.toDateString() === yesterday.toDateString()) return "昨天";

    if (d.getFullYear() === now.getFullYear()) {
      return d.getMonth() + 1 + "/" + d.getDate();
    }
    return d.getFullYear() + "/" + (d.getMonth() + 1) + "/" + d.getDate();
  },

  /* ------------------------- 跳转 ------------------------- */

  /* ------------------------- 官方客服会话 ------------------------- */
  // 仅客服新消息触发提示音；系统通知、资金流水、待验收卡片全部静音
  // 用 serviceSummary 取摘要，不会把客服未读清零（serviceList 会清）
  async loadService() {
    try {
      const res = await wx.cloud.callFunction({
        name: "chat",
        data: { action: "serviceSummary" }
      });
      const r = res && res.result || {};
      if (!r.success) return;
      const d = r.data || {};
      if (d.lastFrom === "admin" && this.serviceReady && d.lastAt > (this.lastServiceNow || 0)) {
        sound.play("svc_" + d.lastAt);
      }
      this.serviceReady = true;
      if (d.lastAt) this.lastServiceNow = d.lastAt;
      this.setData({
        serviceLastText: d.lastText || "",
        serviceUnread: Number(d.unreadUser) || 0,
        serviceTimeText: d.lastAt ? this.formatListTime(new Date(d.lastAt)) : ""
      });
      this.updateTabBadge(this.data.totalUnread + this.data.noticeUnread + (Number(d.unreadUser) || 0));
    } catch (e) {}
  },

  goServiceChat() {
    wx.navigateTo({ url: "/pages/serviceChat/serviceChat" });
  },

  goChat(e) {
    const { target, taskid } = e.currentTarget.dataset;
    if (!target) {
      wx.showToast({ title: "会话数据异常", icon: "none" });
      return;
    }
    let url = `/pages/chatDetail/chatDetail?targetOpenid=${target}`;
    if (taskid) url += `&taskId=${taskid}`;
    wx.navigateTo({ url });
  }
});
