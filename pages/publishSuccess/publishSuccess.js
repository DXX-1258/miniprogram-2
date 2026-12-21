const api = require('../../services/api')

const LABELS = { fast: '快令', art: '艺令', business: '商令' }

Page({
  data: { info: null },
  onLoad(options) {
    const info = wx.getStorageSync('jh_last_publish') || null
    if (!info) return
    const money = n => api.money(n)
    this.setData({
      info: {
        ...info,
        categoryLabel: LABELS[info.category] || '江湖令',
        modeLabel: info.taskMode === 'online' ? '线上 · 全国' : '线下 · ' + info.city,
        total: Number(info.boys) + Number(info.girls),
        unitText: money(info.unitFen),
        fenText: money(info.fen)
      }
    })
    try { wx.removeStorageSync('jh_last_publish') } catch (e) {}
  },
  goOngoing() {
    wx.navigateTo({ url: '/pages/ongoing/ongoing' })
  },
  goPublishAgain() {
    wx.navigateTo({ url: '/pages/publishSelect/publishSelect' })
  },
  goHome() {
    wx.switchTab({ url: '/pages/index/index' })
  }
})
