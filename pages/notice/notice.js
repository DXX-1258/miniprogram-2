const app = getApp()
const notices = require('../../services/notices')

const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'fund', label: '资金' },
  { key: 'biz', label: '业务' }
]

Page({
  data: {
    list: [],
    filtered: [],
    filter: 'all',
    loading: true
  },

  onShow() {
    if (!app.globalData.openid) {
      wx.showToast({ title: '请先登录', icon: 'none' })
      this.setData({ loading: false })
      return
    }
    this.load()
  },

  onPullDownRefresh() {
    this.load(() => wx.stopPullDownRefresh())
  },

  setFilter(e) {
    const filter = e.currentTarget.dataset.key
    this.setData({ filter, filtered: this.applyFilter(this.data.list, filter) })
  },

  applyFilter(list, filter) {
    if (filter === 'all') return list
    return list.filter(n => n.category === filter)
  },

  // 时间文案：今天显示时分，昨天显示"昨天"，更早显示日期
  formatTime(ms) {
    if (!ms) return ''
    const d = new Date(ms)
    if (isNaN(d.getTime())) return ''
    const now = new Date()
    const pad = n => (n < 10 ? '0' + n : '' + n)
    const hm = pad(d.getHours()) + ':' + pad(d.getMinutes())
    if (d.toDateString() === now.toDateString()) return '今天 ' + hm
    const yesterday = new Date(now.getTime() - 86400000)
    if (d.toDateString() === yesterday.toDateString()) return '昨天 ' + hm
    if (d.getFullYear() === now.getFullYear()) return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate()
  },

  async load(done) {
    this.setData({ loading: true })
    try {
      const list = (await notices.loadAll()).map(n => Object.assign({}, n, { timeText: this.formatTime(n.now) }))
      this.setData({
        list,
        filtered: this.applyFilter(list, this.data.filter),
        loading: false
      })
    } catch (e) {
      this.setData({ loading: false })
      wx.showToast({ title: '加载失败，请下拉刷新', icon: 'none' })
    } finally {
      if (done) done()
    }
  },

  // 点击通知：标记已读，资金通知可去余额明细，业务通知可去对应页
  tapNotice(e) {
    const id = e.currentTarget.dataset.id
    const item = this.data.list.find(n => n.id === id)
    if (!item) return
    if (item.unread) {
      notices.markRead(id)
      this.setData({
        list: this.data.list.map(n => n.id === id ? { ...n, unread: false } : n),
        filtered: this.data.filtered.map(n => n.id === id ? { ...n, unread: false } : n)
      })
    }
    if (item.category === 'fund' && item.ref) {
      wx.navigateTo({ url: '/pages/durationDetail/durationDetail' })
    } else if (item.type === 'verify_pass' || item.type === 'verify_reject') {
      wx.navigateTo({ url: '/pages/verify/verify' })
    } else if (item.type === 'feedback') {
      // 反馈通知不重复跳转到提交页，仅标记已读
    } else if (item.type === 'feedback_reply' || item.type === 'service') {
      // 客服回复直接进客服会话，能看到完整上下文并继续聊
      wx.navigateTo({ url: '/pages/chatDetail/chatDetail?targetOpenid=jh_service' })
    }
  },

  // 全部标为已读
  markAllRead() {
    if (!this.data.list.some(n => n.unread)) {
      return wx.showToast({ title: '没有未读通知', icon: 'none' })
    }
    notices.markAllRead(this.data.list)
    this.setData({
      list: this.data.list.map(n => ({ ...n, unread: false })),
      filtered: this.data.filtered.map(n => ({ ...n, unread: false }))
    })
    wx.showToast({ title: '已全部标为已读', icon: 'success' })
  },

  goService() {
    wx.navigateTo({ url: '/pages/chatDetail/chatDetail?targetOpenid=jh_service' })
  }
})
