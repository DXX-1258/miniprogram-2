const db = wx.cloud.database()
Page({
  data: {
    taskDesc: '',
    date: '',
    time: '',
    taskAddr: '',
    taskBoyNum: '',
    taskGirlNum: '',
    taskMoney: '',
    taskRemark: '',
    submitting: false
  },
  // 同步锁，优先用这个判断，不受setData异步延迟影响
  _lock: false,

  onDescInput(e) {
    this.setData({ taskDesc: e.detail.value })
  },
  onDateChange(e) {
    this.setData({ date: e.detail.value })
  },
  onTimeChange(e) {
    this.setData({ time: e.detail.value })
  },
  onAddrInput(e) {
    this.setData({ taskAddr: e.detail.value })
  },
  onBoyInput(e) {
    this.setData({ taskBoyNum: e.detail.value })
  },
  onGirlInput(e) {
    this.setData({ taskGirlNum: e.detail.value })
  },
  onRewardInput(e) {
    this.setData({ taskMoney: e.detail.value })
  },
  onNoteInput(e) {
    this.setData({ taskRemark: e.detail.value })
  },

  async submitTask() {
    // 【同步锁优先判断】
    if (this._lock) return
    this._lock = true
    this.setData({ submitting: true })

    const { taskDesc, date, time, taskAddr, taskBoyNum, taskGirlNum, taskMoney, taskRemark } = this.data
    if (!taskDesc.trim()) {
      wx.showToast({ title: '请填写任务描述', icon: 'none' })
      this._lock = false
      this.setData({ submitting: false })
      return
    }
    if (!date || !time) {
      wx.showToast({ title: '请选择任务时间', icon: 'none' })
      this._lock = false
      this.setData({ submitting: false })
      return
    }
    if (!taskAddr.trim()) {
      wx.showToast({ title: '请填写任务地点', icon: 'none' })
      this._lock = false
      this.setData({ submitting: false })
      return
    }
    if (!taskBoyNum && !taskGirlNum) {
      wx.showToast({ title: '至少填写男/女生其中一项人数', icon: 'none' })
      this._lock = false
      this.setData({ submitting: false })
      return
    }
    if (!taskMoney.trim()) {
      wx.showToast({ title: '请填写报酬', icon: 'none' })
      this._lock = false
      this.setData({ submitting: false })
      return
    }

    try {
      const app = getApp()
      const openid = app.globalData.openid
      await db.collection('tasks').add({
        data: {
          taskDesc: taskDesc,
          taskDate: date,
          taskTime: time,
          taskAddr: taskAddr,
          taskBoyNum: Number(taskBoyNum || 0),
          taskGirlNum: Number(taskGirlNum || 0),
          taskMoney: Number(taskMoney),
          taskRemark: taskRemark,
          taskClass: "fast",
          isTaken: false,
          takerOpenid: "",
          applicants: [],
          applicantCount: 0,
          createTime: db.serverDate()
        }
      })
      wx.showToast({ title: '发布成功' })
      setTimeout(() => {
        wx.navigateBack()
      }, 1200)
    } catch (err) {
      console.error(err)
      wx.showToast({ title: '发布失败', icon: 'none' })
    }
    this._lock = false
    this.setData({ submitting: false })
  }
})
