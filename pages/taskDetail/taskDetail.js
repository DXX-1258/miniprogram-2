const tasks = require('../../services/tasks')
const api = require('../../services/api')
Page({
  data: {
    task: null, message: '正在核对领取记录…',
    proofDesc: '', proofImgList: [], submitting: false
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
      this.setData({ proofDesc: '', proofImgList: [] })
    }
    this.setData({ task:null, message:'正在核对领取记录…' })
    try {
      const task = await tasks.detail(this.taskId, this.legacy)
      if (token !== this.token) return
      if (!task || uid !== getApp().globalData.openid) {
        this.setData({ message:tasks.denied })
        return
      }
      if (task.myProofInfo) this.setData({ proofDesc: '', proofImgList: [] })
      this.setData({ task, message:'' })
    } catch (err) {
      if (token === this.token) this.setData({ message:'无法核对领取记录，请返回后重试' })
    }
  },
  onHide() {
    this.token++
    this.setData({ task:null })
  },
  onProofInput(e) {
    this.setData({ proofDesc: e.detail.value })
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
    const { task, submitting, proofImgList, proofDesc } = this.data
    if (submitting || !task || task.legacy || task.myProofInfo) return
    if (!proofDesc.trim() && !proofImgList.length) return api.toast('请上传图片或填写说明')
    this.setData({ submitting: true })
    wx.showLoading({ title: '提交中', mask: true })
    try {
      const updated = await tasks.submitProof(task, proofImgList, proofDesc)
      wx.hideLoading()
      if (task.me.uid !== getApp().globalData.openid) return
      // 直接使用云函数确认后的记录，避免重复上传或把本机预览当成提交成功。
      this.token++
      this.setData({ task: tasks.display({ ...task, ...updated }), proofDesc: '', proofImgList: [] })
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
  goOwnerProfile(e) {
    const openid = e.currentTarget.dataset.openid
    if (!openid) return
    wx.navigateTo({ url: '/pages/userProfile/userProfile?openid=' + encodeURIComponent(openid) })
  }
})
