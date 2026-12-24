const sound = require('../../services/sound')

const POLL_INTERVAL = 4000

Page({
  data: {
    messages: [],
    input: '',
    sending: false,
    loading: true
  },

  onShow() {
    this.load()
    this.startPoll()
  },

  onHide() { this.stopPoll() },
  onUnload() { this.stopPoll() },

  onPullDownRefresh() {
    this.load().then(() => wx.stopPullDownRefresh())
  },

  formatTime(ms) {
    if (!ms) return ''
    const d = new Date(ms)
    const pad = n => (n < 10 ? '0' + n : '' + n)
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
  },

  async load(silent) {
    try {
      const res = await wx.cloud.callFunction({
        name: 'chat',
        data: { action: 'serviceList' }
      })
      const r = res && res.result || {}
      if (!r.success) throw new Error(r.msg || '加载失败')
      const list = ((r.data && r.data.messages) || []).map(m => Object.assign({}, m, {
        timeText: this.formatTime(m.now)
      }))
      const prev = this.data.messages.length
      const newest = list[list.length - 1]
      // 只在「已有会话 + 新增了客服消息」时响一次，系统通知不调用提示音
      if (!silent && prev > 0 && list.length > prev && newest && newest.from === 'admin') {
        sound.play('svc_' + newest.now)
      }
      this.setData({ messages: list, loading: false })
      this.scrollBottom()
    } catch (e) {
      this.setData({ loading: false })
      if (!silent) wx.showToast({ title: '加载失败，请下拉刷新', icon: 'none' })
    }
  },

  onInput(e) { this.setData({ input: e.detail.value }) },

  async send() {
    if (this.data.sending) return
    const text = (this.data.input || '').trim()
    if (!text) return wx.showToast({ title: '请输入内容', icon: 'none' })
    this.setData({ sending: true })
    try {
      const res = await wx.cloud.callFunction({
        name: 'chat',
        data: { action: 'serviceSend', content: text }
      })
      const r = res && res.result || {}
      if (!r.success) throw new Error(r.msg || '发送失败')
      const now = (r.data && r.data.now) || Date.now()
      const messages = this.data.messages.concat([{
        from: 'user', text, now, timeText: this.formatTime(now)
      }])
      this.setData({ messages, input: '', sending: false })
      this.scrollBottom()
    } catch (e) {
      this.setData({ sending: false })
      wx.showToast({ title: e.message || '发送失败', icon: 'none' })
    }
  },

  scrollBottom() {
    this.setData({ scrollTop: 999999 })
  },

  startPoll() {
    if (this.pollTimer) return
    this.pollTimer = setInterval(() => this.load(true), POLL_INTERVAL)
  },

  stopPoll() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
  }
})
