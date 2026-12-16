const app = getApp();
Page({
  data: {
    durationDetails: []
  },
  onShow() {
    this.loadDurationDetails();
  },
  async loadDurationDetails() {
    const openid = app.globalData.openid;
    if (!openid) return;
    try {
      const res = await wx.cloud.callFunction({
        name: "getBalanceLog",
        data: { openid }
      })
      if (res.result.success) {
        this.setData({
          durationDetails: res.result.list
        });
      } else {
        wx.showToast({ title: res.result.msg, icon: "none" });
      }
    } catch (err) {
      console.error("加载明细失败", err);
      wx.showToast({ title: "加载明细失败", icon: "none" });
    }
  },
  onPullDownRefresh() {
    this.loadDurationDetails().finally(() => {
      wx.stopPullDownRefresh();
    })
  }
});
