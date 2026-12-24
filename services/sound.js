// 客服消息提示音：仅用于「官方客服」新消息，系统通知不调用本模块。
// 同一条消息可能被消息页和聊天页同时轮询到，按 key 去重，避免重复响。
let ctx = null
let lastKey = ''
let lastAt = 0

function play(key) {
  const now = Date.now()
  if (key && key === lastKey && now - lastAt < 4000) return
  if (now - lastAt < 900) return
  lastKey = key || ''
  lastAt = now
  try {
    if (!ctx) ctx = wx.createInnerAudioContext()
    ctx.src = '/audio/chat_chime.wav'
    ctx.volume = 0.55
    ctx.stop()
    ctx.play()
  } catch (e) {
    // 静音失败不影响消息接收
  }
}

module.exports = { play }
