const features = require('../../services/local-features')

Page({
  data: { list: [] },
  onShow() { this.load() },

  load() {
    const list = features.getFavoriteSnapshots().map(item => ({
      ...item,
      timeText: item.savedAt ? this.formatTime(item.savedAt) : ''
    }))
    this.setData({ list })
  },

  formatTime(ts) {
    const d = new Date(ts)
    const p = n => (n < 10 ? '0' + n : '' + n)
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
  },

  goTask(e) {
    const id = e.currentTarget.dataset.id
    // 收藏快照不做实时校验，尝试打开详情；若任务已下架，详情页会给出提示。
    wx.navigateTo({
      url: '/pages/taskDetail/taskDetail?taskId=' + encodeURIComponent(id),
      fail: () => wx.showToast({ title: '该任务可能已下架', icon: 'none' })
    })
  },

  removeFav(e) {
    const id = e.currentTarget.dataset.id
    wx.showModal({
      title: '取消收藏',
      content: '确定移除这条收藏吗？',
      success: res => {
        if (!res.confirm) return
        features.removeFavorite(id)
        this.load()
        wx.showToast({ title: '已移除', icon: 'none' })
      }
    })
  },

  goMarket() {
    wx.navigateTo({ url: '/pages/taskList/taskList' })
  }
})
