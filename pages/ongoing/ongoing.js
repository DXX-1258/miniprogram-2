const app = getApp()
const tasks = require('../../services/tasks')
const api = require('../../services/api')
const db = wx.cloud.database()

const CLASS_LABEL = { fast: '快令', art: '艺令', business: '商令' }

Page({
  data: {
    tab: 'ongoing',           // ongoing | published | received | done
    loading: true,
    counts: { ongoing: 0, published: 0, received: 0, done: 0 },
    ongoing: [], published: [], received: [], done: [],
    visible: []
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

  switchTab(e) {
    const tab = e.currentTarget.dataset.tab
    this.setData({ tab, visible: this.data[tab] || [] })
  },

  listFor(tab) {
    return this.data[tab] || []
  },

  async load(done) {
    this.setData({ loading: true })
    try {
      const [mine, joined, paidMine, paidJoined, legacy] = await Promise.all([
        tasks.list('mine'),
        tasks.list('joined'),
        tasks.list('mine', { history: true }),
        tasks.list('joined', { history: true }),
        this.loadLegacyHistory()
      ])

      // 进行中：我发布的 + 我领取的，均为未完成
      const mineActive = mine.items.filter(t => t.state !== 'DONE').map(t => this.normalize(t, 'publisher', 'active'))
      const joinedActive = joined.items.filter(t => t.state !== 'DONE').map(t => this.normalize(t, 'taker', 'active'))

      // 我发布的 / 我领取的：只含进行中，便于管理进度
      // 已完成：新账本已结算 + 旧系统历史
      const donePublish = paidMine.items.map(t => this.normalize(t, 'publisher', 'history'))
        .concat(legacy.publish.map(t => this.normalize(t, 'publisher', 'legacy')))
      const doneReceive = paidJoined.items.map(t => this.normalize(t, 'taker', 'history'))
        .concat(legacy.receive.map(t => this.normalize(t, 'taker', 'legacy')))
      const done = donePublish.concat(doneReceive).sort((a, b) => b.sort - a.sort)

      const ongoing = mineActive.concat(joinedActive).sort((a, b) => b.sort - a.sort)
      const published = mineActive.slice().sort((a, b) => b.sort - a.sort)
      const received = joinedActive.slice().sort((a, b) => b.sort - a.sort)

      const counts = {
        ongoing: ongoing.length, published: published.length,
        received: received.length, done: done.length
      }
      // 注意：setData 前 this.data 里各列表还是旧值（初始为 []），空数组是 truthy，
      // 不能用 this.data[tab] || ongoing 取值，否则 visible 会拿到旧空数组导致「有角标但列表为空」。
      // 用本地新数据映射按当前 tab 取，保证与角标一致。
      const freshMap = { ongoing, published, received, done }
      const currentTab = tabSafe(this.data.tab)
      this.setData({
        ongoing, published, received, done, counts,
        visible: freshMap[currentTab],
        loading: false
      })
    } catch (err) {
      api.error(err)
      this.setData({ loading: false })
    } finally {
      if (done) done()
    }
  },

  // 归一化不同来源的数据为统一卡片结构
  normalize(t, role, source) {
    const count = Number(t.count) || (source === 'active' ? 0 : 1)
    const capacity = Number(t.capacity) || 1
    let status, statusText, progress = 100
    if (source === 'history' || source === 'legacy') {
      status = 'done'; statusText = '已完成'
    } else if (role === 'publisher') {
      if (count === 0) { status = 'recruiting'; statusText = '招募中'; progress = 0 }
      else if (t.ready) { status = 'verify'; statusText = '待验收' }
      else { status = 'ongoing'; statusText = '进行中' }
      progress = Math.min(100, Math.round(count / capacity * 100))
    } else {
      if (t.myProofInfo && t.myProofInfo.isConfirm) { status = 'done'; statusText = '已完成' }
      else if (t.myProofInfo) { status = 'verify'; statusText = '待雇主验收' }
      else { status = 'todo'; statusText = '待提交凭证' }
      progress = Math.min(100, Math.round(count / capacity * 100))
    }
    const title = t.taskTitle || t.title || t.taskDesc || t.desc || '未命名任务'
    return {
      _id: t._id || t.id,
      role, source,
      roleLabel: role === 'publisher' ? '我发布的' : '我领取的',
      taskClass: t.taskClass || t.category,
      classLabel: CLASS_LABEL[t.taskClass || t.category] || '江湖令',
      title: typeof title === 'string' && title.length > 30 ? title.slice(0, 30) + '…' : title,
      time: t.taskTime || (t.date ? t.date + ' ' + (t.time || '') : '') || '',
      city: t.city || '',
      taskMode: t.taskMode || 'offline',
      money: t.taskMoney || t.money || '',
      count, capacity, status, statusText, progress,
      peerOpenid: source === 'history'
        ? (role === 'taker' ? (t.owner || '') : (((t.members || []).find(m => m.settled) || {}).uid || ''))
        : '',
      sort: t.sort || Date.now()
    }
  },

  // 旧系统历史任务（未迁移到新账本的部分），失败时不影响其它数据
  async loadLegacyHistory() {
    const empty = { publish: [], receive: [] }
    const myOpenid = app.globalData.openid
    if (!myOpenid) return empty
    try {
      const publishRes = await db.collection('tasks').where({ _openid: myOpenid }).orderBy('createTime', 'desc').get()
      const publishAll = publishRes.data
      const receiveRes = await db.collection('receive_record').where({ receiveOpenid: myOpenid }).get()
      const ids = receiveRes.data.map(r => r.taskId)
      let receiveAll = []
      if (ids.length) {
        const r = await db.collection('tasks').where({ _id: db.command.in(ids) }).get()
        receiveAll = r.data
      }
      const allIds = publishAll.concat(receiveAll).map(t => t._id)
      if (!allIds.length) return empty
      const proofRes = await db.collection('taskProof').where({ taskId: db.command.in(allIds) }).get()
      const proofMap = {}
      proofRes.data.forEach(p => { proofMap[p.taskId] = p })
      const done = arr => arr.filter(t => {
        const p = proofMap[t._id]
        return p && p.isConfirm === true
      })
      return { publish: done(publishAll), receive: done(receiveAll) }
    } catch (e) {
      return empty
    }
  },

  goDetail(e) {
    const item = this.data.visible.find(x => x._id === e.currentTarget.dataset.id)
    if (!item) return
    if (item.source === 'history' || item.source === 'legacy') {
      return wx.showToast({ title: '该任务已完成归档', icon: 'none' })
    }
    const page = item.role === 'publisher'
      ? '/pages/taskPublishedList/taskPublishedList'
      : '/pages/taskDetail/taskDetail'
    wx.navigateTo({ url: page + '?taskId=' + encodeURIComponent(item._id) })
  },
  async goReview(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    // 带上具体评价对象和角色，直接进入该任务的互评页，不再依赖待评列表
    try {
      const task = await tasks.detail(id, false)
      if (!task) return wx.showToast({ title: '任务记录暂不可用', icon: 'none' })
      let target = '', targetName = '对方', role = ''
      if (task.mine) {
        const m = (task.members || []).find(x => x.settled)
        target = m ? m.uid : ''
        targetName = (m && m.peerName) || '侠客'
        role = '雇主评侠客'
      } else {
        target = task.owner || ''
        role = '侠客评雇主'
      }
      if (!target) return wx.showToast({ title: '暂无可评价对象', icon: 'none' })
      wx.navigateTo({
        url: '/pages/review/review?taskId=' + encodeURIComponent(id) +
          '&target=' + encodeURIComponent(target) +
          '&targetName=' + encodeURIComponent(targetName) +
          '&role=' + encodeURIComponent(role)
      })
    } catch (err) {
      api.error(err)
    }
  },
  goPeer(e) {
    const openid = e.currentTarget.dataset.openid
    if (!openid) return wx.showToast({ title: '对方信息暂不可用', icon: 'none' })
    wx.navigateTo({ url: '/pages/userProfile/userProfile?openid=' + encodeURIComponent(openid) })
  }
})

function tabSafe(tab) {
  return ['ongoing', 'published', 'received', 'done'].indexOf(tab) >= 0 ? tab : 'ongoing'
}
