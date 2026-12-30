const tasks = require('../../services/tasks')
const api = require('../../services/api')
const media = require('../../services/media')
Page({
  data: {
    task: null, message: '正在核对领取记录…',
    proofDesc: '', proofImgList: [], proofVideos: [], proofDocs: [], proofUploading: false,
    submitting: false,
    bargainOpen: false, bargainPrice: '', bargainNote: '', bargainDiff: '', bargainBusy: false
  },
  onLoad(options) {
    this.taskId = options.taskId
    this.legacy = options.legacy === '1'
  },
  async onShow() {
    // 不使用上个账号或上次进入时缓存的描述。
    const token = this.token = (this.token || 0) + 1
    const uid = getApp().globalData.openid
    // 相册或预览返回时保留草稿，换号后不能把别人的草稿带过来。
    if (this.draftOwner !== uid) {
      this.draftOwner = uid
      this.setData({ proofDesc: '', proofImgList: [], proofVideos: [], proofDocs: [] })
    }
    // 不清空 task：从相机/相册返回会触发 onShow，清空会把凭证区连同附件组件一起销毁，
    // 拍好的视频和正在上传的附件都会凭空消失。这里只做静默刷新。
    if (!this.data.task) this.setData({ message:'正在核对领取记录…' })
    try {
      const task = await tasks.detail(this.taskId, this.legacy)
      if (token !== this.token) return
      if (!task || uid !== getApp().globalData.openid) {
        this.setData({ message:tasks.denied })
        return
      }
      if (task.myProofInfo) this.setData({ proofDesc: '', proofImgList: [], proofVideos: [], proofDocs: [] })
      this.setData({ task, message:'' })
    } catch (err) {
      if (token === this.token) this.setData({ message:'无法核对领取记录，请返回后重试' })
    }
  },
  onHide() {
    this.token++
  },
  onProofInput(e) {
    this.setData({ proofDesc: e.detail.value })
  },
  /* ------------------------- 议价 ------------------------- */
  openBargain() {
    const task = this.data.task
    if (!task || task.legacy || task.myProofInfo || task.bargains.length) return
    this.setData({ bargainOpen: true, bargainPrice: '', bargainNote: '', bargainDiff: '' })
  },
  closeBargain() {
    if (this.data.bargainBusy) return
    this.setData({ bargainOpen: false })
  },
  onBargainPrice(e) {
    const price = e.detail.value
    const toFen = api.parse(price)
    const unitFen = Number((this.data.task || {}).unitFen) || 0
    const diff = toFen > unitFen ? api.money(toFen - unitFen) : ''
    this.setData({ bargainPrice: price, bargainDiff: diff })
  },
  onBargainNote(e) {
    this.setData({ bargainNote: e.detail.value })
  },
  async submitBargain() {
    const { task, bargainPrice, bargainNote, bargainBusy } = this.data
    if (bargainBusy || !task || task.bargains.length || task.myProofInfo) return
    const toFen = api.parse(bargainPrice)
    const unitFen = Number(task.unitFen) || 0
    const maxFen = Math.min(unitFen * 3, 100000)
    if (!toFen || toFen <= unitFen) return api.toast('期望报酬须高于原价 ' + task.taskMoney)
    if (toFen > maxFen) return api.toast('期望报酬不超过原价 3 倍或 1000 元')
    this.setData({ bargainBusy: true })
    wx.showLoading({ title: '发送中', mask: true })
    try {
      const updated = await tasks.submit('bargain', task, { toFen, note: bargainNote })
      wx.hideLoading()
      this.token++
      this.setData({ task: tasks.display({ ...task, ...updated }), bargainOpen: false })
      wx.showToast({ title: '议价已发给雇主', icon: 'success' })
    } catch (err) {
      wx.hideLoading()
      api.error(err)
      await this.onShow()
    } finally {
      this.setData({ bargainBusy: false })
    }
  },
  chooseProofImg() {
    const uid = this.draftOwner
    const count = 3 - this.data.proofImgList.length
    if (count <= 0 || this.data.submitting || this.choosing) return
    this.choosing = true
    wx.chooseMedia({
      count, mediaType: ['image'], sourceType: ['album', 'camera'],
      success: res => {
        if (uid !== getApp().globalData.openid) return
        const files = res.tempFiles.map(f => f.tempFilePath).filter(Boolean)
        this.setData({ proofImgList: Array.from(new Set(this.data.proofImgList.concat(files))).slice(0, 3) })
      },
      fail: err => {
        if (!/cancel/i.test(err.errMsg || '')) api.toast('图片选择失败，请重试')
      },
      complete: () => { this.choosing = false }
    })
  },
  delProofImg(e) {
    if (this.data.submitting) return
    const index = Number(e.currentTarget.dataset.index)
    this.setData({ proofImgList: this.data.proofImgList.filter((_, i) => i !== index) })
  },
  previewProof(e) {
    const { task, proofImgList } = this.data
    const urls = task.myProofInfo ? task.myProofInfo.images : proofImgList
    wx.previewImage({ current: e.currentTarget.dataset.src, urls })
  },
  // 任务配图（描述图 / 地点实景）全屏预览，同一组内左右滑
  previewTaskImage(e) {
    const { task } = this.data
    if (!task) return
    const group = e.currentTarget.dataset.group === 'addr' ? task.addrImages : task.taskImages
    const urls = (group || []).filter(Boolean)
    if (!urls.length) return
    const index = Number(e.currentTarget.dataset.index) || 0
    wx.previewImage({ current: urls[index] || urls[0], urls })
  },
  async submitProof() {
    const { task, submitting, proofImgList, proofDesc, proofVideos, proofDocs, proofUploading } = this.data
    if (submitting || !task || task.legacy || task.myProofInfo) return
    if (proofUploading) return api.toast('附件还在上传，请稍候')
    if (!proofDesc.trim() && !proofImgList.length && !proofVideos.length && !proofDocs.length) {
      return api.toast('请上传附件或填写说明')
    }
    this.setData({ submitting: true })
    wx.showLoading({ title: '提交中', mask: true })
    try {
      const updated = await tasks.submitProof(task, proofImgList, proofDesc, { videos: proofVideos, docs: proofDocs })
      wx.hideLoading()
      if (task.me.uid !== getApp().globalData.openid) return
      // 直接使用云函数确认后的记录，避免重复上传或把本机预览当成提交成功。
      this.token++
      this.setData({ task: tasks.display({ ...task, ...updated }), proofDesc: '', proofImgList: [], proofVideos: [], proofDocs: [] })
      wx.showToast({ title: '凭证提交成功', icon: 'success' })
    } catch (err) {
      wx.hideLoading()
      api.error(err)
      // 多人任务发生变更或网络超时，重新核对提交状态，未提交的草稿可继续使用。
      await this.onShow()
    } finally {
      this.setData({ submitting: false })
    }
  },
  // 规格不符（到手才发现是大件等）：未提交凭证前免费放弃，名额自动放开，不影响信誉
  giveUpTask() {
    const { task, submitting } = this.data
    if (submitting || !task || task.legacy || task.myProofInfo) return
    wx.showModal({
      title: '放弃这个任务？',
      content: '放弃后名额自动放开，赏金仍冻结在任务里，不影响你的信誉分。',
      confirmText: '确认放弃',
      cancelText: '再想想',
      success: async res => {
        if (!res.confirm) return
        this.setData({ submitting: true })
        wx.showLoading({ title: '处理中', mask: true })
        try {
          await tasks.submit('giveUp', task)
          wx.hideLoading()
          wx.showToast({ title: '已放弃', icon: 'success' })
          setTimeout(() => wx.navigateBack(), 600)
        } catch (err) {
          wx.hideLoading()
          api.error(err)
          await this.onShow()
        } finally {
          this.setData({ submitting: false })
        }
      }
    })
  },
  // 凭证附件：视频和文档由 attach-picker 自己上传，这里只收结果
  onProofAttach(e) {
    const d = e.detail || {}
    this.setData({ proofVideos: d.videos || [], proofDocs: d.docs || [], proofUploading: !!d.uploading })
  },
  // 任务附件（艺令的描述视频/文档）
  openTaskVideo(e) {
    const { task } = this.data
    const list = (task && task.taskVideos) || []
    media.openVideo(list[Number(e.currentTarget.dataset.index)] || list[0])
  },
  openTaskDoc(e) {
    const { task } = this.data
    const doc = ((task && task.taskDocs) || [])[Number(e.currentTarget.dataset.index)]
    if (doc) media.openDoc(doc.link || doc.id, doc.name)
  },
  // 凭证附件：看自己的回执，或发布者看别人的凭证
  openProofVideo(e) {
    const { task, proofVideos } = this.data
    const list = (task && task.myProofInfo ? task.myProofInfo.videos : proofVideos) || []
    media.openVideo(list[Number(e.currentTarget.dataset.index)] || list[0])
  },
  openProofDoc(e) {
    const { task, proofDocs } = this.data
    const list = task.myProofInfo ? task.myProofInfo.docs : proofDocs
    const doc = (list || [])[Number(e.currentTarget.dataset.index)]
    if (doc) media.openDoc(doc.link || doc.id, doc.name)
  },
  goOwnerProfile(e) {
    const openid = e.currentTarget.dataset.openid
    if (!openid) return
    wx.navigateTo({ url: '/pages/userProfile/userProfile?openid=' + encodeURIComponent(openid) })
  }
})
