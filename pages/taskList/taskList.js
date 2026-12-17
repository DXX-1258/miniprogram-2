const app = getApp();
const db = wx.cloud.database();
const tasks = require('../../services/tasks');
const api = require('../../services/api');

Page({
  data: {
    allTaskData: [],
    taskList: [],
    currentTab: "fast",
    isSubmitting: false // 只新增这一行，别的data不动
  },
  onShow() {
    this.getTaskList();
  },
  onPullDownRefresh() {
    this.getTaskList();
    wx.stopPullDownRefresh();
  },
  async loadOriginalTasks() {
    // 旧任务没有冻结凭据，仅展示原记录，不能当作已备款的任务领取。
    const res = await db.collection("tasks")
      .where({ isTaken: false })
      .orderBy("createTime", "desc")
      .get();
    return res.data.map(item => tasks.card({
      // 旧查询只返回 isTaken 为 false 的任务，人数相加前先转换为数值。
      count: 0, capacity: Number(item.taskBoyNum || 0) + Number(item.taskGirlNum || 0),
      ...item, joined: false, legacy: true, canTake: false, needsGender: false,
      action: '旧任务未冻结报酬', taskTime: [item.taskDate, item.taskTime].filter(Boolean).join(' ')
    }));
  },
  async getTaskList(next = false) {
    // 仍按原来的三个标签筛选。返回个人资料后刷新，及时更新可领取的名额。
    const tag = this.tag = (this.tag || 0) + 1;
    this.loading = true;
    try {
      const categories = next ? [this.data.currentTab] : ['fast', 'art', 'business'];
      const [results, original] = await tasks.combine(
        Promise.all(categories.map(category =>
          tasks.list('market', { category }, next ? this.data.taskList.filter(t => !t.legacy) : []))),
        next ? this.data.taskList.filter(t => t.legacy) : this.loadOriginalTasks(),
        categories.map(category => ({ items: this.data.allTaskData.filter(t => !t.legacy && t.taskClass === category), more: this.more && this.more[category] }))
      );
      if (tag !== this.tag) return;
      const all = next ? this.data.allTaskData.filter(t => t.taskClass !== categories[0]) : [];
      this.more = this.more || {};
      results.forEach((result, index) => {
        this.more[categories[index]] = result.more;
        all.push(...result.items);
      });
      this.setData({ allTaskData: all.concat(original) });
      this.filterTask(this.data.currentTab);
    } catch (err) {
      api.error(err);
    } finally {
      if (tag === this.tag) this.loading = false;
    }
  },
  onReachBottom() {
    if (!this.loading && this.more && this.more[this.data.currentTab]) this.getTaskList(true);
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

  // 点击整张卡片查看，领取按钮单独拦截点击，避免误领。
  goTaskDetail(e) {
    const id = e.currentTarget.dataset.taskid
    tasks.openDetail(this.data.taskList.find(t => t._id === id))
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

  async takeTask(e) {
    // 快速点击拦截，正在提交直接返回
    if(this.data.isSubmitting) return
    if (this.loading) return api.toast("正在刷新任务，请稍后再试")
    const taskId = e.currentTarget.dataset.taskid;
    const openid = app.globalData.openid;
    if (!openid) {
      wx.showToast({ title: "请先登录", icon: "none" })
      return
    }
    const task = this.data.taskList.find(item => item._id === taskId)
    if (!task) return
    if (task.needsGender) return wx.navigateTo({ url: '/pages/setting/setting?showEdit=1' })
    if (!task.canTake) return api.toast(task.action)
    // 上锁
    this.setData({ isSubmitting: true })
    wx.showLoading({title:"领取中..."})
    try {
      // 账本按已保存的性别复核名额，并把领取人绑定到预先冻结的这份报酬。
      // 保留刚领到的卡片，最后一个名额被领完也能直接点击查看。
      const joined = tasks.card(tasks.display(await tasks.submit('take', task)))
      this.tag++ // 丢弃领取前发出的旧列表响应
      this.loading = false
      this.setData({ allTaskData: this.data.allTaskData.map(t => t._id === taskId ? joined : t) })
      this.filterTask(this.data.currentTab)
      wx.showToast({ title: '领取成功', icon: 'success' });
    } catch (err) {
      api.error(err)
      this.getTaskList();
    } finally {
      // 不管成功失败，解锁
      this.setData({ isSubmitting: false })
      wx.hideLoading()
    }
  }

})
