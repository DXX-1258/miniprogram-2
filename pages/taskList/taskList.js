const app = getApp();
const db = wx.cloud.database();

Page({
  data: {
    allTaskData: [],
    taskList: [],
    currentTab: "fast",
    isSubmitting: false // 只新增这一行，别的data不动
  },
  onLoad() {
    this.getTaskList();
  },
  onPullDownRefresh() {
    this.getTaskList();
    wx.stopPullDownRefresh();
  },
  async getTaskList() {
    // 查询所有未被领取的任务
    const res = await db.collection("tasks")
      .where({ isTaken: false })
      .orderBy("createTime", "desc")
      .get();
    this.setData({ allTaskData: res.data });
    this.filterTask(this.data.currentTab);
  },
  switchTab(e) {
    const type = e.currentTarget.dataset.type;
    this.setData({ currentTab: type });
    this.filterTask(type);
  },
  filterTask(type) {
    const filterArr = this.data.allTaskData.filter(item => item.taskClass === type);
    this.setData({ taskList: filterArr });
  },

  // ========== 联系雇主：直接跳到聊天页 ==========
  chatWithPublisher(e) {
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

  // ==========替换后的 takeTask（只改这个函数，其余全部保留）==========
  async takeTask(e) {
    // 快速点击拦截，正在提交直接返回
    if(this.data.isSubmitting) return
    const taskId = e.currentTarget.dataset.taskid;
    const openid = app.globalData.openid;
    if (!openid) {
      wx.showToast({ title: "请先登录", icon: "none" })
      return
    }
    // 上锁
    this.setData({ isSubmitting: true })
    wx.showLoading({title:"领取中..."})
    try {
      const res = await wx.cloud.callFunction({
        name:"takeTask",
        data:{ taskId }
      })
      if(res.result.success){
        wx.showToast({ title: '领取成功', icon: 'success' });
        this.getTaskList();
      }else{
        wx.showToast({ title: res.result.msg, icon: 'none' });
      }
    } catch (err) {
      console.error("领取失败", err)
      wx.showToast({ title: '领取失败', icon: 'none' });
    } finally {
      // 不管成功失败，解锁
      this.setData({ isSubmitting: false })
      wx.hideLoading()
    }
  }

})
