const publish = require('../../services/publish')
const { CITIES } = require('../../services/cities')
const api = require('../../services/api')
const feeSvc = require('../../services/fee')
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
    // 城市和学校共用一个左右分栏弹层，locTab 决定打开时停在哪个大类
    showLocPicker: false,
    locTab: 'city',
    // 城市 + 学校拼成一行展示在「选择位置」里
    placeText: '',
    // 加急：开关 + 加急费（江湖币，整数），默认 10
    taskUrgent: false,
    urgentFee: '10',
    // 描述配图 / 地点实景图，只存上传成功后的云文件编号
    taskImages: [],
    addrImages: [],
    // 描述附件：视频 1 个、文档 2 个（艺令）
    taskVideos: [],
    taskDocs: [],
    attachUploading: false,
    descUploading: false,
    addrUploading: false,
    submitting: false,
    feeInfo: null,
    feeRuleText: feeSvc.RULE_TEXT.art
  },
  _lock: false,

  setOffline() { this.setData({ taskMode: 'offline' }) },
  setOnline() { this.setData({ taskMode: 'online', city: '', school: '', placeText: '' }) },
  showLoc() {
    // 优先补空缺的那一类：先城市后学校，都填了就从城市开始改
    const locTab = this.data.city && !this.data.school ? 'school' : 'city'
    this.setData({ showLocPicker: true, locTab })
  },
  onLocClose() { this.setData({ showLocPicker: false }) },
  onLocPicked(e) {
    const d = e.detail || {}
    const city = d.city !== undefined ? d.city : this.data.city
    const school = d.school !== undefined ? d.school : this.data.school
    this.setData({ city, school, placeText: [city, school].filter(Boolean).join(' · ') })
    if (d.tip) api.toast(d.tip)
  },
  // 弹层里点某一项的 ×：只清这一类，弹层不关
  onLocClear(e) {
    const d = e.detail || {}
    const type = d.type
    if (type !== 'city' && type !== 'school') return
    const city = d.city !== undefined ? d.city : (type === 'city' ? '' : this.data.city)
    const school = d.school !== undefined ? d.school : (type === 'school' ? '' : this.data.school)
    this.setData({ city, school, placeText: [city, school].filter(Boolean).join(' · ') })
  },

  // 加急开关与加急费，失焦时纠正成 1-1000 的整数
  onUrgentToggle(e) { this.setData({ taskUrgent: !!e.detail.value }); this.refreshFee() },
  onUrgentInput(e) { this.setData({ urgentFee: e.detail.value }); this.refreshFee() },
  onUrgentBlur() {
    let n = Math.floor(Number(String(this.data.urgentFee).trim()))
    if (!Number.isFinite(n) || n < 1) n = 10
    if (n > 1000) n = 1000
    this.setData({ urgentFee: String(n) })
    this.refreshFee()
  },
  refreshFee() {
    const reward = api.parse(this.data.taskMoney || '')
    const count = (Number(this.data.taskBoyNum) || 0) + (Number(this.data.taskGirlNum) || 0)
    const urgent = this.data.taskUrgent ? Math.round(Number(this.data.urgentFee) || 0) * 100 : 0
    const rewardFen = reward * count
    this.setData({ feeInfo: rewardFen > 0 ? feeSvc.summary('art', rewardFen, urgent) : null })
  },

  // 图片：组件只回传上传成功的云文件编号
  onDescImages(e) {
    const d = e.detail || {}
    this.setData({ taskImages: d.fileIDs || [], descUploading: !!d.uploading })
  },
  onAddrImages(e) {
    const d = e.detail || {}
    this.setData({ addrImages: d.fileIDs || [], addrUploading: !!d.uploading })
  },
  // 附件：视频和文档，同样只存上传成功的云文件编号
  onDescAttach(e) {
    const d = e.detail || {}
    this.setData({
      taskVideos: d.videos || [],
      taskDocs: d.docs || [],
      attachUploading: !!d.uploading
    })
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
    this.setData({ taskBoyNum: e.detail.value }); this.refreshFee()
  },
  onGirlInput(e) {
    this.setData({ taskGirlNum: e.detail.value }); this.refreshFee()
  },
  onRewardInput(e) {
    this.setData({ taskMoney: e.detail.value }); this.refreshFee()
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
      wx.showToast({ title: '请选择任务截止时间', icon: 'none' })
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
    if (this.data.descUploading || this.data.addrUploading || this.data.attachUploading) {
      wx.showToast({ title: '附件还在上传，请稍候', icon: 'none' })
      this._lock = false
      this.setData({ submitting: false })
      return
    }

    try {
      // 加急费按输入框里的值走，关闭加急时为 0
      let urgentFen = Math.floor(Number(String(this.data.urgentFee).trim()))
      if (!Number.isFinite(urgentFen)) urgentFen = 10
      urgentFen = Math.min(1000, Math.max(1, urgentFen))
      const form = { ...this.data, urgentFen: this.data.taskUrgent ? urgentFen : 0 }
      // 任务和每个名额的预算一起提交，避免只发布任务却没有冻结报酬。
      if (!await publish('art', form)) return
      wx.redirectTo({ url: '/pages/publishSuccess/publishSuccess?category=art' })
    } catch (err) {
      api.error(err)
    } finally {
      this._lock = false
      this.setData({ submitting: false })
    }
  }
})
