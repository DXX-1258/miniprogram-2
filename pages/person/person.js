const app = getApp();
const db = wx.cloud.database();
const tasks = require('../../services/tasks');
Page({
  data: {
    userName: "",
    userAvatar: "/images/个人中心.png",
    userIntro: "", // 个人简介
    isOtherUser: false, // 是否是查看别人主页
    targetOpenid: "",
    ongoingCount: 0   // 进行中任务数（角标）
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
  // 获取【自己】的信息（缓存）
  getUserInfo() {
    const userInfo = wx.getStorageSync("userInfo");
    console.log("缓存用户信息：", userInfo);
    if (userInfo) {
      this.setData({
        userName: userInfo.name || "微信用户",
        userIntro: userInfo.intro || "",
        userAvatar: userInfo.avatar || "/images/个人中心.png"
      });
    }
  },
  // 获取【别人】的用户信息，从user集合查询
  async getOtherUserInfo(openid) {
    const res = await db.collection("user").where({ _openid: openid }).get();
    if (res.data.length > 0) {
      const info = res.data[0];
      this.setData({
        userName: info.name || "微信用户",
        userIntro: info.intro || "这个人还没有填写简介",
        userAvatar: info.avatar || "/images/个人中心.png"
      })
    } else {
      wx.showToast({ title: "未找到该用户", icon: "none" })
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
  }
  
});
