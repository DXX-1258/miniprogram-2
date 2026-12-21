const features = require('../../services/local-features')

Page({
  onLoad() {
    features.markGuideSeen()
    features.bump('guideRead')
  },
  goBack() {
    wx.navigateBack({
      delta: 1,
      fail: () => wx.switchTab({ url: '/pages/index/index' })
    })
  }
})
