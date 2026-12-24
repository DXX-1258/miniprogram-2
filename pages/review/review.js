const user = require('../../services/user')

// 页面参数里的中文可能被编码过（%E5%BE%AE...），安全解码一次；已解码的中文原样返回
function dec(v) {
  const s = String(v == null ? '' : v)
  try { return decodeURIComponent(s) } catch (e) { return s }
}

const TAGS = {
  employer: ['守时', '靠谱', '沟通顺畅', '爽快', '态度好', '未按约完成', '沟通困难', '迟到', '不符描述'],
  taker: ['守时', '靠谱', '沟通顺畅', '认真细致', '爽快', '态度好', '未按约完成', '沟通困难', '迟到', '不符描述']
}

function withDisplay(g, stars) {
  return Object.assign({}, g, {
    pickerLabel: g.taskTitle + (g.targets.length > 1 ? '（' + g.targets.length + ' 位侠客）' : ''),
    displayTargets: (g.targets || []).map(t => Object.assign({}, t, {
      myStars: stars || 5, edited: false, myComment: ''
    }))
  })
}

Page({
  data: {
    groups: [], groupIndex: 0, group: null,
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

  tagOptionsFor(role) {
    return (role === '雇主评侠客' ? TAGS.employer : TAGS.taker)
      .map(label => ({ label, selected: false }))
  },

  async onLoad(options) {
    const q = options || {}
    const taskId = dec(q.taskId)
    const target = dec(q.target)
    const role = dec(q.role)
    const single = !!(taskId && target)

    try {
      const groups = (await user.call('pendingReviews') || []).map(g => withDisplay(g, 5))
      this.setData({ groups, loading: false })
      if (single) {
        const idx = groups.findIndex(g => g.taskId === taskId && (g.role === role || g.targets.some(t => t.target === target)))
        if (idx > -1) this.applyGroup(idx)
        else this.buildSynthetic(taskId, target, role, dec(q.targetName))
      } else if (groups.length) {
        this.applyGroup(0)
      }
    } catch (e) {
      if (!single) user.notifyError(e)
      if (single) this.buildSynthetic(taskId, target, role, dec(q.targetName))
      this.setData({ loading: false })
    }
  },

  buildSynthetic(taskId, target, role, targetName) {
    const g = withDisplay({
      taskId, taskTitle: '任务评价', role: role || '雇主评侠客', multi: false,
      targets: [{ target, targetName: targetName || '对方', avatarUrl: '' }]
    }, 5)
    this.setData({
      groups: [g], groupIndex: 0, group: g,
      taskId, target, targetName: g.targets[0].targetName, role: g.role,
      tagOptions: this.tagOptionsFor(g.role)
    })
  },

  applyGroup(index) {
    const group = this.data.groups[index]
    if (!group) return
    const first = group.targets[0] || {}
    this.setData({
      groupIndex: index, group,
      taskId: group.taskId, target: first.target || '',
      targetName: first.targetName || '对方', role: group.role,
      stars: 5, tags: [], tagOptions: this.tagOptionsFor(group.role), comment: ''
    })
    this.refreshTags()
  },

  onGroupChange(e) { this.applyGroup(Number(e.detail.value)) },

  setStars(e) {
    const stars = Number(e.currentTarget.dataset.star)
    const group = this.data.group
    // 整体星级变化时，未单独调整的侠客同步跟随
    const displayTargets = group && group.multi
      ? group.displayTargets.map(t => t.edited ? t : Object.assign({}, t, { myStars: stars }))
      : (group ? group.displayTargets : [])
    this.setData({ stars }, () => {
      if (group && group.multi) this.setData({ group: Object.assign({}, group, { displayTargets }) })
    })
  },

  setTargetStar(e) {
    const idx = Number(e.currentTarget.dataset.index)
    const stars = Number(e.currentTarget.dataset.star)
    const group = this.data.group
    if (!group) return
    const displayTargets = group.displayTargets.slice()
    displayTargets[idx] = Object.assign({}, displayTargets[idx], { myStars: stars, edited: true })
    this.setData({ group: Object.assign({}, group, { displayTargets }) })
  },

  onOverrideComment(e) {
    const idx = Number(e.currentTarget.dataset.index)
    const group = this.data.group
    if (!group) return
    const displayTargets = group.displayTargets.slice()
    displayTargets[idx] = Object.assign({}, displayTargets[idx], { myComment: e.detail.value })
    this.setData({ group: Object.assign({}, group, { displayTargets }) })
  },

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
    const group = this.data.group
    if (!group || !this.data.taskId) return wx.showToast({ title: '请选择要评价的任务', icon: 'none' })
    this.setData({ submitting: true })
    try {
      let res
      if (group.multi) {
        const items = group.displayTargets.map(t => ({
          target: t.target, stars: t.myStars,
          tags: this.data.tags, comment: (t.myComment || '').trim() || this.data.comment.trim()
        }))
        res = await user.call('submitBatchReviews', { taskId: this.data.taskId, items })
      } else {
        res = await user.call('submitReview', {
          taskId: this.data.taskId,
          target: group.targets[0].target,
          stars: this.data.stars, tags: this.data.tags, comment: this.data.comment
        })
      }
      const left = this.data.groups.filter((g, i) => i !== this.data.groupIndex).length
      wx.showModal({
        title: '评价已提交',
        content: (res.bothSubmitted ? '双方评价已同时公开，感谢你的反馈。' : '已保存，等对方也提交后双方评价会同时公开。') +
          (left ? '还有 ' + left + ' 个任务待评价。' : ''),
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
