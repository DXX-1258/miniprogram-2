const app = getApp()
const db = wx.cloud.database()
Page({
  data: {
    taskList: []
  },
  onShow() {
    this.loadMyPublishTask()
  },
  onPullDownRefresh() {
    this.loadMyPublishTask()
    wx.stopPullDownRefresh()
  },
  async loadMyPublishTask() {
    const openid = app.globalData.openid
    if (!openid) {
      wx.showToast({ title: "请先登录", icon: "none" })
      return
    }
    try {
      // 1. 先拿到我发布的全部任务
      const res = await db.collection("tasks")
        .where({ _openid: openid })
        .orderBy("createTime", "desc")
        .get()
      const taskList = res.data
      if (taskList.length === 0) {
        this.setData({ taskList: [] })
        return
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
        t.isTaken = false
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
          proofInfo,
          takerOpenid
        })
      }
      this.setData({ taskList: arr })
    } catch (err) {
      console.error(err)
      wx.showToast({ title: "加载失败", icon: "none" })
    }
  },
  formatTime(dateStr) {
    if (!dateStr) return ""
    return dateStr
  },
  // 确认任务结束
  async confirmFinish(e) {
    const taskId = e.currentTarget.dataset.taskid
    wx.showModal({
      title: "确认结束任务",
      content: "确认后任务正式完结，不可撤销！",
      success: async (res) => {
        if (!res.confirm) return
        wx.showLoading({ title: "处理中" })
        try {
          // 调用新版 addTaskBalance：只传 taskId
          const cloudRes = await wx.cloud.callFunction({
            name: "addTaskBalance",
            data: {
              taskId: taskId
            }
          })
          if (!cloudRes.result.success) {
            throw new Error(cloudRes.result.msg || "报酬发放失败")
          }
          // 发通知消息给领取人（走云函数：chat_msg 集合已收紧为仅管理端可写）
          const task = this.data.taskList.find(i => i._id === taskId)
          if (task && task.takerOpenid) {
            await wx.cloud.callFunction({
              name: "chat",
              data: {
                action: "send",
                targetOpenid: task.takerOpenid,
                taskId: taskId,
                content: "✅ 我已确认任务完成！任务正式结束，报酬已发放到你的余额",
                msgType: "notice"
              }
            })
          }
          wx.hideLoading()
          wx.showToast({ title: "确认成功，报酬已发放", icon: "success" })
          this.loadMyPublishTask()
        } catch (err) {
          wx.hideLoading()
          console.error(err)
          wx.showToast({ title: "确认失败：" + err.message, icon: "none" })
        }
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
    wx.showModal({
      title: "删除任务",
      content: "确定删除这条未领取任务？",
      success: async res => {
        if (!res.confirm) return
        wx.showLoading({ title: "删除中" })
        try {
          const cloudRes = await wx.cloud.callFunction({
            name: "cancelTask",
            data: { taskId, type: "deletePublish" }
          })
          if (cloudRes.result.success) {
            wx.hideLoading()
            wx.showToast({ title: "删除成功", icon: "success" })
            this.loadMyPublishTask()
          } else {
            wx.hideLoading()
            wx.showToast({ title: cloudRes.result.msg, icon: "none" })
          }
        } catch (err) {
          wx.hideLoading()
          console.error("删除报错：", err)
          wx.showToast({ title: "删除失败", icon: "none" })
        }
      }
    })
  }
})
