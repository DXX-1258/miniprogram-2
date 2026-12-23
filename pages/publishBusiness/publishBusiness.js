const publish = require('../../services/publish')
const { CITIES } = require('../../services/cities')
const api = require('../../services/api')
Page({
  data: {
    taskTitle: '',
    taskDesc: '',
    date: '',
    time: '',
    taskAddr: '',
    taskBoyNum: '',
    taskGirlNum: '',
    taskMoney: '',
    taskRemark: '',
    taskMode: 'offline',
    // 两个定位维度：城市管同城，学校管校园圈，互不覆盖
    city: '',
    school: '',
    cityIndex: 0,
    cities: CITIES,
    showCityPicker: false,
    showSchoolPicker: false,
    submitting: false
  },
  _lock: false,

  setOffline() { this.setData({ taskMode: 'offline' }) },
  setOnline() { this.setData({ taskMode: 'online', city: '', school: '' }) },
  showCity() { this.setData({ showCityPicker: true }) },
  onCityPickerClose() { this.setData({ showCityPicker: false }) },
  onCitySelected(e) {
    this.setData({ city: e.detail.city, showCityPicker: false })
  },
  showSchool() { this.setData({ showSchoolPicker: true }) },
  onSchoolPickerClose() { this.setData({ showSchoolPicker: false }) },
  onSchoolSelected(e) {
    this.setData({ school: e.detail.school, showSchoolPicker: false })
  },

  // 标题单独保存，详情仍使用原来的任务描述。
  onTitleInput(e) {
    this.setData({ taskTitle: e.detail.value })
  },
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
    if (this._lock) return
    if (!this.data.taskTitle.trim()) return api.toast('请填写任务标题')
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
    // 城市和学校至少填一个（线上任务不需要）
    if (this.data.taskMode === 'offline' && !this.data.city && !this.data.school) {
      wx.showToast({ title: '请至少选择所在城市或所在学校', icon: 'none' })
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
      // 任务和每个名额的预算一起提交，避免只发布任务却没有冻结报酬。
      if (!await publish('business', this.data)) return
      wx.redirectTo({ url: '/pages/publishSuccess/publishSuccess?category=business' })
    } catch (err) {
      api.error(err)
    } finally {
      this._lock = false
      this.setData({ submitting: false })
    }
  }
})
