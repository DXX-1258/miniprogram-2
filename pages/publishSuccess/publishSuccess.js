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
        modeLabel: info.taskMode === 'online'
          ? '线上 · 全国'
          : '线下 · ' + ([info.city, info.school].filter(Boolean).join(' · ') || '同城'),
        placeText: [info.city, info.school].filter(Boolean).join(' · '),
        total: info.single ? 1 : Number(info.boys) + Number(info.girls),
        // 单人任务的性别要求按男女名额还原成一句人话
        single: !!info.single,
        genderLimitText: info.single
          ? (Number(info.boys) > 0 && Number(info.girls) > 0 ? '性别不限' : Number(info.boys) > 0 ? '只限男生' : '只限女生')
          : '',
        unitText: money(info.unitFen),
        fenText: money(info.fen),
        // 加急：成功页多给一行说明，加急费已含在冻结总额里
        taskUrgent: !!info.urgent,
        urgentText: info.urgent ? money(info.urgentFen) + ' 江湖币（已含在冻结额内）' : ''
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
