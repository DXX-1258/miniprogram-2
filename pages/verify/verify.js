const app = getApp()
const user = require('../../services/user')
const subscribe = require('../../services/subscribe')

const TYPES = [
  { value: 'idcard', label: '身份证' },
  { value: 'student', label: '学生证' }
]

Page({
  data: {
    types: TYPES, typeIndex: 0, type: 'idcard',
    status: 'NONE', note: '', fileID: '', fileUrl: '', profileComplete: false,
    localPath: '', uploading: false, submitting: false
  },

  async onShow() { await this.load() },

  async load() {
    try {
      const info = await user.call('getVerify')
      this.setData({
        status: info.status, note: info.note, fileID: info.fileID, fileUrl: info.fileUrl || '',
        profileComplete: info.profileComplete,
        typeIndex: info.type === 'student' ? 1 : 0,
        type: info.type || 'idcard'
      })
    } catch (e) {
      user.notifyError(e)
    }
  },

  onTypeChange(e) {
    const i = Number(e.detail.value)
    this.setData({ typeIndex: i, type: this.data.types[i].value })
  },

  choose() {
    wx.chooseMedia({
      count: 1, mediaType: ['image'], sourceType: ['album', 'camera'],
      success: res => {
        const file = (res.tempFiles || [])[0]
        if (!file) return
        if (file.size && file.size > 10 * 1024 * 1024) return wx.showToast({ title: '图片不能超过 10MB', icon: 'none' })
        this.setData({ localPath: file.tempFilePath })
      }
    })
  },

  preview() {
    const src = this.data.localPath || this.data.fileUrl
    if (src) wx.previewImage({ current: src, urls: [src] })
  },

  goProfile() { wx.navigateTo({ url: '/pages/profileEdit/profileEdit' }) },

  async upload() {
    const path = this.data.localPath
    const openid = app.globalData.openid
    if (!path || !openid) return ''
    const ext = ((path.split('.').pop() || 'jpg').split('?')[0] || 'jpg').toLowerCase()
    const safeExt = /^[a-z0-9]{3,4}$/.test(ext) ? ext : 'jpg'
    const cloudPath = 'jhVerify/' + openid + '/' + Date.now() + '.' + safeExt
    const res = await wx.cloud.uploadFile({ cloudPath, filePath: path })
    if (!res.fileID) throw new Error('照片上传失败')
    return res.fileID
  },

  // 在点击事件里直接请求订阅资格，审核结果可下发微信服务通知；拒绝或失败不影响提交
  askNotify() {
    subscribe.ask(['verifyPass', 'verifyReject']).then(r => {
      wx.showToast({
        title: r && r.accepted && r.accepted.length ? '已开启微信结果提醒' : '审核结果可在消息页查看',
        icon: 'none'
      })
    }).catch(() => {})
  },

  async submit() {
    if (this.data.submitting || this.data.uploading) return
    if (!this.data.profileComplete) return wx.navigateTo({ url: '/pages/profileEdit/profileEdit' })
    if (!this.data.localPath && !this.data.fileID) return wx.showToast({ title: '请选择证件照片', icon: 'none' })
    try { subscribe.ask(['verifyPass', 'verifyReject']) } catch (e) {}
    this.setData({ submitting: true, uploading: true })
    wx.showLoading({ title: '提交中', mask: true })
    try {
      const fileID = this.data.localPath ? await this.upload() : this.data.fileID
      await user.call('submitVerify', { type: this.data.type, fileID })
      wx.hideLoading()
      wx.showModal({
        title: '提交成功',
        content: '证件照片已进入人工审核队列。审核期间不能发布或领取任务，审核结果会更新在这里。',
        showCancel: false,
        success: () => this.load()
      })
    } catch (e) {
      wx.hideLoading()
      user.notifyError(e)
    } finally {
      this.setData({ submitting: false, uploading: false })
    }
  }
})
