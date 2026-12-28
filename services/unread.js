// 全局未读：在 App 层轮询，不依赖「消息」页是否被打开。
// 之前只有消息页 onShow 才拉一次、且消息页自己每 5 秒轮询，所以停在首页时
// 红点不会涨、也没有提示音；另外私聊（chat_session）一直没有提示音。
// 现在这里统一维护：底部「消息」红点 = 私聊未读 + 客服未读 + 系统通知未读，
// 并且新私聊 / 客服回复都会响一次提示音（同一条消息去重，不会连响）。

const sound = require('./sound')
const notices = require('./notices')

const INTERVAL = 8000      // 私聊 + 客服轮询间隔（毫秒）
const NOTICE_EVERY = 5     // 系统通知每 5 轮（约 40 秒）刷一次，减少云调用

let timer = null
let busy = false
let ready = false          // 首次拉取只当基准，不响铃
const chatSeen = {}        // 会话 _id -> 已看过的 lastTime(毫秒)
let svcSeenAt = 0          // 客服会话上次 lastAt
let noticeUnread = 0
let ticks = 0

function toMs(v) {
  if (!v) return 0
  if (typeof v === 'number') return v
  const d = v instanceof Date ? v : new Date(v)
  const ms = d.getTime()
  return isNaN(ms) ? 0 : ms
}

function myOpenid() {
  try {
    const app = getApp()
    if (app && app.globalData && app.globalData.openid) return app.globalData.openid
  } catch (e) { }
  const info = wx.getStorageSync('userInfo') || {}
  return info.openid || ''
}

function topRoute() {
  const pages = getCurrentPages() || []
  const p = pages[pages.length - 1]
  return { route: (p && p.route) || '', options: (p && p.options) || {} }
}

function setBadge(count) {
  const n = Number(count) || 0
  if (n > 0) {
    wx.setTabBarBadge({ index: 1, text: n > 99 ? '99+' : String(n), fail() { } })
  } else {
    wx.removeTabBarBadge({ index: 1, fail() { } })
  }
}

async function refreshNotices(baseCount) {
  try {
    const n = await notices.unreadCount()
    noticeUnread = Number(n) || 0
    setBadge(baseCount + noticeUnread)
  } catch (e) { }
}

async function tick() {
  if (busy) return
  if (!myOpenid()) return
  const top = topRoute()
  // 消息页自己每 5 秒轮询并维护红点，避免两处重复请求
  if (top.route === 'pages/message/message') return

  busy = true
  try {
    const [sessionRes, svcRes] = await Promise.all([
      wx.cloud.callFunction({ name: 'chat', data: { action: 'sessions' } }).catch(() => null),
      wx.cloud.callFunction({ name: 'chat', data: { action: 'serviceSummary' } }).catch(() => null)
    ])

    const sessions = (sessionRes && sessionRes.result && sessionRes.result.data) || []
    let chatUnread = 0
    const fresh = []
    sessions.forEach(s => {
      chatUnread += Number(s.unread) || 0
      const ms = toMs(s.lastTime)
      const prev = chatSeen[s._id] || 0
      if (ms > prev) {
        chatSeen[s._id] = ms
        if (Number(s.unread) > 0) fresh.push(s)
      }
    })

    const svc = (svcRes && svcRes.result && svcRes.result.data) || {}
    const svcAt = toMs(svc.lastAt)
    const svcUnread = Number(svc.unreadUser) || 0
    let svcFresh = false
    if (svcAt > svcSeenAt) {
      svcSeenAt = svcAt
      svcFresh = svc.lastFrom === 'admin' && svcUnread > 0
    }

    const base = chatUnread + svcUnread
    setBadge(base + noticeUnread)

    // 提示音：正在看的那个会话不响，正在客服页也不响
    if (ready) {
      const inChat = top.route === 'pages/chatDetail/chatDetail'
        ? decodeURIComponent(String(top.options.targetOpenid || ''))
        : ''
      const hit = fresh.filter(s => s.targetOpenid !== inChat)[0]
      if (hit) sound.play('msg_' + hit._id + '_' + toMs(hit.lastTime))
      if (svcFresh && top.route !== 'pages/serviceChat/serviceChat') sound.play('svc_' + svcAt)
    }
    ready = true

    ticks += 1
    if (ticks === 1 || ticks % NOTICE_EVERY === 0) refreshNotices(base)
  } catch (e) {
    // 轮询失败静默，等下一轮
  } finally {
    busy = false
  }
}

function start() {
  if (timer) return
  tick()
  timer = setInterval(tick, INTERVAL)
}

function stop() {
  if (timer) {
    clearInterval(timer)
    timer = null
  }
}

// 页面切换回来时立即刷一次红点（不用等 8 秒）
function kick() {
  tick()
}

// 退出登录 / 换账号时清空基准
function reset() {
  Object.keys(chatSeen).forEach(k => delete chatSeen[k])
  svcSeenAt = 0
  noticeUnread = 0
  ready = false
  ticks = 0
}

module.exports = { start, stop, kick, reset }
