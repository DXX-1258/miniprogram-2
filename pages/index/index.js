const features = require('../../services/local-features')

Page({
  data: {
    pubImg: "/images/circle-publish.png",
    recImg: "/images/circle-receive.png"
  },

  onShow() {
    // 回到首页立刻刷一次底部消息红点（不等全局轮询的 8 秒）
    try { require('../../services/unread').kick() } catch (e) { }
    // 首次进入引导用户读江湖指南，只读一次，之后不再打扰。
    if (!features.guideSeen()) {
      wx.showModal({
        title: '欢迎来到江湖令',
        content: '初入江湖？先花一分钟读读「江湖指南」，了解三令玩法与江湖币规则。',
        confirmText: '去看看',
        cancelText: '稍后再说',
        success: res => {
          if (res.confirm) wx.navigateTo({ url: '/pages/guide/guide' })
          else features.markGuideSeen()
        }
      })
    }
  },

  goSetting() {
    wx.navigateTo({ url: '/pages/setting/setting' })
  },

  goPublish() {
    wx.navigateTo({ url: '/pages/publishSelect/publishSelect' })
  },

  goReceive() {
    wx.navigateTo({ url: '/pages/taskList/taskList' })
  }
})
