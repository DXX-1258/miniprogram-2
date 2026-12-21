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

      // tabBar 角标 = 聊天未读 + 系统通知未读
      this.updateTabBadge(totalUnread + this.data.noticeUnread);
    } catch (err) {
      console.error("加载会话列表失败", err);
      this.setData({ loading: false });
    }

    if (done) done();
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
