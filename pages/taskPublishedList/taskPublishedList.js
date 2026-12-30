const app = getApp()
const db = wx.cloud.database()
const tasks = require('../../services/tasks')
const api = require('../../services/api')
const media = require('../../services/media')
const noProof = '任务未完成，暂时无法查看'

// 信誉分是「平均星级 × 20」，这里还原成星星。缺省返回空，界面显示「暂无评价」
function starsOf(trust) {
  if (trust === null || trust === undefined || trust === '') return { stars: '', avgText: '' }
  const score = Number(trust)
  if (!Number.isFinite(score) || score <= 0) return { stars: '', avgText: '' }
  const avg = Math.round(score / 20 * 10) / 10
  const full = Math.max(1, Math.min(5, Math.round(score / 20)))
  return { stars: '★★★★★'.slice(0, full) + '☆☆☆☆☆'.slice(0, 5 - full), avgText: avg.toFixed(1) }
}

Page({
  data: {
    detailId: "", proofUid: "", loaded: false, taskList: [], mock: api.mock, busy: false, reject: null, reason: ''
  },
  // 同一个页面用新实例展示详情，返回时仍保留原列表和滚动位置。
  onLoad(options = {}) {
    if (!options.taskId) return
    this.legacyDetail = options.legacy === '1'
    this.focusBargainId = options.bargainId || ''
    this.setData({ detailId: options.taskId, proofUid: options.member || '' })
    wx.setNavigationBarTitle({ title: options.member ? '凭证详情' : '任务详情' })
  },
  openPublished(e) {
    const task = this.data.taskList.find(t => t._id === e.currentTarget.dataset.taskid)
    if (!task || this.data.detailId) return
    wx.navigateTo({ url: '/pages/taskPublishedList/taskPublishedList?taskId=' +
      encodeURIComponent(task._id) + (task.legacy ? '&legacy=1' : '') })
  },
  // 同名接单人也按 uid 区分。只传任务和成员编号，详情页重新核对发布人和最新凭证。
  async openProof(e) {
    const task = this.data.taskList[0]
    if (!task || !this.data.detailId || this.data.busy || this.data.proofUid || this.loading) return
    const uid = e.currentTarget.dataset.member
    let member = task.members.find(m => m.uid === uid)
    // 发布者停留在页面期间，接单人可能刚交了凭证，点红色行时先刷新一次。
    if (member && !member.submitted) {
      if (!await this.loadMyPublishTask()) return
      const updated = this.data.taskList[0]
      member = updated && updated.members.find(m => m.uid === uid)
    }
    if (!member || !member.submitted) {
      return wx.showModal({ title: '操作提示', content: noProof, showCancel: false })
    }
    wx.navigateTo({ url: '/pages/taskPublishedList/taskPublishedList?taskId=' +
      encodeURIComponent(task._id) + '&member=' + encodeURIComponent(member.uid) +
      (task.legacy ? '&legacy=1' : '') })
  },
  async memberView(task) {
    const uid = this.data.proofUid
    // 列表只显示状态。凭证页只取当前选中人的图片与说明。
    const members = task.members.filter(m => !uid || m.uid === uid)
    if (uid && (!members.length || !members[0].proof)) return null
    // 新任务自带 peerName。旧记录缺失时只补查昵称，不读取头像。
    const missing = members.filter(m => !m.peerName).map(m => m.uid)
      .concat((task.bargains || []).filter(b => !b.peerName).map(b => b.uid))
    const names = new Map()
    if (missing.length) {
      try {
        const res = await db.collection('users').where({ _openid: db.command.in(missing) })
          .field({ _openid: true, name: true }).get()
        res.data.forEach(u => names.set(u._openid, u.name))
      } catch (err) {
        // 无权读取旧资料时，仍允许发布者查看和处理现有凭证。
        console.warn('暂时无法读取接单人昵称')
      }
    }
    const nameOf = (rawUid, known) => {
      const name = String(known || names.get(rawUid) || '').trim()
      return name && name !== '微信用户' ? name : '侠客·' + String(rawUid || '').slice(-4)
    }
    return { ...task,
      bargains: (task.bargains || []).map(b => ({
        ...b,
        peerName: nameOf(b.uid, b.peerName),
        focus: !!this.focusBargainId && b.id === this.focusBargainId
      })),
      members: members.map(m => {
        const { proof, ...info } = m
        const rating = starsOf(m.peerTrust)
        return { ...info, peerName: nameOf(m.uid, m.peerName),
          peerStars: rating.stars, peerAvgText: rating.avgText,
          peerCount: Number(m.peerCount) || 0,
          submitted: !!proof, proof: uid ? proof : null,
          proofTime: uid && proof.now ? api.date(proof.now) : '' }
      }) }
  },
  // 卡片只保存摘要，接单人和凭证不传给列表视图。
  summary(t) {
    const { _id, legacy, taskClass, taskTitle, taskTime, taskAddr, taskBoyNum, taskGirlNum,
      taskMoney, count, capacity, quota, mock, bargains } = t
    const pending = (bargains || []).filter(b => b.status === 'PENDING')
    const first = pending[0]
    return { _id, legacy: !!legacy, taskClass, taskTitle: taskTitle || '', taskTime, taskAddr,
      taskBoyNum, taskGirlNum, taskMoney, count, capacity, quota: quota || {}, mock: !!mock,
      bargainPendingCount: pending.length,
      bargainFirstName: first ? (first.peerName || '侠客') : '',
      bargainFirstTo: first ? first.toText : '' }
  },
  async publishedDetail(openid, id) {
    if (this.legacyDetail) {
      const [, rows] = await tasks.combine(Promise.resolve({ items: [] }),
        this.loadOriginalTasks(openid, id), { items: [] })
      return rows.find(t => t._id === id && t._openid === openid)
    }
    // 沿用本人发布的分页接口，不能凭路由编号读取其他发布者的记录。
    for (let skip = 0; ; skip += 20) {
      const rows = await api.call('list', { scope: 'mine', skip })
      const task = rows.find(t => t.id === id && t.mine)
      if (task) return tasks.display(task)
      if (rows.length < 20) return null
    }
  },
  onShow() {
    return this.loadMyPublishTask()
  },
  onPullDownRefresh() {
    this.loadMyPublishTask()
    wx.stopPullDownRefresh()
  },
  next() {
    if (this.more && !this.loading) this.loadMyPublishTask(true)
  },
  // 沿用旧任务的查询方式，旧记录和新账本分别读取，不推算冻结金额。
  async loadOriginalTasks(openid, id) {
    // 1. 先拿到我发布的全部任务
    const res = await db.collection("tasks")
      .where(id ? { _openid: openid, _id: id } : { _openid: openid })
      .orderBy("createTime", "desc")
      .get()
    const taskList = res.data
    if (taskList.length === 0) {
      return []
    }
    // 提取所有任务id
    const taskIdList = taskList.map(item => item._id)

    // 2. 一次性批量查所有领取记录（只查1次）
    const receiveResAll = await db.collection("receive_record")
      .where({ taskId: db.command.in(taskIdList) })
      .get()
    const receiveMap = {}
    receiveResAll.data.forEach(r => {
      if (!receiveMap[r.taskId]) receiveMap[r.taskId] = new Set()
      if (r.receiveOpenid) receiveMap[r.taskId].add(r.receiveOpenid)
    })

    // 3. 一次性批量查所有凭证（只查1次）
    const proofResAll = await db.collection("taskProof")
      .where({ taskId: db.command.in(taskIdList) })
      .get()
    const proofMap = {}
    proofResAll.data.forEach(p => {
      if (!proofMap[p.taskId]) proofMap[p.taskId] = []
      proofMap[p.taskId].push(p)
    })

    // 组装数据
    const arr = []
    for (let t of taskList) {
      const proofs = proofMap[t._id] || []
      if (proofs.some(p => p.isConfirm === true)) continue
      // 旧凭证按接单人匹配，只展示，不开放未冻结任务的付款操作。
      const members = Array.from(receiveMap[t._id] || []).map(uid => {
        const proof = proofs.find(p => p.takerOpenid === uid && (!p._openid || p._openid === uid))
        return { uid, proof: proof ? { desc: proof.desc || '', images: proof.imgList || [], now: proof.createTime } : null }
      })
      arr.push({
        ...t,
        legacy: true,
        taskTime: this.formatTime([t.taskDate, t.taskTime].filter(Boolean).join(" ")),
        capacity: Number(t.taskBoyNum || 0) + Number(t.taskGirlNum || 0),
        count: members.length || (t.isTaken ? 1 : 0),
        members,
        ready: false
      })
    }
    return arr
  },

  async loadMyPublishTask(next = false) {
    const openid = app.globalData.openid
    // 账号变化时清空上一个账号的任务和退回输入框。
    if (this.owner !== openid) {
      this.owner = openid
      this.setData({ taskList: [], loaded: false, reject: null, reason: '' })
    }
    if (!openid) {
      wx.showToast({ title: "请先登录", icon: "none" })
      return
    }
    this.loading = true
    try {
      if (this.data.detailId) {
        const original = await this.publishedDetail(openid, this.data.detailId)
        const task = original && await this.memberView(original)
        if (openid !== app.globalData.openid) return
        this.setData({ taskList: task ? [task] : [], loaded: true })
        return true
      }
      const [result, original] = await tasks.combine(
        tasks.list('mine', {}, next ? this.data.taskList.filter(t => !t.legacy) : []),
        next ? this.data.taskList.filter(t => t.legacy) : this.loadOriginalTasks(openid),
        { items: this.data.taskList.filter(t => !t.legacy), more: this.more }
      )
      if (openid !== app.globalData.openid) return
      this.more = result.more
      this.setData({ taskList: result.items.concat(original).map(this.summary), loaded: true })
    } catch (err) {
      api.error(err)
    } finally {
      this.loading = false
    }
  },
  formatTime(dateStr) {
    if (!dateStr) return ""
    return dateStr
  },
  // 旧任务需要发布者主动确认。只冻结模拟余额，云端复核单价和人数后才关联旧记录。
  async fundLegacy(e) {
    const task = this.data.taskList.find(t => t._id === e.currentTarget.dataset.taskid)
    if (!api.mock || this.data.busy || !task || !task.legacy || task.linkUnknown) return
    const boys = Number(task.taskBoyNum || 0), girls = Number(task.taskGirlNum || 0)
    const unitFen = api.parse(task.taskMoney)
    const count = boys + girls
    if (!unitFen || ![boys, girls].every(n => Number.isInteger(n) && n >= 0) ||
      count < 1 || count > 20) return api.toast('请核对原任务的报酬和人数')
    this.setData({ busy: true })
    try {
      const message = '每人 ' + api.money(unitFen) + ' × ' + count + ' 人，共补冻 ' +
        api.money(unitFen * count) + ' 模拟江湖币。保留已有接单记录和有效凭证，不会扣真钱。'
      if (!await api.confirm('确认补冻任务报酬', message)) return
      await api.call('fundLegacy', { id: task._id, unitFen, boys, girls, desc: task.taskDesc })
      api.toast('已关联任务，请核对领取记录')
      wx.navigateBack() // 补冻后使用新的账本编号，返回列表重新读取。
    } catch (err) {
      if (err.message && err.message.includes('余额不足')) {
        if (await api.confirm('模拟余额不足', '前往我的余额模拟充值？')) {
          wx.navigateTo({ url: '/pages/myDuration/myDuration' })
        }
      } else api.error(err)
    } finally {
      this.setData({ busy: false })
    }
  },

  // 未满员时，单独验收保留其余名额。整单结束会释放空位对应的冻结款。
  async confirmFinish(e) {
    const { taskid, member } = e.currentTarget.dataset
    const task = this.data.taskList.find(t => t._id === taskid)
    if (!task || task.legacy || this.data.busy) return
    const taker = member && task.members.find(m => m.uid === member)
    if (member || this.data.proofUid) {
      if (member !== this.data.proofUid || !taker || !taker.proof || taker.settled) return
    }
    const one = task.capacity > 1 && member
    const message = one
      ? '支付给「' + taker.peerName + '」' + task.taskMoney + ' 江湖币，其他名额不受影响。'
      : '本次结算 ' + task.toPay + ' 江湖币。' +
        (task.open ? '结束招募并退回空缺预算 ' + task.release + ' 江湖币。' : '') + '确认后不可撤销。'
    if (!await api.confirm(one ? '确认支付给此人' : '确认结束任务', message + (api.mock ? ' 本次为模拟结算。' : ''))) return
    this.setData({ busy: true })
    wx.showLoading({ title: "处理中" })
    try {
      const updated = await tasks.submit(one ? 'settleOne' : 'settle', task, { member: member || '' })
      // 沿用原来的验收通知。模拟订单不发送真实消息，通知失败也不重复付款。
      if (!api.mock) {
        for (const m of task.members) {
          if (m.settled || (one && m.uid !== member)) continue
          this.notifyTaker(taskid, m.uid).catch(() => console.warn('验收消息发送失败'))
        }
      }
      wx.showToast({ title: api.mock ? "模拟结算成功" : "确认成功，报酬已发放", icon: "success" })
      this.close()
      // 多人任务不再每结算一人就弹评价；整单完成后由消息页统一提醒一次批量评价
      // 最后一人结清后，跳过已归档任务的管理页，回到任务列表。
      if (updated.state === 'DONE') {
        const stack = getCurrentPages()
        const previous = stack[stack.length - 2]
        const inDetail = this.data.proofUid && previous && previous.data && previous.data.detailId === taskid
        return wx.navigateBack({ delta: inDetail ? 2 : 1 })
      }
      await this.loadMyPublishTask()
    } catch (err) {
      api.error(err)
      await this.loadMyPublishTask()
    } finally {
      wx.hideLoading()
      this.setData({ busy: false })
    }
  },
  // 通知领取人。必须走 chat 云函数：chat_msg 集合已收紧为「仅管理端可读写」，
  // 客户端直接 db.collection("chat_msg").add() 会被拒绝
  // 议价处理：同意时从可用余额补冻差额给该侠客，婉拒不产生任何资金变动
  decideBargain(e) {
    const { bargainId, accept } = e.currentTarget.dataset
    const task = (this.data.taskList || [])[0]
    if (!task || this.data.busy || !bargainId) return
    const b = (task.bargains || []).find(x => x.id === bargainId && x.status === 'PENDING')
    if (!b) return api.toast('议价已处理，请刷新')
    const ok = accept === true || accept === 'true'
    wx.showModal({
      title: ok ? '同意这次调价？' : '婉拒这次调价？',
      content: ok
        ? '补冻 ' + b.diffText + ' 江湖币，仅 ' + b.peerName + ' 验收时按 ' + b.toText + ' 江湖币结算，不另收服务费；余额不足需先充值。'
        : '婉拒后 ' + b.peerName + ' 仍可按原价 ' + b.fromText + ' 江湖币继续完成任务，不影响信誉。',
      confirmText: ok ? '同意并补冻' : '确认婉拒',
      cancelText: '再想想',
      success: async r => {
        if (!r.confirm) return
        this.setData({ busy: true })
        try {
          await tasks.submit('bargainDecide', task, {
            bargainId,
            accept: ok,
            reason: ok ? '' : '雇主暂不接受调价'
          })
          wx.showToast({ title: ok ? '已同意，差额已补冻' : '已婉拒', icon: 'success' })
          await this.loadMyPublishTask()
        } catch (err) {
          api.error(err)
          await this.loadMyPublishTask()
        } finally {
          this.setData({ busy: false })
        }
      }
    })
  },
  async notifyTaker(taskId, takerOpenid) {
    if (!takerOpenid) return
    await wx.cloud.callFunction({
      name: "chat",
      data: {
        action: "send",
        targetOpenid: takerOpenid,
        taskId: taskId,
        content: "✅ 我已确认任务完成！报酬已发放到你的余额",
        msgType: "notice"
      }
    })
  },
  preview(e) {
    const current = e.currentTarget.dataset.src
    const member = this.data.taskList[0].members[0]
    if (member && member.proof) wx.previewImage({ current, urls: member.proof.images })
  },
  // 凭证附件：视频播放、文档预览
  playProofVideo(e) {
    media.openVideo(e.currentTarget.dataset.src)
  },
  openProofDoc(e) {
    const { src, name } = e.currentTarget.dataset
    media.openDoc(src, name)
  },
  rejectProof(e) {
    const { taskid, member } = e.currentTarget.dataset
    const task = this.data.taskList.find(t => t._id === taskid)
    if (!task || task.legacy || this.data.busy || !member || member !== this.data.proofUid) return
    this.setData({ reject: { task, member }, reason: '' })
  },
  onReasonInput(e) {
    this.setData({ reason: e.detail.value })
  },
  close() {
    this.setData({ reject: null, reason: '' })
  },
  async send() {
    const { reject, reason, busy } = this.data
    if (!reject || busy) return
    if (!reason.trim()) return api.toast('请填写退回原因')
    this.setData({ busy: true })
    try {
      await tasks.submit('reject', reject.task, { member: reject.member, reason })
      api.toast('凭证已退回')
      this.close()
      wx.navigateBack()
    } catch (err) {
      api.error(err)
      await this.loadMyPublishTask()
    } finally {
      this.setData({ busy: false })
    }
  },
  // 查看接单人的公开信誉档案
  goPeerProfile(e) {
    const openid = e.currentTarget.dataset.openid
    if (!openid) {
      api.toast('缺少该接单人信息，请刷新后重试')
      return
    }
    wx.navigateTo({
      url: '/pages/userProfile/userProfile?openid=' + encodeURIComponent(openid),
      fail: err => {
        console.error('打开名片失败', err)
        api.toast('打开名片失败，请稍后重试')
      }
    })
  },
  // 和领取人聊天
  chatWithTaker(e) {
    const openid = e.currentTarget.dataset.openid
    const taskId = e.currentTarget.dataset.taskid
    if (!openid) {
      wx.showToast({ title: "领取人信息缺失", icon: "none" })
      return
    }
    let url = `/pages/chatDetail/chatDetail?targetOpenid=${openid}`
    if (taskId) url += `&taskId=${taskId}`
    wx.navigateTo({ url })
  },
  // 删除未被领取任务
  async deleteTask(e) {
    const taskId = e.currentTarget.dataset.taskid
    const task = this.data.taskList.find(t => t._id === taskId)
    if (!task || task.linkUnknown || this.data.busy) return
    wx.showModal({
      title: "删除任务",
      content: task.legacy ? "确定删除原云端的这条未领取任务？" : "确定删除这条未领取任务并解冻 " + task.amount + " 江湖币？",
      success: async res => {
        if (!res.confirm) return
        wx.showLoading({ title: "删除中" })
        try {
          if (task.legacy) {
            const cloudRes = await wx.cloud.callFunction({
              name: "cancelTask",
              data: { taskId, type: "deletePublish" }
            })
            if (!cloudRes.result.success) throw new Error(cloudRes.result.msg || '删除失败')
          } else {
            await tasks.submit('cancel', task)
          }
          wx.hideLoading()
          wx.showToast({ title: "删除成功", icon: "success" })
          wx.navigateBack()
        } catch (err) {
          wx.hideLoading()
          api.error(err)
        }
      }
    })
  }
})
