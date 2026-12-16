const app = getApp();
const db = wx.cloud.database()
Page({
  data: {
    chatList: [],
    myOpenid: ''
  },
  onShow() {
    this.loadChatSession()
  },
  // 加载会话列表
  async loadChatSession() {
    const myOpenid = app.globalData.openid
    if(!myOpenid) return
    this.setData({myOpenid})
    // 读取当前用户所有聊天会话
    const res = await db.collection("chat_session")
      .where({
        userList: db.command.all([myOpenid])
      })
      .orderBy("updateTime", "desc")
      .get()
    this.setData({chatList: res.data})
  },
  // 跳转到聊天详情页（原有跳转保留不变）
  goChat(e) {
    const targetOpenid = e.currentTarget.dataset.target
    wx.navigateTo({
      url: `/pages/chatDetail/chatDetail?targetOpenid=${targetOpenid}`
    })
  }
})
