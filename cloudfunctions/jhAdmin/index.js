// 江湖令 · 网页审核后台专用云函数
// 只认管理口令，不信任网页传来的任何身份；审核动作全部在云端完成。
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const TOKEN = process.env.JH_ADMIN_TOKEN || 'AgwguRxpxzh8hH'
const USERS = 'users'
const SUGGESTIONS = 'suggestion'

function fail(msg) { const e = new Error(msg); e.business = true; throw e }
function check(ok, msg) { if (!ok) fail(msg) }
function normalized(status) {
  return status === 'PASS' || status === 'APPROVED' || status === '已通过' || status === true
    ? 'PASS'
    : (status || 'NONE')
}
function ts(v) {
  if (!v) return 0
  if (v instanceof Date) return v.getTime()
  if (typeof v === 'number') return v
  if (typeof v === 'object' && v.$date) return new Date(v.$date).getTime() || 0
  const n = new Date(v).getTime()
  return isNaN(n) ? 0 : n
}

async function list(params) {
  const status = params.status || 'PENDING'
  const where = status === 'ALL' ? {} : { verifyStatus: status }
  const res = await db.collection(USERS).where(where).orderBy('verifyAt', 'desc').limit(50).get()
  const rows = res.data || []
  const ids = Array.from(new Set(rows.map(u => u.verifyFileID).filter(x => typeof x === 'string' && x.startsWith('cloud://'))))
  const urls = {}
  if (ids.length) {
    try {
      const { fileList } = await cloud.getTempFileURL({ fileList: ids })
      ;(fileList || []).forEach(f => { if (f && f.fileID && f.tempFileURL) urls[f.fileID] = f.tempFileURL })
    } catch (e) {
      console.warn('[jhAdmin] 证件照临时链接获取失败', e)
    }
  }
  return rows.map(u => ({
    _id: u._id,
    openid: u._openid || '',
    name: u.name || '微信用户',
    avatar: u.avatar || '',
    phone: u.phone || '',
    gender: u.gender || '',
    intro: u.intro || '',
    verifyStatus: normalized(u.verifyStatus),
    rawStatus: u.verifyStatus || 'NONE',
    verifyType: u.verifyType || '',
    verifyNote: u.verifyNote || '',
    verifyAt: ts(u.verifyAt),
    verifyFileID: u.verifyFileID || '',
    fileUrl: urls[u.verifyFileID] || '',
    profileComplete: !!(u.name && u.avatar && u.phone && u.gender)
  }))
}

async function decide(params) {
  const id = String(params.id || '').trim()
  const status = params.status
  const note = String(params.note || '').trim().slice(0, 200)
  check(id, '缺少用户编号')
  check(status === 'PASS' || status === 'REJECTED', '只能审核通过或驳回')
  check(status !== 'REJECTED' || note, '驳回时必须填写原因')
  await db.collection(USERS).doc(id).update({
    data: {
      verifyStatus: status,
      verifyNote: note,
      verifyHandledAt: Date.now()
    }
  })
  return { success: true }
}

async function stats() {
  const [pending, passed, rejected] = await Promise.all([
    db.collection(USERS).where({ verifyStatus: 'PENDING' }).count(),
    db.collection(USERS).where({ verifyStatus: _.in(['PASS', 'APPROVED']) }).count(),
    db.collection(USERS).where({ verifyStatus: 'REJECTED' }).count()
  ])
  return { pending: pending.total, passed: passed.total, rejected: rejected.total }
}

// ---------- 客服 / 投诉工单 ----------
async function suggestList(params) {
  const status = params.status || 'PENDING'
  const where = status === 'ALL' ? {} : { status: status }
  const res = await db.collection(SUGGESTIONS).where(where).orderBy('createTime', 'desc').limit(50).get()
  return (res.data || []).map(s => ({
    _id: s._id,
    openid: s.openid || s._openid || '',
    kind: s.kind === 'service' ? 'service' : 'complaint',
    content: s.content || '',
    contact: s.contact || '',
    status: s.status === 'DONE' ? 'DONE' : 'PENDING',
    reply: s.reply || '',
    replyAt: ts(s.replyAt),
    createTime: ts(s.createTime)
  }))
}

async function suggestReply(params) {
  const id = String(params.id || '').trim()
  const reply = String(params.reply || '').trim().slice(0, 500)
  check(id, '缺少工单编号')
  check(reply, '请填写回复内容')
  const now = Date.now()
  await db.collection(SUGGESTIONS).doc(id).update({
    data: { status: 'DONE', reply, replyAt: now }
  })
  return { success: true }
}

async function suggestStats() {
  const [pending, done] = await Promise.all([
    db.collection(SUGGESTIONS).where({ status: 'PENDING' }).count(),
    db.collection(SUGGESTIONS).where({ status: 'DONE' }).count()
  ])
  return { pending: pending.total, done: done.total }
}

exports.main = async (event = {}) => {
  const { token, action, params } = event
  if (token !== TOKEN) return { success: false, message: '管理口令不正确' }
  try {
    const p = params || {}
    let data
    if (action === 'list') data = await list(p)
    else if (action === 'decide') data = await decide(p)
    else if (action === 'stats') data = await stats()
    else if (action === 'suggestList') data = await suggestList(p)
    else if (action === 'suggestReply') data = await suggestReply(p)
    else if (action === 'suggestStats') data = await suggestStats()
    else fail('未知操作')
    return { success: true, data }
  } catch (e) {
    if (!e.business) console.error('[jhAdmin] 执行出错', action, e)
    return { success: false, message: e.business ? e.message : '服务异常，请稍后重试' }
  }
}
