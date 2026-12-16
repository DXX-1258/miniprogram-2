const app = getApp()
const db = wx.cloud.database()
const tasks = require('../../services/tasks')
const api = require('../../services/api')
Page({
  data: {
    taskList: [], busy: false, reject: null, reason: ''
  },
  onShow() {
    this.loadMyPublishTask()
  },
  onPullDownRefresh() {
    this.loadMyPublishTask()
    wx.stopPullDownRefresh()
  },
  next() {
    if (this.more && !this.loading) this.loadMyPublishTask(true)
  },
  // 沿用旧任务的查询方式，旧记录和新账本分别读取，不推算冻结金额。
  async loadOriginalTasks(openid) {
    // 1. 先拿到我发布的全部任务
    const res = await db.collection("tasks")
      .where({ _openid: openid })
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
      receiveMap[r.taskId] = r
    })

    // 3. 一次性批量查所有凭证（只查1次）
    const proofResAll = await db.collection("taskProof")
      .where({ taskId: db.command.in(taskIdList) })
      .get()
    const proofMap = {}
    proofResAll.data.forEach(p => {
      proofMap[p.taskId] = p
    })

    // 组装数据
    const arr = []
    for (let t of taskList) {
      const receiveInfo = receiveMap[t._id]
      const proofInfo = proofMap[t._id]
      let takerOpenid = null
      if (receiveInfo) {
        // 这里修复：你表里面字段是 receiveOpenid，不是 taker
        takerOpenid = receiveInfo.receiveOpenid
        t.isTaken = true
      }
      // 已经确认完成，跳过不加入列表
      if (proofInfo && proofInfo.isConfirm === true) {
        continue
      }
      arr.push({
        ...t,
        legacy: true,
        taskTime: this.formatTime([t.taskDate, t.taskTime].filter(Boolean).join(" ")),
        takerOpenid,
        count: takerOpenid || t.isTaken ? 1 : 0,
        members: takerOpenid ? [{uid: takerOpenid}] : [],
        ready: false
      })
    }
    return arr
  },

  async loadMyPublishTask(next = false) {
    const openid = app.globalData.openid
    if (!openid) {
      wx.showToast({ title: "请先登录", icon: "none" })
      return
    }
    this.loading = true
    try {
      // 已发布的付费任务同时返回所有领取人及各自的凭证、结算状态。
      const [result, original] = await Promise.all([
        tasks.list('mine', {}, next ? this.data.taskList.filter(t => !t.legacy) : []),
        next ? this.data.taskList.filter(t => t.legacy) : this.loadOriginalTasks(openid).catch(() => {
          api.toast('原任务加载失败，请刷新')
          return []
        })
      ])
      this.more = result.more
      this.setData({ taskList: result.items.concat(original) })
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
  // 未满员时，单独验收保留其余名额。整单结束会释放空位对应的冻结款。
  async confirmFinish(e) {
    const { taskid, member } = e.currentTarget.dataset
    const task = this.data.taskList.find(t => t._id === taskid)
    if (!task || task.legacy || this.data.busy) return
    const one = task.capacity > 1 && member
    const message = one
      ? '支付给此人 ' + task.taskMoney + ' 江湖币，其他名额不受影响。'
      : '本次结算 ' + task.toPay + ' 江湖币。' +
        (task.open ? '结束招募并退回空缺预算 ' + task.release + ' 江湖币。' : '') + '确认后不可撤销。'
    if (!await api.confirm(one ? '确认支付给此人' : '确认结束任务', message)) return
    this.setData({ busy: true })
    wx.showLoading({ title: "处理中" })
    try {
      await tasks.submit(one ? 'settleOne' : 'settle', task, { member: member || '' })
      // 沿用原来的验收通知。模拟订单不发送真实消息，通知失败也不重复付款。
      if (!api.local) {
        for (const m of task.members) {
          if (m.settled || (one && m.uid !== member)) continue
          this.notifyTaker(taskid, m.uid).catch(() => console.warn('验收消息发送失败'))
        }
      }
      wx.showToast({ title: "确认成功，报酬已发放", icon: "success" })
      this.close()
    } catch (err) {
      api.error(err)
    } finally {
      wx.hideLoading()
      this.setData({ busy: false })
      this.loadMyPublishTask()
    }
  },
  async notifyTaker(taskId, takerOpenid) {
    await db.collection("chat_msg").add({
      data: {
        sendOpenid: app.globalData.openid,
        receiveOpenid: takerOpenid,
        content: "✅ 我已确认任务完成！报酬已发放到你的余额",
        type: "notice",
        taskId: taskId,
        createTime: db.serverDate()
      }
    })
  },
  preview(e) {
    const current = e.currentTarget.dataset.src
    wx.previewImage({ current, urls: [current] })
  },
  rejectProof(e) {
    const { taskid, member } = e.currentTarget.dataset
    const task = this.data.taskList.find(t => t._id === taskid)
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
    } catch (err) {
      api.error(err)
    } finally {
      this.setData({ busy: false })
      this.loadMyPublishTask()
    }
  },
  // 和领取人聊天
  chatWithTaker(e) {
    const openid = e.currentTarget.dataset.openid
    wx.navigateTo({
      url: `/pages/chatDetail/chatDetail?targetOpenid=${openid}`
    })
  },
  // 删除未被领取任务
  async deleteTask(e) {
    const taskId = e.currentTarget.dataset.taskid
    const task = this.data.taskList.find(t => t._id === taskId)
    if (!task || this.data.busy) return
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
          this.loadMyPublishTask()
        } catch (err) {
          wx.hideLoading()
          api.error(err)
        }
      }
    })
  }
})
