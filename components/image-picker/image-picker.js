// 任务图片：拍照或从相册选，最多 max 张，选完立即上传云存储，
// 只把云文件编号（fileID）通过 change 事件交给页面，页面不必关心上传过程。
const api = require('../../services/api')

// 单张上限 5MB，超过直接跳过并提示
const MAX_MB = 5

Component({
  properties: {
    max: { type: Number, value: 3 }
  },

  data: {
    list: [],        // [{ key, path, fileID, status }]，status: uploading / done / failed
    uploading: false
  },

  methods: {
    noop() {},

    add() {
      const left = this.data.max - this.data.list.length
      if (left <= 0) {
        api.toast('最多 ' + this.data.max + ' 张')
        return
      }
      wx.showActionSheet({
        itemList: ['拍照', '从相册选择'],
        success: (r) => this.choose(r.tapIndex === 0 ? ['camera'] : ['album'], left)
      })
    },

    choose(sourceType, left) {
      wx.chooseMedia({
        count: left,
        mediaType: ['image'],
        sourceType,
        sizeType: ['compressed'],
        success: (res) => {
          const all = res.tempFiles || []
          const files = all.filter(f => !f.size || f.size <= MAX_MB * 1024 * 1024)
          if (files.length < all.length) api.toast('单张请控制在 ' + MAX_MB + 'MB 内')
          if (!files.length) return
          const stamp = Date.now()
          const items = files.map((f, i) => ({
            key: 'k' + stamp + '_' + i,
            path: f.tempFilePath,
            fileID: '',
            status: 'uploading'
          }))
          this.setData({ list: this.data.list.concat(items), uploading: true }, () => this.upload(items))
        },
        // 用户点取消不算错误，静默返回
        fail: () => {}
      })
    },

    async upload(items) {
      const uid = this.uid()
      for (const item of items) await this.uploadOne(item, uid)
      this.setData({ uploading: this.hasUploading() })
      this.emit()
    },

    async uploadOne(item, uid) {
      try {
        const res = await wx.cloud.uploadFile({
          cloudPath: 'jhTask/' + uid + '/' + api.nonce() + '.jpg',
          filePath: item.path
        })
        if (!res || !res.fileID) throw new Error('上传失败')
        this.mark(item.key, { status: 'done', fileID: res.fileID })
        return true
      } catch (e) {
        this.mark(item.key, { status: 'failed' })
        return false
      }
    },

    uid() {
      const app = getApp()
      return (app && app.globalData && app.globalData.openid) || 'anon'
    },

    hasUploading() {
      return this.data.list.some(it => it.status === 'uploading')
    },

    mark(key, patch) {
      this.setData({ list: this.data.list.map(it => it.key === key ? { ...it, ...patch } : it) })
    },

    retry(e) {
      const key = e.currentTarget.dataset.key
      const item = this.data.list.find(it => it.key === key)
      if (!item || item.status === 'uploading') return
      this.mark(key, { status: 'uploading' })
      this.setData({ uploading: true })
      this.uploadOne(item, this.uid()).then(() => {
        this.setData({ uploading: this.hasUploading() })
        this.emit()
      })
    },

    remove(e) {
      const key = e.currentTarget.dataset.key
      const list = this.data.list.filter(it => it.key !== key)
      this.setData({ list, uploading: list.some(it => it.status === 'uploading') })
      this.emit()
    },

    preview(e) {
      const i = Number(e.currentTarget.dataset.i)
      const urls = this.data.list.map(it => it.path || it.fileID).filter(Boolean)
      if (!urls.length) return
      wx.previewImage({ current: urls[i] || urls[0], urls })
    },

    // 只把上传成功的文件编号交出去，失败和上传中的不算；
    // uploading 让页面在发布前拦住“图片还没传完”的情况
    emit() {
      const list = this.data.list
      const fileIDs = list.filter(it => it.status === 'done' && it.fileID).map(it => it.fileID)
      this.triggerEvent('change', { fileIDs, uploading: list.some(it => it.status === 'uploading') })
    }
  }
})
