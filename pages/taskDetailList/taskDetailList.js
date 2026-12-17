const app = getApp()
const db = wx.cloud.database()
const api = require('../../services/api')
const tasks = require('../../services/tasks')

Page({
  data: {
    taskList: [],
    emptyText: "暂无已领取任务",
    showProofPopup: false,
    currentTaskId: "",
    proofImgList: [],
    proofDesc: "",
    submitting: false
  },

  onShow() {
    this.loadMyReceiveTask()
  },

  onPullDownRefresh() {
    this.loadMyReceiveTask()
    wx.stopPullDownRefresh()
  },

  next() {
    if (this.more && !this.loading) this.loadMyReceiveTask(true)
  },

  // 沿用旧任务的查询方式，旧记录和新账本分别读取，不推算冻结金额。
  async loadOriginalTasks(openid) {
    // 1. 查询当前用户所有领取记录 receive_record
    const receiveRes = await db.collection("receive_record")
      .where({ receiveOpenid: openid })
      .orderBy("createTime", "desc")
      .get()
    const receiveList = receiveRes.data

    // 如果领取记录是空，直接清空列表，显示暂无任务
    if (receiveList.length === 0) return []

    // 提取所有领取记录里的 taskId，放到数组
    const taskIdList = receiveList.map(item => item.taskId)

    // 并行同时发起两个数据库请求，代替串行，加快加载速度，解决卡顿
    // 同时查任务详情表 tasks、凭证表 taskProof
    const [taskAllRes, proofAllRes] = await Promise.all([
      db.collection("tasks")
        .where({ _id: db.command.in(taskIdList) })
        .get(),
      db.collection("taskProof")
        .where({ taskId: db.command.in(taskIdList), takerOpenid: openid })
        .get()
    ])

    const taskDataList = taskAllRes.data
    const proofDataList = proofAllRes.data

    // 转成字典，方便后面快速匹配
    const taskMap = {}
    taskDataList.forEach(t => {
      taskMap[t._id] = t
    })
    const proofMap = {}
    proofDataList.forEach(p => {
      proofMap[p.taskId] = p
    })

    // 组装最终展示列表
    const showArr = []
    for (const record of receiveList) {
      const taskInfo = taskMap[record.taskId]
      const proofInfo = proofMap[record.taskId]

      // 如果这条任务在tasks表找不到，跳过（任务被删除了）
      if (!taskInfo) {
        continue
      }

      // 业务规则：凭证存在并且雇主确认完成 isConfirm=true → 不在此页面展示，去历史任务
      if (proofInfo && proofInfo.isConfirm === true) {
        continue
      }

      showArr.push({
        ...taskInfo,
        legacy: true,
        taskTime: [taskInfo.taskDate, taskInfo.taskTime].filter(Boolean).join(" "),
        takeTime: record.createTime ? api.date(record.createTime) : "",
        myProofInfo: proofInfo || null
      })
    }
    return showArr
  },

  async loadMyReceiveTask(next = false) {
    // 拿到当前登录用户openid
    const openid = app.globalData.openid
    if (!openid) {
      wx.showToast({ title: "请先登录", icon: "none" })
      return
    }

    this.loading = true
    try {
      // 一人一份凭证，避免用同一 taskId 把别人的凭证当成自己的。
      const [result, original] = await tasks.combine(
        tasks.list('joined', {}, next ? this.data.taskList.filter(t => !t.legacy) : []),
        next ? this.data.taskList.filter(t => t.legacy) : this.loadOriginalTasks(openid),
        { items: this.data.taskList.filter(t => !t.legacy), more: this.more }
      )
      this.more = result.more
      this.setData({ taskList: result.items.concat(original) })
    } catch (err) {
      api.error(err)
    } finally {
      this.loading = false
    }
  },

  stopBubble() {},

  goChatToPublisher(e) {
    wx.navigateTo({ url: '/pages/chatDetail/chatDetail?targetOpenid=' + e.currentTarget.dataset.openid })
  },

  async giveUpTask(e) {
    const task = this.data.taskList.find(t => t._id === e.currentTarget.dataset.taskid)
    if (this.data.submitting || !task || task.myProofInfo) return
    if (!await api.confirm('放弃任务', '退出后将释放你的名额，不能领取本次报酬。')) return
    this.setData({ submitting: true })
    try {
      await tasks.submit('giveUp', task)
      api.toast('已放弃任务')
    } catch (err) {
      api.error(err)
    } finally {
      this.setData({ submitting: false })
      this.loadMyReceiveTask()
    }
  },

  // 打开提交凭证弹窗
  openProofPopup(e) {
    console.log("点击打开凭证弹窗，taskId：", e.currentTarget.dataset.taskid)
    const taskId = e.currentTarget.dataset.taskid
    this.setData({
      showProofPopup: true,
      currentTaskId: taskId,
      proofImgList: [],
      proofDesc: ""
    })
  },

  // 关闭凭证弹窗
  closeProofPopup() {
    this.setData({
      showProofPopup: false,
      currentTaskId: "",
      proofImgList: [],
      proofDesc: ""
    })
  },

  // 选择凭证图片
  chooseProofImg() {
    if (this.data.proofImgList.length >= 3) return
    console.log("【点击了添加图片按钮】")
    wx.chooseMedia({
      count: 3 - this.data.proofImgList.length,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: (res) => {
        const tempFiles = res.tempFiles
        let list = this.data.proofImgList
        tempFiles.forEach(file => {
          list.push(file.tempFilePath)
        })
        this.setData({ proofImgList: list })
      },
      fail: (err) => {
        console.error("chooseMedia 失败：", err)
      }
    })
  },

  // 删除选中的凭证图片
  delProofImg(e) {
    const idx = e.currentTarget.dataset.index
    let list = this.data.proofImgList
    list.splice(idx, 1)
    this.setData({ proofImgList: list })
  },

  // 监听输入框文字
  onProofInput(e) {
    this.setData({ proofDesc: e.detail.value })
  },

  // 提交凭证
  async submitProof() {
    const { currentTaskId, proofImgList, proofDesc, submitting } = this.data
    if (submitting) return
    if (!proofDesc && proofImgList.length === 0) {
      wx.showToast({ title: "请上传图片或填写说明", icon: "none" })
      return
    }
    this.setData({ submitting: true })
    wx.showLoading({ title: "提交中..." })

    try {
      // 上传单张图片到云存储
      const uploadImg = async (filePath) => {
        const res = await wx.cloud.uploadFile({
          cloudPath: 'jhProof/' + app.globalData.openid + '/' + api.nonce() + '.jpg',
          filePath: filePath
        })
        return res.fileID
      }

      let fileIds = []
      for (let path of proofImgList) {
        const fid = await uploadImg(path)
        fileIds.push(fid)
      }

      const task = this.data.taskList.find(item => item._id === currentTaskId)
      await tasks.submit('proof', task, { images: fileIds, note: proofDesc })

      wx.hideLoading()
      wx.showToast({ title: "凭证提交成功", icon: "success" })
      this.closeProofPopup()
      this.loadMyReceiveTask()
    } catch (err) {
      wx.hideLoading()
      api.error(err)
      this.loadMyReceiveTask()
    } finally {
      this.setData({ submitting: false })
    }
  },

  // 发消息给发布者（wxml 里一直在调这个方法，但之前没实现，所以按钮点了没反应）
  goChatToPublisher(e) {
    const openid = e.currentTarget.dataset.openid
    const taskId = e.currentTarget.dataset.taskid
    if (!openid) {
      wx.showToast({ title: "发布者信息缺失", icon: "none" })
      return
    }
    let url = `/pages/chatDetail/chatDetail?targetOpenid=${openid}`
    if (taskId) url += `&taskId=${taskId}`
    wx.navigateTo({ url })
  },

  // 跳转任务详情
  goTaskDetail(e) {
    const taskId = e.currentTarget.dataset.taskid
    wx.navigateTo({
      url: `/pages/taskDetail/taskDetail?taskId=${taskId}`
    })
  }
})
