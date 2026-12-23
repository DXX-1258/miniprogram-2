const app = getApp();
const notices = require('../../services/notices');

const POLL_INTERVAL = 5000; // 会话列表轮询间隔（毫秒）

Page({
  data: {
    chatList: [],
    myOpenid: "",
    loading: true,
    totalUnread: 0,
    noticeUnread: 0,
    noticePreview: ''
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
    this.loadNotice();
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
    this.pollTimer = setInterval(() => {
      this.loadChatSession();
      this.loadNotice();
    }, POLL_INTERVAL);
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

      this.setData({
        chatList: list,
        loading: false,
        totalUnread
      });

      // 云端没拼出昵称/头像的，前端自己补
      this.hydrateProfiles(list);

      // tabBar 角标 = 聊天未读 + 系统通知未读
      this.updateTabBadge(totalUnread + this.data.noticeUnread);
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
