const user = require('../../services/user')

const TAGS = {
  employer: ['守时', '靠谱', '沟通顺畅', '爽快', '态度好', '未按约完成', '沟通困难', '迟到', '不符描述'],
  taker: ['守时', '靠谱', '沟通顺畅', '认真细致', '爽快', '态度好', '未按约完成', '沟通困难', '迟到', '不符描述']
}

Page({
  data: {
    pending: [], pendingIndex: 0,
    taskId: '', target: '', targetName: '', role: '',
    stars: 5, starsArr: [1, 2, 3, 4, 5],
    tags: [], tagOptions: [], comment: '', submitting: false, loading: true
  },

  refreshTags() {
    this.setData({
      tagOptions: this.data.tagOptions.map(t => ({
        label: typeof t === 'string' ? t : t.label,
        selected: this.data.tags.indexOf(typeof t === 'string' ? t : t.label) > -1
      }))
    })
  },

  async onLoad(options) {
    const single = !!(options && options.taskId && options.target)
    if (single) {
      const isEmployer = options.role === '雇主评侠客'
      this.setData({
        taskId: options.taskId, target: options.target,
        targetName: options.targetName || '对方', role: options.role || '',
        tagOptions: (isEmployer ? TAGS.employer : TAGS.taker).map(label => ({ label, selected: false })),
        loading: false
      })
    }
    try {
      const res = await user.call('pendingReviews')
      this.setData({ pending: res || [], loading: false })
      if (!single && res && res.length) this.applyPending(0)
    } catch (e) {
      // 单任务评价不依赖待评列表；列表失败不打断评价，也不误导用户弹「服务异常」
      if (!single) user.notifyError(e)
      this.setData({ loading: false })
    }
  },

  applyPending(index) {
    const item = this.data.pending[index]
    if (!item) return
    const isEmployer = item.role === '雇主评侠客'
    this.setData({
      pendingIndex: index, taskId: item.taskId, target: item.target,
      targetName: item.targetName, role: item.role,
      tagOptions: (isEmployer ? TAGS.employer : TAGS.taker).map(label => ({ label, selected: false }))
    })
  },

  onPendingChange(e) { this.applyPending(Number(e.detail.value)) },
  setStars(e) { this.setData({ stars: Number(e.currentTarget.dataset.star) }) },
  onComment(e) { this.setData({ comment: e.detail.value }) },

  toggleTag(e) {
    const tag = e.currentTarget.dataset.tag
    const list = this.data.tags.slice()
    const i = list.indexOf(tag)
    if (i > -1) list.splice(i, 1)
    else if (list.length < 3) list.push(tag)
    else return wx.showToast({ title: '最多选 3 个标签', icon: 'none' })
    this.setData({ tags: list }, () => this.refreshTags())
  },

  goProfile() {
    if (!this.data.target) return
    wx.navigateTo({ url: '/pages/userProfile/userProfile?openid=' + encodeURIComponent(this.data.target) })
  },

  async submit() {
    if (this.data.submitting) return
    if (!this.data.taskId || !this.data.target) return wx.showToast({ title: '请选择要评价的任务', icon: 'none' })
    this.setData({ submitting: true })
    try {
      const res = await user.call('submitReview', {
        taskId: this.data.taskId, target: this.data.target,
        stars: this.data.stars, tags: this.data.tags, comment: this.data.comment
      })
      wx.showModal({
        title: '评价已提交',
        content: res.bothSubmitted ? '双方评价已同时公开，感谢你的反馈。' : '已保存，等对方也提交后双方评价会同时公开。',
        showCancel: false,
        success: () => wx.navigateBack()
      })
    } catch (e) {
      user.notifyError(e)
    } finally {
      this.setData({ submitting: false })
    }
  }
})
