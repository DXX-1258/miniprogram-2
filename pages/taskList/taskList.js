const app = getApp();
const db = wx.cloud.database();
const tasks = require('../../services/tasks');
const api = require('../../services/api');
const features = require('../../services/local-features');
const user = require('../../services/user');
const { CITIES } = require('../../services/cities');

Page({
  data: {
    allTaskData: [],
    taskList: [],
    currentTab: "fast",
    isSubmitting: false,
    modeFilter: 'all',
    cityFilter: '',
    cityIndex: 0,
    cityOptions: ['全国', ...CITIES],
    showCityPicker: false
  },

  setMode(e) {
    const mode = e.currentTarget.dataset.mode
    if (mode === this.data.modeFilter) return
    const patch = { modeFilter: mode }
    if (mode === 'online') patch.cityFilter = ''
    this.setData(patch, () => this.getTaskList())
  },
  showCity() { this.setData({ showCityPicker: true }) },
  onCityPickerClose() { this.setData({ showCityPicker: false }) },
  onCitySelected(e) {
    const city = e.detail.city || ''
    this.setData({ cityFilter: city, showCityPicker: false }, () => this.getTaskList())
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
      // 线上任务全国可见；线下按城市筛选。筛选随列表请求一起下发，服务端决定是否入 where。
      const filters = {
        taskMode: this.data.modeFilter,
        city: this.data.modeFilter === 'online' ? '' : this.data.cityFilter
      };
      const [results, original] = await tasks.combine(
        Promise.all(categories.map(category =>
          tasks.list('market', { category, ...filters }, next ? this.data.taskList.filter(t => !t.legacy) : []))),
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
    const favs = features.getFavorites();
    const { modeFilter, cityFilter } = this.data;
    let filterArr = this.data.allTaskData.filter(item => item.taskClass === type);
    // 旧任务没有形式/城市字段：选线上或指定城市时不展示，避免误入。
    filterArr = filterArr.filter(item => {
      if (!item.legacy) return true;
      if (modeFilter === 'online') return false;
      if (cityFilter && modeFilter === 'offline') return false;
      return true;
    });
    filterArr = filterArr.map(item => ({
      ...item,
      favorited: favs.indexOf(item._id) !== -1,
      taken: !item.legacy && (!item.open || !!item.joined)
    }));
    // 已领取 / 满员的任务灰化后置底，既保留“有人领取”的信服感，又不挡住可领任务
    filterArr.sort((a, b) => Number(!!a.taken) - Number(!!b.taken));
    this.setData({ taskList: filterArr });
  },

  // 收藏 / 取消收藏：仅存本地缓存，记录任务快照供收藏页展示。
  toggleFavorite(e) {
    const id = e.currentTarget.dataset.taskid;
    const index = e.currentTarget.dataset.index;
    const task = this.data.taskList[index];
    if (!id || !task) return;
    const added = features.toggleFavorite(id);
    if (added) features.saveFavoriteSnapshot(task);
    wx.showToast({ title: added ? '已收藏' : '已取消收藏', icon: 'none' });
    this.setData({ ['taskList[' + index + '].favorited']: added });
  },

  // 点击整张卡片查看，领取按钮单独拦截点击，避免误领。
  goTaskDetail(e) {
    const id = e.currentTarget.dataset.taskid
    const task = this.data.taskList.find(t => t._id === id)
    if (!task) return
    if (task.taken && !task.joined && !task.mine) {
      return wx.showToast({ title: '该任务已被领取', icon: 'none' })
    }
    tasks.openDetail(task)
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
    if (task.needsGender) return wx.navigateTo({ url: '/pages/profileEdit/profileEdit' })
    if (!task.canTake) return api.toast(task.action)
    // 领取前强制门槛（云端也会复核）
    let eligible
    try {
      eligible = await user.ensureEligible()
    } catch (e) {
      return api.error(e)
    }
    if (!eligible) return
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
      // 领取成功后直接进入任务详情进度页，方便查看进度与提交凭证
      wx.navigateTo({
        url: '/pages/taskDetail/taskDetail?taskId=' + encodeURIComponent(taskId),
        fail: () => {}
      });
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
