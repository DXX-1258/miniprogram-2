// 附件选择：视频（默认 1 个，≤60 秒、≤50MB）+ 文档（默认 2 个，办公格式/压缩包，单个 ≤20MB）
// 选完立即上传到云存储，change 事件回传 { videos, docs, uploading }
const DOC_EXT = ['pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'zip', 'rar', '7z']
const VIDEO_MAX = 50 * 1024 * 1024
const DOC_MAX = 20 * 1024 * 1024

function nonce() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

Component({
  properties: {
    maxVideo: { type: Number, value: 1 },
    maxDoc: { type: Number, value: 2 }
  },

  data: { list: [] },

  methods: {
    add() {
      const list = this.data.list
      const videos = list.filter(i => i.kind === 'video').length
      const docs = list.filter(i => i.kind === 'doc').length
      const opts = []
      if (videos < this.data.maxVideo) opts.push({ key: 'video', label: '视频（最多 60 秒）' })
      if (docs < this.data.maxDoc) opts.push({ key: 'doc', label: '文档（PDF/Office/压缩包）' })
      if (!opts.length) return wx.showToast({ title: '附件已达上限', icon: 'none' })
      wx.showActionSheet({
        itemList: opts.map(o => o.label),
        success: res => {
          const target = opts[res.tapIndex]
          if (!target) return
          if (target.key === 'video') this.chooseVideo()
          else this.chooseDoc()
        },
        fail: () => {}
      })
    },

    chooseVideo() {
      if (this.choosing) return
      this.choosing = true
      wx.chooseMedia({
        count: 1,
        mediaType: ['video'],
        sourceType: ['album', 'camera'],
        maxDuration: 60,
        camera: 'back',
        success: res => {
          const file = (res.tempFiles || [])[0]
          if (!file || !file.tempFilePath) return
          if (file.size && file.size > VIDEO_MAX) {
            return wx.showToast({ title: '视频超过 50MB，请换短一点的', icon: 'none' })
          }
          this.push({ kind: 'video', name: '视频', size: file.size || 0, path: file.tempFilePath, ext: 'mp4' })
        },
        fail: err => {
          if (!/cancel/i.test(err.errMsg || '')) wx.showToast({ title: '视频选择失败', icon: 'none' })
        },
        complete: () => { this.choosing = false }
      })
    },

    chooseDoc() {
      const left = this.data.maxDoc - this.data.list.filter(i => i.kind === 'doc').length
      if (left <= 0) return
      wx.chooseMessageFile({
        count: left,
        type: 'file',
        extension: DOC_EXT,
        success: res => {
          for (const file of (res.tempFiles || [])) {
            const name = file.name || '文档'
            const ext = String(name.split('.').pop() || '').toLowerCase()
            if (DOC_EXT.indexOf(ext) === -1) {
              wx.showToast({ title: '不支持 ' + (ext || '该') + ' 格式', icon: 'none' })
              continue
            }
            if (file.size > DOC_MAX) {
              wx.showToast({ title: name + ' 超过 20MB，已跳过', icon: 'none' })
              continue
            }
            const path = file.path || file.tempFilePath
            if (!path) continue
            this.push({ kind: 'doc', name, size: file.size || 0, path, ext })
          }
        },
        fail: err => {
          if (!/cancel/i.test(err.errMsg || '')) wx.showToast({ title: '文件选择失败', icon: 'none' })
        }
      })
    },

    push(item) {
      const key = 'f' + Date.now() + Math.floor(Math.random() * 1000)
      this.setData({ list: this.data.list.concat({ ...item, key, fileID: '', status: 'uploading' }) },
        () => this.upload(key))
    },

    patch(key, patch) {
      this.setData({ list: this.data.list.map(i => i.key === key ? { ...i, ...patch } : i) })
    },

    async upload(key) {
      const item = this.data.list.find(i => i.key === key)
      if (!item) return
      const uid = (getApp().globalData || {}).openid || ''
      this.emit()
      if (!uid) {
        this.patch(key, { status: 'failed' })
        return this.emit()
      }
      try {
        const dir = item.kind === 'video' ? 'jhVideo/' : 'jhDoc/'
        const res = await wx.cloud.uploadFile({
          cloudPath: dir + uid + '/' + nonce() + '.' + item.ext,
          filePath: item.path
        })
        if (!res.fileID) throw new Error('未返回文件编号')
        this.patch(key, { fileID: res.fileID, status: 'done' })
      } catch (e) {
        console.warn('[attach-picker] 上传失败', e)
        this.patch(key, { status: 'failed' })
      }
      this.emit()
    },

    retry(e) {
      const key = e.currentTarget.dataset.key
      const item = this.data.list.find(i => i.key === key)
      if (!item) return
      this.patch(key, { status: 'uploading' })
      this.upload(key)
    },

    remove(e) {
      const key = e.currentTarget.dataset.key
      this.setData({ list: this.data.list.filter(i => i.key !== key) }, () => this.emit())
    },

    // 视频本地预览；文档用微信自带文档预览
    preview(e) {
      const key = e.currentTarget.dataset.key
      const item = this.data.list.find(i => i.key === key)
      if (!item || item.status !== 'done') return
      if (item.kind === 'video') {
        wx.previewMedia({ sources: [{ url: item.path, type: 'video' }], current: 0 })
      } else {
        wx.openDocument({ filePath: item.path, fileType: item.ext, showMenu: true })
      }
    },

    reset() {
      this.setData({ list: [] }, () => this.emit())
    },

    emit() {
      const done = this.data.list.filter(i => i.status === 'done')
      this.triggerEvent('change', {
        videos: done.filter(i => i.kind === 'video').map(i => i.fileID),
        docs: done.filter(i => i.kind === 'doc').map(i => ({ id: i.fileID, name: i.name, size: i.size })),
        uploading: this.data.list.some(i => i.status === 'uploading')
      })
    }
  }
})
