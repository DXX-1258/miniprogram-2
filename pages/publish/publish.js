const publish = require('../../services/publish')
const { CITIES } = require('../../services/cities')
const api = require('../../services/api')
const feeSvc = require('../../services/fee')

// 人数上限。发布页、services/publish.js 和云函数 jhWallet 三处必须一致
const MAX_SEATS = 100

// 名额统一按 0 到上限的整数处理，避免手输出现小数或负数
function seat(n) {
  const v = Number(n)
  return Number.isFinite(v) && v > 0 ? Math.min(MAX_SEATS, Math.floor(v)) : 0
}
// 金额按江湖币显示，整数去掉多余的 .00
function coin(fen) {
  const s = api.money(fen)
  return s.slice(-3) === '.00' ? s.slice(0, -3) : s
}

Page({
  data: {
    date: '',
    time: '',
    // 任务人数：single 单人 / multi 多人
    taskType: 'single',
    // 单人任务的性别要求：any 不限 / boy 只限男生 / girl 只限女生
    genderLimit: 'any',
    taskBoyNum: 1,
    taskGirlNum: 0,
    taskMode: 'offline',
    // 两个定位维度：城市管「同城」，学校管「校园圈」，互相独立
    city: '',
    school: '',
    cities: CITIES,
    // 城市和学校共用一个左右分栏的选择弹层，locTab 决定打开时停在哪个大类
    showLocPicker: false,
    locTab: 'city',
    // 城市 + 学校拼成一行展示在「选择位置」里
    placeText: '',
    // 加急：开关 + 加急费（江湖币，整数），默认 10
    taskUrgent: false,
    urgentFen: 10,
    // 描述配图 / 地点实景图，只存上传成功后的云文件编号
    taskImages: [],
    addrImages: [],
    descUploading: false,
    addrUploading: false,
    submitting: false,
    // 下面三个是纯展示文案，随人数和金额变化
    quotaText: '',
    countText: '',
    totalText: '—',
    feeText: '',
    feeInfo: null,
    feeRuleText: feeSvc.RULE_TEXT.fast
  },
  // 同步锁，优先用这个判断，不受setData异步延迟影响
  _lock: false,
  // 文本输入只存在这里，不进 data。
  // 每次按键都 setData 会让页面重排，手机上表现为输入时页面乱跳。
  _f: { title: '', desc: '', addr: '', money: '', remark: '' },

  onLoad() {
    this.refresh()
  },

  setOffline() { this.setData({ taskMode: 'offline' }) },
  setOnline() { this.setData({ taskMode: 'online', city: '', school: '', placeText: '' }) },
  showLoc() {
    // 优先补空缺的那一类：先城市后学校，都填了就从城市开始改
    const locTab = this.data.city && !this.data.school ? 'school' : 'city'
    this.setData({ showLocPicker: true, locTab })
  },
  onLocClose() { this.setData({ showLocPicker: false }) },
  // 弹层里点选项只勾选，点底部「完成」才关闭；选学校自动带出所在城市
  onLocPicked(e) {
    const d = e.detail || {}
    const city = d.city !== undefined ? d.city : this.data.city
    const school = d.school !== undefined ? d.school : this.data.school
    this.setData({ city, school, placeText: [city, school].filter(Boolean).join(' · ') })
    if (d.tip) api.toast(d.tip)
  },
  // 弹层里点了某一项的 ×：只清这一类，弹层不关
  onLocClear(e) {
    const d = e.detail || {}
    const type = d.type
    if (type !== 'city' && type !== 'school') return
    const city = d.city !== undefined ? d.city : (type === 'city' ? '' : this.data.city)
    const school = d.school !== undefined ? d.school : (type === 'school' ? '' : this.data.school)
    this.setData({ city, school, placeText: [city, school].filter(Boolean).join(' · ') })
  },

  // 加急开关与加急费。打字过程只记在 _f，失焦时再纠正成 1-1000 的整数
  onUrgentToggle(e) {
    this.setData({ taskUrgent: !!e.detail.value }, () => this.refresh())
  },
  onUrgentInput(e) { this._f.urgent = e.detail.value },
  onUrgentBlur() {
    const raw = String(this._f.urgent === undefined ? '' : this._f.urgent).trim()
    let n = raw === '' ? 10 : Math.floor(Number(raw))
    if (!Number.isFinite(n) || n < 1) n = 1
    if (n > 1000) n = 1000
    this._f.urgent = String(n)
    this.setData({ urgentFen: n }, () => this.refresh())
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

  // 单人 / 多人切换
  setSingle() {
    if (this.data.taskType === 'single') return
    this.setData({ taskType: 'single' }, () => this.refresh())
  },
  setMulti() {
    if (this.data.taskType === 'multi') return
    // 从单人切到多人时，按当前性别要求给一个合理初值
    const limit = this.data.genderLimit
    this.setData({
      taskType: 'multi',
      taskBoyNum: limit === 'girl' ? 0 : 1,
      taskGirlNum: limit === 'girl' ? 1 : 0
    }, () => this.refresh())
  },

  // 单人任务的性别要求
  setGenderAny() { this.setData({ genderLimit: 'any' }, () => this.refresh()) },
  setGenderBoy() { this.setData({ genderLimit: 'boy' }, () => this.refresh()) },
  setGenderGirl() { this.setData({ genderLimit: 'girl' }, () => this.refresh()) },

  // 多人名额加减
  boyMinus() {
    const n = seat(this.data.taskBoyNum)
    if (n <= 0) return
    this.setData({ taskBoyNum: n - 1 }, () => this.refresh())
  },
  boyPlus() {
    const boys = seat(this.data.taskBoyNum)
    const girls = seat(this.data.taskGirlNum)
    if (boys + girls >= MAX_SEATS) return api.toast('合计最多 ' + MAX_SEATS + ' 人')
    this.setData({ taskBoyNum: boys + 1 }, () => this.refresh())
  },
  girlMinus() {
    const n = seat(this.data.taskGirlNum)
    if (n <= 0) return
    this.setData({ taskGirlNum: n - 1 }, () => this.refresh())
  },
  girlPlus() {
    const boys = seat(this.data.taskBoyNum)
    const girls = seat(this.data.taskGirlNum)
    if (boys + girls >= MAX_SEATS) return api.toast('合计最多 ' + MAX_SEATS + ' 人')
    this.setData({ taskGirlNum: girls + 1 }, () => this.refresh())
  },

  // 名额输入框：打字过程中不 setData（否则手机上会跳），失焦时再统一纠正成 0-20 的整数
  onSeatInput(e) {
    if (!this._seat) this._seat = {}
    this._seat[e.currentTarget.dataset.field] = e.detail.value
  },
  onSeatBlur(e) {
    const field = e.currentTarget.dataset.field
    const typed = this._seat && this._seat[field] !== undefined ? this._seat[field] : e.detail.value
    const other = seat(field === 'boy' ? this.data.taskGirlNum : this.data.taskBoyNum)
    // 空着或乱填就归零；和另一组加起来超过上限时，压到上限以内
    let n = String(typed).trim() === '' ? 0 : seat(typed)
    if (n + other > MAX_SEATS) {
      n = Math.max(0, MAX_SEATS - other)
      api.toast('合计最多 ' + MAX_SEATS + ' 人')
    }
    if (this._seat) delete this._seat[field]
    this.setData(field === 'boy' ? { taskBoyNum: n } : { taskGirlNum: n }, () => this.refresh())
  },

  // 文本输入：只记录，不 setData
  onTitleInput(e) { this._f.title = e.detail.value },
  onDescInput(e) { this._f.desc = e.detail.value },
  onAddrInput(e) { this._f.addr = e.detail.value },
  onNoteInput(e) { this._f.remark = e.detail.value },
  onRewardInput(e) { this._f.money = e.detail.value },
  // 键盘收起时再算一次冻结总额，避免边打字边重排
  onRewardBlur() { this.refresh() },

  onDateChange(e) { this.setData({ date: e.detail.value }) },
  onTimeChange(e) { this.setData({ time: e.detail.value }) },

  // 当前人数方案：单人固定 1 人，多人取男女名额之和
  plan() {
    const d = this.data
    if (d.taskType === 'single') {
      const limit = d.genderLimit
      return {
        count: 1,
        boys: limit === 'girl' ? 0 : 1,
        girls: limit === 'boy' ? 0 : 1,
        text: '只有 1 个名额 · ' + (limit === 'any' ? '不限性别' : limit === 'boy' ? '只限男生' : '只限女生')
      }
    }
    const boys = seat(d.taskBoyNum)
    const girls = seat(d.taskGirlNum)
    const count = boys + girls
    return {
      count, boys, girls,
      text: count ? '合计 ' + count + ' 人（男 ' + boys + ' · 女 ' + girls + '）' : '请至少安排 1 个名额'
    }
  },

  // 实时更新人数、费用明细与实付总额
  refresh() {
    const p = this.plan()
    const money = api.parse(this._f.money || '')
    const urgentFen = this.data.taskUrgent ? Math.max(0, Number(this.data.urgentFen) || 0) * 100 : 0
    const rewardFen = money * p.count
    const info = rewardFen > 0 ? feeSvc.summary('fast', rewardFen, urgentFen) : null
    this.setData({
      quotaText: p.text,
      countText: p.count ? p.count + ' 人' : '未设置人数',
      totalText: info ? info.payText : '—',
      feeText: info ? ' · 含加急费 ' + info.urgentText + '、服务费 ' + info.feeAmountText : '',
      feeInfo: info
    })
  },

  async submitTask() {
    if (this._lock) return
    const p = this.plan()
    // 加急费以输入框里的最新内容为准，空着按默认 10 算
    let urgentFen = Math.floor(Number(String(this._f.urgent === undefined || this._f.urgent === '' ? this.data.urgentFen : this._f.urgent).trim()))
    if (!Number.isFinite(urgentFen)) urgentFen = 10
    urgentFen = Math.min(1000, Math.max(1, urgentFen))
    // 表单值从 _f 取，和页面渲染无关
    const form = {
      ...this.data,
      taskTitle: (this._f.title || '').trim(),
      taskDesc: this._f.desc || '',
      taskAddr: this._f.addr || '',
      taskMoney: this._f.money || '',
      taskRemark: this._f.remark || '',
      taskBoyNum: p.boys,
      taskGirlNum: p.girls,
      urgentFen: this.data.taskUrgent ? urgentFen : 0
    }

    if (this.data.descUploading || this.data.addrUploading) return api.toast('图片还在上传，请稍候')

    if (!form.taskTitle) return api.toast('请填写任务标题')
    if (!form.taskDesc.trim()) return api.toast('请填写任务描述')
    if (!form.date || !form.time) return api.toast('请选择任务截止时间')
    if (form.taskMode === 'offline' && !String(form.city || '').trim() && !String(form.school || '').trim()) {
      return api.toast('请至少选择所在城市或所在学校')
    }
    if (form.taskMode === 'offline' && !form.taskAddr.trim()) return api.toast('请填写任务地点')
    if (!p.count) return api.toast('请至少安排 1 个名额')
    if (form.taskType === 'multi' && p.count > MAX_SEATS) return api.toast('合计最多 ' + MAX_SEATS + ' 人')
    if (!String(form.taskMoney).trim()) return api.toast('请填写报酬')

    this._lock = true
    this.setData({ submitting: true })
    try {
      // 任务和每个名额的预算一起提交，避免只发布任务却没有冻结报酬。
      if (!await publish('fast', form)) return
      wx.redirectTo({ url: '/pages/publishSuccess/publishSuccess?category=fast' })
    } catch (err) {
      api.error(err)
    } finally {
      this._lock = false
      this.setData({ submitting: false })
    }
  }
})
