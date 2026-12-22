const tasks = require('../../services/tasks')
Page({
  data: { task: null, message: '正在核对领取记录…' },
  onLoad(options) {
    this.taskId = options.taskId
    this.legacy = options.legacy === '1'
  },
  async onShow() {
    // 不使用上个账号或上次进入时缓存的描述。
    const token = this.token = (this.token || 0) + 1
    const uid = getApp().globalData.openid
    this.setData({ task:null, message:'正在核对领取记录…' })
    try {
      const task = await tasks.detail(this.taskId, this.legacy)
      if (token !== this.token) return
      if (!task || uid !== getApp().globalData.openid) {
        this.setData({ message:tasks.denied })
        return
      }
      this.setData({ task, message:'' })
    } catch (err) {
      if (token === this.token) this.setData({ message:'无法核对领取记录，请返回后重试' })
    }
  },
  onHide() {
    this.token++
    this.setData({ task:null })
  },
  goOwnerProfile(e) {
    const openid = e.currentTarget.dataset.openid
    if (!openid) return
    wx.navigateTo({ url: '/pages/userProfile/userProfile?openid=' + encodeURIComponent(openid) })
  }
})
