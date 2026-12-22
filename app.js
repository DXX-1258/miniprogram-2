App({
  onLaunch() {
    // 云开发初始化
    wx.cloud.init({
      env: "cloud1-9gy1gbam9be06658"
    })
    // 读取缓存，赋值给全局
    const userInfo = wx.getStorageSync('userInfo') || null;
    this.globalData.userInfo = userInfo
    this.globalData.openid = userInfo ? userInfo.openid : ""
    // userRole 默认 taker，你后面可以根据数据库修改
    // 预热订阅消息模板 ID（可选功能，失败不影响启动）
    try { require('./services/subscribe').preload() } catch (e) { console.warn('订阅消息未就绪', e) }
  },

  // 全局登录校验函数
  checkLogin() {
    const userInfo = this.globalData.userInfo
    if (!userInfo || !userInfo.openid) {
      wx.redirectTo({
        url: '/pages/login/login'
      })
      return false
    }
    return true
  },

  // 只保留这一处 globalData
  globalData: {
    userInfo: null,
    openid: "",
    userRole: 'taker'
  }
})