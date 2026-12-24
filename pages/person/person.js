const app = getApp();
const tasks = require('../../services/tasks');
const DEFAULT_AVATAR = "/images/个人中心.png";
Page({
  data: {
    userName: "",
    userAvatar: DEFAULT_AVATAR,
    userIntro: "", // 个人简介
    isOtherUser: false, // 是否是查看别人主页
    targetOpenid: "",
    ongoingCount: 0,  // 进行中任务数（角标）
    trustScore: null,
    trustCount: 0,
    verified: false
  },
  onLoad(options) {
    // 判断链接有没有openid参数：有=看别人主页
    if (options.openid) {
      this.setData({
        isOtherUser: true,
        targetOpenid: options.openid
      })
      this.getOtherUserInfo(options.openid);
    } else {
      this.setData({ isOtherUser: false })
      this.getUserInfo();
    }
  },
  // 云存储 fileID 需换成临时链接才能显示
  async avatarUrl(raw) {
    if (!raw) return DEFAULT_AVATAR;
    if (!String(raw).startsWith("cloud://")) return raw;
    try {
      const res = await wx.cloud.callFunction({ name: "getTempFileLink", data: { fileID: raw } });
      return (res.result && res.result.success && res.result.link) || DEFAULT_AVATAR;
    } catch (e) {
      return DEFAULT_AVATAR;
    }
  },
  applyUser(info, fallbackIntro) {
    const score = Number(info.trustScore);
    this.setData({
      userName: info.name || "微信用户",
      userIntro: info.intro || fallbackIntro || "",
      userAvatar: info.avatar || DEFAULT_AVATAR,
      trustScore: Number.isFinite(score) && score >= 0 ? score : null,
      trustCount: Number(info.trustCount) || 0,
      verified: info.verifyStatus === "APPROVED"
    });
    this.resolveAvatar(info.avatar);
  },
  async resolveAvatar(raw) {
    if (!raw) return;
    const url = await this.avatarUrl(raw);
    if (url && url !== raw) this.setData({ userAvatar: url });
  },
  // 获取【自己】的信息：先读缓存，再以云端为准
  async getUserInfo() {
    const cached = wx.getStorageSync("userInfo") || {};
    this.applyUser(cached, "");
    const openid = app.globalData.openid || cached.openid;
    if (!openid) return;
    try {
      const res = await wx.cloud.callFunction({ name: "getUserInfoById", data: { openid } });
      const info = res.result && res.result.success ? res.result.data : null;
      if (info) this.applyUser(info, "");
    } catch (e) {
      // 头像等辅助信息失败时仍显示缓存
    }
  },
  // 获取【别人】的用户信息：统一走云函数，集合名由云端决定
  async getOtherUserInfo(openid) {
    try {
      const res = await wx.cloud.callFunction({ name: "getUserInfoById", data: { openid } });
      const info = res.result && res.result.success ? res.result.data : null;
      if (info) this.applyUser(info, "这个人还没有留下简介");
      else wx.showToast({ title: "未找到该用户", icon: "none" });
    } catch (e) {
      wx.showToast({ title: "资料加载失败", icon: "none" });
    }
  },
  // 已发布/已领取任务跳转
  goToTaskDetail(e) {
    const taskType = e.currentTarget.dataset.type;
    if (!["published", "received"].includes(taskType)) {
      wx.showToast({ title: "参数错误", icon: "none" });
      return;
    }
    let targetUrl = "";
    if (taskType === "published") {
      targetUrl = `/pages/taskPublishedList/taskPublishedList`;
    } else if (taskType === "received") {
      targetUrl = `/pages/taskDetailList/taskDetailList?type=${taskType}`;
    }
    wx.navigateTo({ url: targetUrl });
  },
  gotoMyDuration() {
    wx.navigateTo({
      url: '/pages/myDuration/myDuration'
    });
  },
  goToSetting() {
    wx.navigateTo({
      url: '/pages/setting/setting?showEdit=1'
    });
  },
  onShow() {
    // 只有自己主页才刷新
    if (!this.data.isOtherUser) {
      this.getUserInfo();
      this.loadOngoingCount();
    }
  },
  // 统计进行中的任务数（我发布的 + 我领取的，排除已完成），用于入口角标
  async loadOngoingCount() {
    if (!app.globalData.openid) {
      this.setData({ ongoingCount: 0 });
      return;
    }
    try {
      const [mine, joined] = await Promise.all([
        tasks.list('mine'),
        tasks.list('joined')
      ]);
      const count = mine.items.filter(t => t.state !== 'DONE').length
        + joined.items.filter(t => t.state !== 'DONE').length;
      this.setData({ ongoingCount: count });
    } catch (e) {
      // 角标是辅助信息，失败不打扰用户
    }
  },
  goHistoryTask(){
    wx.navigateTo({
      url:"/pages/historyTask/historyTask"
    })
  },
  suggest() {
    wx.navigateTo({
      url: '/pages/suggest/suggest'
    })
  },
  goServiceMessage() {
    wx.navigateTo({
      url: '/pages/chatDetail/chatDetail?targetOpenid=jh_service'
    })
  },
  goGuide() {
    wx.navigateTo({ url: '/pages/guide/guide' })
  },
  goFavorite() {
    wx.navigateTo({ url: '/pages/favorite/favorite' })
  },
  goAchievement() {
    wx.navigateTo({ url: '/pages/achievement/achievement' })
  },
  goOngoing() {
    wx.navigateTo({ url: '/pages/ongoing/ongoing' })
  },
  goProfileEdit() {
    wx.navigateTo({ url: '/pages/profileEdit/profileEdit' })
  },
  goVerify() {
    wx.navigateTo({ url: '/pages/verify/verify' })
  },
  goMyTrust() {
    const openid = app.globalData.openid;
    if (!openid) return wx.showToast({ title: '请先登录', icon: 'none' });
    wx.navigateTo({ url: '/pages/userProfile/userProfile?openid=' + encodeURIComponent(openid) + '&self=1' })
  }
});
