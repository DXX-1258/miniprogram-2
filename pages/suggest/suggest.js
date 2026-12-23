const app = getApp()
const db = wx.cloud.database()
const notices = require('../../services/notices')

Page({
  data: {
    content: '',
    contact: '',
    kind: 'complaint',
    title: '投诉 · 建议'
  },

  onLoad(options) {
    if (options && options.kind === 'service') {
      this.setData({ kind: 'service', title: '客服留言' })
    }
  },

  onInputContent(e) {
    this.setData({ content: e.detail.value })
  },

  onInputContact(e) {
    this.setData({ contact: e.detail.value })
  },

  async getOpenid() {
    let openid = app.globalData && app.globalData.openid

    if (!openid) {
      const loginRes = await wx.cloud.callFunction({
        name: 'getOpenid'
      })
      openid = loginRes.result && loginRes.result.openid
      if (openid) {
        app.globalData.openid = openid
      }
    }

    return openid
  },

  async submit() {
    const { content, contact } = this.data

    if (!content || !content.trim()) {
      wx.showToast({ title: '请填写建议内容', icon: 'none' })
      return
    }

    wx.showLoading({ title: '提交中...' })

    try {
      const openid = await this.getOpenid()

      if (!openid) {
        wx.hideLoading()
        wx.showToast({ title: '请先登录后再提交', icon: 'none' })
        return
      }

      await db.collection('suggestion').add({
        data: {
          openid,
          kind: this.data.kind,
          content: content.trim(),
          contact: (contact || '').trim(),
          status: 'PENDING',
          reply: '',
          createTime: db.serverDate()
        }
      })

      // 写入系统通知：用户可在消息页看到「反馈已收到」提醒
      notices.notifyFeedback()

      wx.hideLoading()
      wx.showToast({ title: '提交成功' })
      this.setData({ content: '', contact: '' })
    } catch (err) {
      wx.hideLoading()
      console.error('提交建议失败：', err)
      wx.showToast({ title: '提交失败，请稍后重试', icon: 'none' })
    }
  }
})
