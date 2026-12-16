const app = getApp();
const db = wx.cloud.database();
Page({
  data: {
    totalDuration: 0
  },
  onShow() {
    this.getUserBalance();
  },
  async getUserBalance() {
    const openid = app.globalData.openid;
    if (!openid) return;
    try {
      const res = await db.collection("user_balance")
        .where({ openid: openid })
        .get();
      if (res.data.length > 0) {
        this.setData({
          totalDuration: res.data[0].balance || 0
        });
      } else {
        this.setData({ totalDuration: 0 });
      }
    } catch (err) {
      console.error("加载余额失败", err);
      wx.showToast({ title: "加载余额失败", icon: "none" });
    }
  },
  gotoDurationDetail() {
    wx.navigateTo({
      url: "/pages/durationDetail/durationDetail"
    })
  }
})

