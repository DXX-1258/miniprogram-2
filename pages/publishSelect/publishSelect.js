Page({
  goFast() {
    wx.navigateTo({
      url: "/pages/publish/publish"
    })
  },
  goArt() {
    wx.navigateTo({
      url: "/pages/publishArt/publishArt"
    })
  },
  goShop() {
    wx.navigateTo({
      url: "/pages/publishBusiness/publishBusiness"
    })
  }
})
