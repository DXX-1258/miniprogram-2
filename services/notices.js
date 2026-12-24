// 系统通知：资金类通知由账本流水（jh_ledger）派生，业务类通知存本地缓存。
// 设计原则：不改云函数、不动结算逻辑，零部署风险。流水是账本已记录的权威数据，
// 到账/扣款/冻结/解冻都能从标题与金额变化准确还原，且实时（每次进消息页拉取）。

const api = require('./api')

const READ_KEY = 'jh_notice_read_ids'       // 已读通知 id 列表
const LOCAL_KEY = 'jh_notice_local'         // 本地业务通知（投诉、客服等）
const MAX_LOCAL = 100

function readIds() {
  try { return wx.getStorageSync(READ_KEY) || [] } catch (e) { return [] }
}
function markRead(id) {
  const ids = readIds()
  if (ids.indexOf(id) === -1) ids.push(id)
  try { wx.setStorageSync(READ_KEY, ids.slice(-300)) } catch (e) {}
}
function markAllRead(list) {
  const ids = readIds().slice()
  list.forEach(n => { if (ids.indexOf(n.id) === -1) ids.push(n.id) })
  try { wx.setStorageSync(READ_KEY, ids.slice(-300)) } catch (e) {}
}

// 从流水标题解析金额（如「任务支出 15.00 · xxx」「提现到账 · 扣除冻结款 10.00」）
function amountFromTitle(title) {
  const m = String(title || '').match(/(\d+\.\d{1,2})/)
  if (!m) return 0
  return Math.round(parseFloat(m[1]) * 100)
}

// 判断资金通知类型。顺序很重要：先排除解冻，再判到账/支出，最后才是冻结。
function classify(log) {
  const t = String(log.title || '')
  if (t.indexOf('解冻') >= 0) return { type: 'unfreeze', tone: 'gray' }
  if (t.indexOf('到账') >= 0 || t.indexOf('收入') >= 0) return { type: 'income', tone: 'green' }
  if (t.indexOf('支出') >= 0 || t.indexOf('扣') >= 0) return { type: 'expense', tone: 'red' }
  if (t.indexOf('冻结') >= 0) return { type: 'freeze', tone: 'gold' }
  return { type: 'other', tone: 'gray' }
}

// 计算展示金额（分）。优先标题中的数字，其次账户各项变化。
function displayFen(log, type) {
  const fromTitle = amountFromTitle(log.title)
  if (fromTitle > 0) return fromTitle
  const paid = Number(log.paidDelta) || 0
  const earned = Number(log.earnedDelta) || 0
  const moved = Math.abs(paid) + Math.abs(earned)
  if (moved > 0) return moved
  return Math.abs(Number(log.delta) || 0)
}

// 把一条账本流水转成资金通知
function fromLedger(log) {
  const { type, tone } = classify(log)
  const fen = displayFen(log, type)
  const sign = type === 'income' || type === 'unfreeze' ? '+' : (type === 'expense' || type === 'freeze' ? '-' : '')
  return {
    id: 'ledger_' + log.id,
    category: 'fund',
    type, tone,
    title: log.title || '资金变动',
    amountText: fen > 0 ? sign + api.money(fen) : '',
    desc: type === 'income' ? '已到账，可查看余额' :
          type === 'expense' ? '任务结算支出' :
          type === 'freeze' ? '资金已冻结，任务完成后结算' :
          type === 'unfreeze' ? '资金已解冻，恢复可用' : '',
    now: log.now || 0,
    ref: log.ref || ''
  }
}

// 本地业务通知
function getLocal() {
  try { return wx.getStorageSync(LOCAL_KEY) || [] } catch (e) { return [] }
}
function addLocal(item) {
  const list = getLocal()
  const notice = Object.assign({
    id: 'local_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
    category: 'biz', tone: 'cinnabar', now: Date.now(), ref: ''
  }, item)
  list.unshift(notice)
  try { wx.setStorageSync(LOCAL_KEY, list.slice(0, MAX_LOCAL)) } catch (e) {}
  return notice
}

// 投诉建议提交成功后的通知
function notifyFeedback() {
  return addLocal({
    type: 'feedback',
    title: '反馈已收到',
    desc: '感谢你的投诉或建议，我们会尽快处理',
    amountText: ''
  })
}

// 云端工单回复（后台审核网站写入 suggestion 集合）
async function loadReplies() {
  let openid = ''
  try {
    const app = getApp()
    openid = (app && app.globalData && app.globalData.openid) || ''
    if (!openid) {
      const info = wx.getStorageSync('userInfo') || {}
      openid = info.openid || ''
    }
  } catch (e) {}
  if (!openid) return []

  try {
    const db = wx.cloud.database()
    const _ = db.command
    const res = await db.collection('suggestion')
      .where({ openid, status: 'DONE', reply: _.neq('') })
      .orderBy('replyAt', 'desc')
      .limit(20)
      .get()
    return (res.data || []).filter(s => s.reply).map(s => ({
      id: 'reply_' + s._id,
      category: 'biz',
      type: 'feedback_reply',
      tone: 'cinnabar',
      title: '客服回复',
      desc: String(s.reply).slice(0, 200),
      amountText: '',
      now: Number(s.replyAt) || (s.replyAt && s.replyAt.getTime ? s.replyAt.getTime() : 0),
      ref: ''
    }))
  } catch (e) {
    return []
  }
}

// 云端业务通知：30分钟催办、1小时转人工、人工验收/退回/关停结果
async function loadCloudNotices() {
  try {
    const rows = await api.call('myNotices')
    return (rows || []).map(n => ({
      id: 'cloud_' + (n._id || ''),
      category: 'biz',
      type: n.type || 'biz',
      tone: n.type === 'verify_remind' ? 'gold' : (n.type === 'verify_pass' ? 'green' : 'cinnabar'),
      title: n.title || '江湖令通知',
      desc: n.desc || '',
      amountText: '',
      now: Number(n.now) || 0,
      ref: n.taskId || ''
    }))
  } catch (e) {
    return []
  }
}

// 拉取全部通知：资金（云端流水第一页）+ 云端工单回复 + 云端业务通知 + 本地业务，按时间倒序
async function loadAll() {
  const ids = readIds()
  let fund = []
  let replies = []
  let cloudBiz = []
  try {
    const rows = await api.call('ledger', { skip: 0 })
    fund = (rows || []).map(fromLedger)
  } catch (e) {
    // 账本读取失败时仍展示本地通知，不阻塞消息页
  }
  try {
    replies = await loadReplies()
  } catch (e) {}
  try {
    cloudBiz = await loadCloudNotices()
  } catch (e) {}
  const local = getLocal()
  const seen = {}
  const all = fund.concat(replies, cloudBiz, local)
    .filter(n => { if (!n.id || seen[n.id]) return false; seen[n.id] = 1; return true })
    .sort((a, b) => (b.now || 0) - (a.now || 0))
    .map(n => Object.assign({}, n, { unread: ids.indexOf(n.id) === -1 }))
  return all
}

// 未读数量（供消息页入口角标与 tabBar 角标）
async function unreadCount() {
  const all = await loadAll()
  return all.filter(n => n.unread).length
}

module.exports = {
  loadAll, unreadCount, markRead, markAllRead,
  notifyFeedback
}
