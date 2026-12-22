const app = getApp()
const user = require('../../services/user')

const DEFAULT_AVATAR = '/images/个人中心.png'

Page({
  data: {
    name: '', avatar: DEFAULT_AVATAR, avatarFileID: '', gender: '', genderIndex: -1,
    genderList: ['男', '女'], phone: '', phoneManual: false, intro: '',
    verifyStatus: 'NONE', trustScore: null, profileComplete: false,
    saving: false, uploading: false
  },

  async onLoad() {
    await this.load()
  },

  async load() {
    try {
      const me = await user.call('getMine')
      const genderIndex = me.gender ? this.data.genderList.indexOf(me.gender) : -1
      this.setData({
        name: me.name && me.name !== '微信用户' ? me.name : '',
        avatar: me.avatar || DEFAULT_AVATAR,
        avatarFileID: me.avatar || '',
        gender: me.gender || '',
        genderIndex,
        phone: me.phone || '',
        intro: me.intro || '',
        verifyStatus: me.verifyStatus,
        trustScore: me.trustScore,
        profileComplete: me.profileComplete
      })
    } catch (e) {
      user.notifyError(e)
    }
  },

  onChooseAvatar(e) {
    const path = e.detail.avatarUrl
    if (!path) return
    this.upload(path, 'jhAvatar')
  },

  chooseAlbumAvatar() {
    wx.chooseMedia({
      count: 1, mediaType: ['image'], sourceType: ['album', 'camera'],
      success: res => {
        const file = (res.tempFiles || [])[0]
        if (file) this.upload(file.tempFilePath, 'jhAvatar')
      }
    })
  },

  async upload(filePath, dir) {
    const openid = app.globalData.openid
    if (!openid) return wx.showToast({ title: '请先登录', icon: 'none' })
    this.setData({ uploading: true })
    wx.showLoading({ title: '上传中', mask: true })
    try {
      const ext = ((filePath.split('.').pop() || 'jpg').split('?')[0] || 'jpg').toLowerCase()
      const safeExt = /^[a-z0-9]{3,4}$/.test(ext) ? ext : 'jpg'
      const cloudPath = dir + '/' + openid + '/' + Date.now() + '.' + safeExt
      const res = await wx.cloud.uploadFile({ cloudPath, filePath })
      if (!res.fileID) throw new Error('上传失败')
      if (dir === 'jhAvatar') {
        this.setData({ avatar: filePath, avatarFileID: res.fileID })
      }
      wx.hideLoading()
      return res.fileID
    } catch (e) {
      wx.hideLoading()
      wx.showToast({ title: e.message || '上传失败', icon: 'none' })
      return ''
    } finally {
      this.setData({ uploading: false })
    }
  },

  onNameInput(e) { this.setData({ name: e.detail.value }) },
  onIntroInput(e) { this.setData({ intro: e.detail.value }) },
  onPhoneInput(e) { this.setData({ phone: e.detail.value }) },
  onGenderChange(e) {
    const i = Number(e.detail.value)
    this.setData({ genderIndex: i, gender: this.data.genderList[i] || '' })
  },

  async onGetPhone(e) {
    const detail = e.detail || {}
    if (detail.errMsg && detail.errMsg.indexOf('cancel') > -1) return
    if (!detail.code) {
      this.setData({ phoneManual: true })
      return wx.showToast({ title: '请使用手动填写手机号', icon: 'none' })
    }
    wx.showLoading({ title: '授权中', mask: true })
    try {
      const res = await user.call('getPhone', { code: detail.code })
      this.setData({ phone: res.phone, phoneManual: false })
      wx.showToast({ title: '手机号已绑定' })
    } catch (err) {
      // 主体未开通手机号权限时，明确降级为手填，不让用户卡住。
      this.setData({ phoneManual: true })
      wx.showModal({ title: '手机号授权暂不可用', content: '请手动填写手机号后保存（'+ (err.message || '权限未开通') +'）', showCancel: false })
    } finally {
      wx.hideLoading()
    }
  },

  goVerify() { wx.navigateTo({ url: '/pages/verify/verify' }) },
  goHome() { wx.switchTab({ url: '/pages/index/index', fail: () => {} }) },

  async save() {
    if (this.data.saving) return
    const d = this.data
    if (!d.name.trim()) return wx.showToast({ title: '请填写昵称', icon: 'none' })
    if (!d.gender) return wx.showToast({ title: '请选择性别', icon: 'none' })
    if (!d.phone) return wx.showToast({ title: '请填写或授权手机号', icon: 'none' })
    if (!d.phone.includes('*') && !/^1[3-9]\d{9}$/.test(d.phone)) {
      return wx.showToast({ title: '手机号格式不正确', icon: 'none' })
    }
    if (!d.avatarFileID) return wx.showToast({ title: '请选择头像', icon: 'none' })
    this.setData({ saving: true })
    try {
      const payload = {
        name: d.name.trim(), avatar: d.avatarFileID, gender: d.gender, intro: d.intro
      }
      // 已绑定的手机号只显示掩码，保存时不回传，避免把真实号码覆盖成 ****。
      if (!d.phone.includes('*')) payload.phone = d.phone
      const me = await user.call('saveProfile', payload)
      const info = Object.assign({}, wx.getStorageSync('userInfo') || {}, {
        name: me.name, avatar: d.avatarFileID, gender: me.gender,
        intro: me.intro, phone: me.hasPhone ? d.phone : '', openid: app.globalData.openid
      })
      wx.setStorageSync('userInfo', info)
      app.globalData.userInfo = info
      wx.showToast({ title: '保存成功', icon: 'success' })
      setTimeout(() => {
        if (me.verifyStatus === 'APPROVED') wx.navigateBack()
        else wx.navigateTo({ url: '/pages/verify/verify' })
      }, 800)
    } catch (e) {
      user.notifyError(e)
    } finally {
      this.setData({ saving: false })
    }
  }
})
