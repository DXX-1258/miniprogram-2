Page({
  data: {
    pubImg: "/images/circle-publish.png",
    recImg: "/images/circle-receive.png"
  },

  goSetting() {
    wx.navigateTo({
      url: '/pages/setting/setting'
    });
  },

  // 发布按钮按下变暗
  onPressPub() {
    this.setData({
      pubImg: "/images/circle-publish-dark.png"
    })
  },
  // 松开发布按钮 → 跳转类型选择页
  onCancelPub() {
    this.setData({
      pubImg: "/images/circle-publish.png"
    })
    setTimeout(() => {
      wx.navigateTo({
        url: "/pages/publishSelect/publishSelect"
      })
    }, 80)
  },

  // 领取按钮
  onPressRec() {
    this.setData({
      recImg: "/images/circle-receive-dark.png"
    })
  },
  onCancelRec() {
    this.setData({
      recImg: "/images/circle-receive.png"
    })
    setTimeout(() => {
      wx.navigateTo({
        url: '/pages/taskList/taskList'
      });
    }, 80)
  }


})