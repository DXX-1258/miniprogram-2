const app = getApp()
const db = wx.cloud.database()
Page({
  data: {
    content: '',
    contact: ''
  },
  onInputContent(e) {
    this.setData({ content: e.detail.value })
  },
  onInputContact(e) {
    this.setData({ contact: e.detail.value })
  },
  async submit() {
    const { content, contact } = this.data
    if (!content.trim()) {
      wx.showToast({ title: '请填写建议内容', icon: 'none' })
      return
    }
    const openid = app.globalData.openid
    if (!openid) {
      wx.showToast({ title: '请先登录', icon: 'none' })
      return
    }
    try {
      await db.collection('suggestion').add({
        data: {
          openid,
          content: content.trim(),
          contact: contact.trim(),
          createTime: db.serverDate()
        }
      })
      wx.showToast({ title: '提交成功' })
      this.setData({ content: '', contact: '' })
    } catch (err) {
      console.error(err)
      wx.showToast({ title: '提交失败，请稍后重试', icon: 'none' })
    }
  }
})
