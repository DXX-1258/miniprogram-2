// 江湖令 · 网页运营管理后台专用云函数
// 只认管理口令，不信任网页传来的任何身份；资金与任务状态变更全部委托 jhWallet 事务完成。
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const TOKEN = process.env.JH_ADMIN_TOKEN || 'AgwguRxpxzh8hH'
const MODE = process.env.JH_PAYMENT_MODE || 'mock'
const P = prefix => MODE === 'mock' ? 'jh_mock_' + prefix : 'jh_' + prefix
const USERS = 'users', SUGGESTIONS = 'suggestion', REVIEWS = 'jh_reviews'
const TASKS = P('tasks'), ACC = P('accounts'), LOG = P('ledger'), ORDER = P('orders')
const NOTICES = 'jh_notices', ADMIN_LOG = 'jh_admin_log', CHAT = 'jh_chat'
const PLATFORM = '__PLATFORM__'
const CATEGORY_NAME = { fast: '快令', art: '艺令', business: '商令' }
const REMIND_MS = 30 * 60 * 1000, ESCALATE_MS = 60 * 60 * 1000

function fail(msg) { const e = new Error(msg); e.business = true; throw e }
function check(ok, msg) { if (!ok) fail(msg) }
function normalized(status) {
  return status === 'PASS' || status === 'APPROVED' || status === '已通过' || status === true
    ? 'PASS' : (status || 'NONE')
}
function ts(v) {
  if (!v) return 0
  if (v instanceof Date) return v.getTime()
  if (typeof v === 'number') return v
  if (typeof v === 'object' && v.$date) return new Date(v.$date).getTime() || 0
  const n = new Date(v).getTime()
  return isNaN(n) ? 0 : n
}
function dayKey(t) {
  if (!t) return ''
  return new Date(t + 28800000).toISOString().slice(0, 10) // 北京时间
}
async function countWhere(col, where) {
  try { return (await db.collection(col).where(where || {}).count()).total || 0 }
  catch (e) { return 0 }
}
async function getPage(col, skip = 0, limit = 100, order = 'now', where = {}) {
  const r = await db.collection(col).where(where).orderBy(order, 'desc').skip(skip).limit(limit).get()
  return r.data || []
}
async function writeLog(action, detail) {
  try {
    await db.collection(ADMIN_LOG).add({
      data: Object.assign({ action, now: Date.now(), source: 'jhAdmin' }, detail || {})
    })
  } catch (e) {}
}
async function tempUrls(ids) {
  const list = Array.from(new Set((ids || []).filter(x => typeof x === 'string' && x.startsWith('cloud://'))))
  const urls = {}
  for (let i = 0; i < list.length; i += 50) {
    try {
      const { fileList } = await cloud.getTempFileURL({ fileList: list.slice(i, i + 50) })
      ;(fileList || []).forEach(f => { if (f && f.fileID && f.tempFileURL) urls[f.fileID] = f.tempFileURL })
    } catch (e) { console.warn('[jhAdmin] 临时链接获取失败', e.message) }
  }
  return urls
}
async function userMap(openids) {
  const ids = Array.from(new Set((openids || []).filter(Boolean)))
  const map = {}
  for (let i = 0; i < ids.length; i += 50) {
    try {
      const r = await db.collection(USERS).where({ _openid: _.in(ids.slice(i, i + 50)) })
        .limit(50).get()
      ;(r.data || []).forEach(u => { map[u._openid] = u })
    } catch (e) {}
  }
  return map
}
function taskMetrics(t, now) {
  const members = t.members || []
  let waiting = 0, remind = 0, escalated = 0, settled = 0
  for (const m of members) {
    if (m.settled) { settled++; continue }
    if (!m.proof) continue
    waiting++
    const at = ts(m.proof.now)
    if (at && now - at >= ESCALATE_MS) escalated++
    else if (at && now - at >= REMIND_MS) remind++
  }
  return { waiting, remind: remind + (t._remindOnly || 0), escalated, settled,
    overdue: escalated + (t.escalated && !escalated ? 1 : 0) }
}
async function enrichTasks(rows) {
  const now = Date.now()
  const uids = []
  const fileIds = []
  rows.forEach(t => {
    uids.push(t.owner)
    ;(t.members || []).forEach(m => {
      uids.push(m.uid)
      if (m.proof && Array.isArray(m.proof.images)) fileIds.push(...m.proof.images)
    })
  })
  const [users, urls] = await Promise.all([userMap(uids), tempUrls(fileIds)])
  const nameOf = uid => (users[uid] && users[uid].name) || '微信用户'
  return rows.map(t => {
    const metrics = taskMetrics(t, now)
    const proofIds = []
    ;(t.members || []).forEach(m => {
      if (m.proof && Array.isArray(m.proof.images)) proofIds.push(...m.proof.images)
    })
    return {
      id: t.id, state: t.state, title: t.title || '', desc: t.desc || '', remark: t.remark || '',
      addr: t.addr || '', date: t.date || '', time: t.time || '', category: t.category || '',
      taskMode: t.taskMode === 'online' ? 'online' : 'offline', city: t.city || '', school: t.school || '',
      capacity: t.capacity, unitFen: t.unitFen, fen: t.fen, count: (t.members || []).length,
      owner: t.owner, ownerName: nameOf(t.owner), now: ts(t.now), at: ts(t.at), updated: ts(t.updated),
      version: t.version, escalated: !!t.escalated, adminClosedAt: ts(t.adminClosedAt),
      adminCloseReason: t.adminCloseReason || '', source: t.source || null,
      members: (t.members || []).map(m => ({
        uid: m.uid, name: nameOf(m.uid), gender: m.gender || '', joinedAt: ts(m.joinedAt),
        settled: Number(m.settled) || 0, settledAt: ts(m.settledAt), reason: m.reason || '',
        remind30At: ts(m.remind30At), escalate60At: ts(m.escalate60At),
        proof: m.proof ? {
          desc: m.proof.desc || '', now: ts(m.proof.now),
          images: (m.proof.images || []).map(id => ({ id, url: urls[id] || '' }))
        } : null
      })),
      metrics
    }
  })
}

// ---------------- 数据总览 ----------------
// 平台收入统计：只来自 __PLATFORM__ 账本，不混入用户余额。
async function platformStats() {
  const acc = await db.collection(ACC).doc(PLATFORM).get().catch(() => null)
  const a = acc && acc.data
  const logs = []
  for (let s = 0; s < 1000; s += 100) {
    const page = await getPage(LOG, s, 100, 'now', { owner: PLATFORM })
    logs.push(...page)
    if (page.length < 100) break
  }
  const byCategory = { fast: 0, art: 0, business: 0 }
  let feeTotal = 0, urgentTotal = 0, refundTotal = 0, today = 0
  const d0 = dayKey(Date.now())
  for (const l of logs) {
    const v = Number(l.delta) || 0
    const title = String(l.title || '')
    if (dayKey(ts(l.now)) === d0 && v > 0) today += v
    if (title.includes('服务费退还')) refundTotal += -v
    else if (title.includes('平台服务费')) {
      feeTotal += v
      for (const k of Object.keys(byCategory)) if (title.includes(CATEGORY_NAME[k])) byCategory[k] += v
    } else if (title.includes('加急分成')) urgentTotal += v
  }
  return {
    total: (Number(a && a.paid) || 0) + (Number(a && a.earned) || 0),
    feeTotal, urgentTotal, refundTotal, today, byCategory, count: logs.length
  }
}

async function overview() {
  const now = Date.now()
  const [userTotal, verified, pendingVerify, taskTotal, taskActive, taskDone, taskCancelled,
    escalatedCount, suggestPending, suggestDone, reviewRows, accounts, ledgerRows, taskRows] = await Promise.all([
    countWhere(USERS),
    db.collection(USERS).where({ verifyStatus: _.in(['PASS', 'APPROVED']) }).count().then(r => r.total).catch(() => 0),
    countWhere(USERS, { verifyStatus: 'PENDING' }),
    countWhere(TASKS),
    countWhere(TASKS, { state: 'ACTIVE' }),
    countWhere(TASKS, { state: 'DONE' }),
    countWhere(TASKS, { state: 'CANCELLED' }),
    countWhere(TASKS, { escalated: true }),
    countWhere(SUGGESTIONS, { status: 'PENDING', kind: _.neq('service') }),
    countWhere(SUGGESTIONS, { status: 'DONE', kind: _.neq('service') }),
    getPage(REVIEWS, 0, 100, 'createTime'),
    (async () => { const out = []; for (let s = 0; s < 500; s += 100) out.push(...await getPage(ACC, s, 100)); return out })(),
    getPage(LOG, 0, 200, 'now'),
    getPage(TASKS, 0, 100, 'now')
  ])
  const balance = accounts.filter(x => x.id !== PLATFORM).reduce((a, x) => ({
    paid: a.paid + (Number(x.paid) || 0),
    earned: a.earned + (Number(x.earned) || 0),
    taskHold: a.taskHold + (Number(x.taskHold) || 0),
    outHold: a.outHold + (Number(x.outHold) || 0)
  }), { paid: 0, earned: 0, taskHold: 0, outHold: 0 })
  // 近 7 日资金流水趋势（按北京时间聚合）
  const dayMap = {}
  for (let i = 6; i >= 0; i--) dayMap[dayKey(now - i * 86400000)] = { in: 0, out: 0, count: 0 }
  ledgerRows.forEach(l => {
    const k = dayKey(ts(l.now))
    if (!dayMap[k]) return
    const delta = Number(l.delta) || 0
    if (delta > 0) dayMap[k].in += delta
    else dayMap[k].out += -delta
    dayMap[k].count++
  })
  const trend = Object.keys(dayMap).sort().map(day => ({ day, ...dayMap[day] }))
  const category = { fast: 0, art: 0, business: 0 }
  const city = {}
  let waitingProof = 0, remindCount = 0, escalateCount = 0
  taskRows.forEach(t => {
    if (category[t.category] !== undefined) category[t.category]++
    if (t.city) city[t.city] = (city[t.city] || 0) + 1
    const m = taskMetrics(t, now)
    if (t.state === 'ACTIVE') {
      waitingProof += m.waiting
      remindCount += m.remind
      escalateCount += m.escalated
    }
  })
  const cityTop = Object.keys(city).map(k => ({ city: k, count: city[k] }))
    .sort((a, b) => b.count - a.count).slice(0, 8)
  const stars = reviewRows.filter(r => Number(r.stars) > 0)
  const avgStars = stars.length
    ? Math.round(stars.reduce((s, r) => s + Number(r.stars), 0) / stars.length * 10) / 10 : 0
  return {
    updated: now,
    users: { total: userTotal, verified, pendingVerify },
    tasks: { total: taskTotal, active: taskActive, done: taskDone, cancelled: taskCancelled,
      waitingProof, remindCount, escalateCount, escalated: Math.max(escalatedCount, escalateCount) },
    fund: Object.assign(balance, { total: balance.paid + balance.earned + balance.taskHold + balance.outHold }),
    platform: await platformStats(),
    suggest: { pending: suggestPending, done: suggestDone },
    chat: { pending: (await db.collection(CHAT).where({ unreadAdmin: _.gt(0) }).count().catch(() => ({ total: 0 }))).total || 0 },
    reviews: { total: reviewRows.length, avgStars },
    category, cityTop, trend
  }
}

// ---------------- 任务与凭证 ----------------
async function taskList(params) {
  const status = params.status || 'ALL'
  const category = params.category || ''
  const q = String(params.q || '').trim().toLowerCase()
  const skip = Math.max(0, Number(params.skip) || 0)
  let where = {}
  if (status === 'ACTIVE' || status === 'DONE' || status === 'CANCELLED') where.state = status
  if (category) where.category = category
  const raw = await getPage(TASKS, skip, 100, 'now', where)
  const now = Date.now()
  const matched = []
  for (const t of raw) {
    const m = taskMetrics(t, now)
    if (status === 'ESCALATED' && !(t.state === 'ACTIVE' && m.escalated > 0)) continue
    if (status === 'REMIND' && !(t.state === 'ACTIVE' && m.remind + m.escalated > 0)) continue
    if (status === 'WAITING' && !(t.state === 'ACTIVE' && m.waiting > 0)) continue
    if (q && !([t.id, t.title, t.desc, t.addr, t.city, t.owner].join(' ').toLowerCase().includes(q))) continue
    matched.push(t)
    if (matched.length === 20) break
  }
  return { rows: await enrichTasks(matched), nextSkip: skip + raw.length, hasMore: raw.length === 100 }
}
async function taskDetail(params) {
  const id = String(params.id || '').trim()
  check(id, '缺少任务编号')
  const r = await db.collection(TASKS).doc(id).get()
  check(r.data, '任务不存在')
  return (await enrichTasks([r.data]))[0]
}
async function taskDecision(params) {
  const action = String(params.action || '')
  check(['accept', 'reject', 'close'].includes(action), '不支持的处理方式')
  let res
  try {
    res = await cloud.callFunction({
      name: 'jhWallet',
      data: { adminToken: TOKEN, op: 'adminTask', action, params }
    })
  } catch (e) {
    console.error('[jhAdmin] 调用 jhWallet 失败', action, e)
    fail('调用资金服务失败：' + (e.message || '网络超时，请稍后重试'))
  }
  const out = res && (res.result || res)
  if (!out || !out.success) {
    console.error('[jhAdmin] 资金服务返回失败', action, out && out.message)
    fail((out && out.message) || '处理失败')
  }
  return out.data
}

// ---------------- 身份认证审核（保留兼容） ----------------
async function list(params) {
  const status = params.status || 'PENDING'
  const where = status === 'ALL' ? {} : { verifyStatus: status }
  const res = await db.collection(USERS).where(where).orderBy('verifyAt', 'desc').limit(50).get()
  const rows = res.data || []
  const urls = await tempUrls(rows.map(u => u.verifyFileID))
  return rows.map(u => ({
    _id: u._id, openid: u._openid || '', name: u.name || '微信用户', avatar: u.avatar || '',
    phone: u.phone || '', gender: u.gender || '', intro: u.intro || '',
    verifyStatus: normalized(u.verifyStatus), rawStatus: u.verifyStatus || 'NONE',
    verifyType: u.verifyType || '', verifyNote: u.verifyNote || '', verifyAt: ts(u.verifyAt),
    verifyFileID: u.verifyFileID || '', fileUrl: urls[u.verifyFileID] || '',
    profileComplete: !!(u.name && u.avatar && u.phone && u.gender),
    trustScore: Number.isFinite(u.trustScore) ? u.trustScore : null, banned: !!u.banned
  }))
}
async function decide(params) {
  const id = String(params.id || '').trim()
  const status = params.status
  const note = String(params.note || '').trim().slice(0, 200)
  check(id, '缺少用户编号')
  check(status === 'PASS' || status === 'REJECTED', '只能审核通过或驳回')
  check(status !== 'REJECTED' || note, '驳回时必须填写原因')
  const doc = await db.collection(USERS).doc(id).get()
  const openid = (doc.data && doc.data._openid) || ''
  await db.collection(USERS).doc(id).update({
    data: { verifyStatus: status, verifyNote: note, verifyHandledAt: Date.now() }
  })
  await writeLog('verify_' + status, { userId: id, note })
  // 审核结果直达小程序「消息 → 系统通知」，用户不必反复进认证页猜测结果
  if (openid) {
    const pass = status === 'PASS'
    try {
      await db.collection(NOTICES).add({
        data: {
          openid, now: Date.now(),
          type: pass ? 'verify_pass' : 'verify_reject',
          title: pass ? '身份认证已通过' : '身份认证未通过',
          desc: pass ? '平台已核验你的证件，现在可以发布和领取任务了' : ('原因：' + note + '，请重新提交证件照片'),
          taskId: ''
        }
      })
    } catch (e) { console.error('[jhAdmin] 认证结果系统通知写入失败', e.message) }
    // 同时尝试下发微信订阅消息；未订阅或模板未配置时静默跳过，不影响审核结果
    try {
      await cloud.callFunction({
        name: 'notify',
        data: {
          action: 'systemPush', adminToken: TOKEN,
          event: pass ? 'verifyPass' : 'verifyReject',
          uid: openid, reason: note
        }
      })
    } catch (e) { console.warn('[jhAdmin] 认证结果订阅消息下发失败', e.message) }
  }
  return { success: true }
}
async function stats() {
  const [pending, passed, rejected] = await Promise.all([
    countWhere(USERS, { verifyStatus: 'PENDING' }),
    db.collection(USERS).where({ verifyStatus: _.in(['PASS', 'APPROVED']) }).count().then(r => r.total).catch(() => 0),
    countWhere(USERS, { verifyStatus: 'REJECTED' })
  ])
  return { pending, passed, rejected }
}

// ---------------- 用户管理 ----------------
async function userList(params) {
  const q = String(params.q || '').trim().toLowerCase()
  const status = params.status || 'ALL'
  const skip = Math.max(0, Number(params.skip) || 0)
  const raw = await getPage(USERS, skip, 100, 'verifyAt')
  const matched = []
  for (const u of raw) {
    if (status !== 'ALL' && normalized(u.verifyStatus) !== status) continue
    if (q && !([u._id, u._openid, u.name, u.phone].join(' ').toLowerCase().includes(q))) continue
    matched.push(u)
    if (matched.length === 20) break
  }
  const accs = await userMap(matched.map(u => u._openid))
  const urls = await tempUrls(matched.map(u => u.verifyFileID))
  return {
    rows: matched.map(u => {
      const a = accs[u._openid] || {}
      return {
        _id: u._id, openid: u._openid || '', name: u.name || '微信用户', avatar: u.avatar || '',
        phone: u.phone || '', gender: u.gender || '', intro: u.intro || '',
        verifyStatus: normalized(u.verifyStatus), verifyType: u.verifyType || '', verifyAt: ts(u.verifyAt),
        fileUrl: urls[u.verifyFileID] || '', trustScore: Number.isFinite(u.trustScore) ? u.trustScore : null,
        trustCount: Number(u.trustCount) || 0, banned: !!u.banned,
        profileComplete: !!(u.name && u.avatar && u.phone && u.gender),
        balance: (Number(a.paid) || 0) + (Number(a.earned) || 0),
        taskHold: Number(a.taskHold) || 0
      }
    }),
    nextSkip: skip + raw.length, hasMore: raw.length === 100
  }
}
async function userAdjust(params) {
  const id = String(params.id || '').trim()
  check(id, '缺少用户编号')
  const data = {}
  if (params.trustScore !== undefined) {
    const score = Number(params.trustScore)
    check(Number.isInteger(score) && score >= 0 && score <= 100, '信誉分须为 0 至 100 的整数')
    data.trustScore = score
  }
  if (params.banned !== undefined) data.banned = !!params.banned
  check(Object.keys(data).length, '没有需要修改的字段')
  await db.collection(USERS).doc(id).update({ data })
  await writeLog('user_adjust', { userId: id, data })
  return { success: true }
}

// ---------------- 资金与账本 ----------------
async function fundList(params) {
  const kind = params.kind || 'ledger'
  const skip = Math.max(0, Number(params.skip) || 0)
  const q = String(params.q || '').trim().toLowerCase()
  const col = kind === 'accounts' ? ACC : kind === 'orders' ? ORDER : LOG
  const sort = kind === 'orders' ? 'now' : kind === 'accounts' ? 'seq' : 'now'
  const raw = await getPage(col, skip, 100, sort, kind === 'platform' ? { owner: PLATFORM } : {})
  const matched = []
  for (const r of raw) {
    if (kind === 'accounts' && r.id === PLATFORM) continue
    if (q && !([r.id, r.owner, r.title, r.ref, r.kind, r.status].join(' ').toLowerCase().includes(q))) continue
    matched.push(r)
    if (matched.length === 20) break
  }
  const users = await userMap(matched.map(r => r.owner))
  return {
    rows: matched.map(r => Object.assign({}, r, {
      name: r.owner === PLATFORM || r.id === PLATFORM ? '平台收入' : ((users[r.owner] && users[r.owner].name) || '微信用户'),
      now: ts(r.now)
    })),
    nextSkip: skip + raw.length, hasMore: raw.length === 100
  }
}

// ---------------- 评价管理 ----------------
async function reviewList(params) {
  const skip = Math.max(0, Number(params.skip) || 0)
  const raw = await getPage(REVIEWS, skip, 100, 'createTime')
  const rows = raw.slice(0, 20)
  const users = await userMap(rows.flatMap(r => [r.reviewer, r.target]))
  return {
    rows: rows.map(r => ({
      _id: r._id, taskId: r.taskId, reviewer: r.reviewer, target: r.target,
      reviewerName: (users[r.reviewer] && users[r.reviewer].name) || '微信用户',
      targetName: (users[r.target] && users[r.target].name) || '微信用户',
      stars: Number(r.stars) || 0, tags: r.tags || [], comment: r.comment || '',
      visible: !!r.visible, createTime: ts(r.createTime)
    })),
    nextSkip: skip + raw.length, hasMore: raw.length === 100
  }
}

// ---------------- 投诉建议工单（与在线客服完全分开） ----------------
async function suggestList(params) {
  const status = params.status || 'PENDING'
  const where = { kind: _.neq('service') }
  if (status !== 'ALL') where.status = status
  const res = await db.collection(SUGGESTIONS).where(where).orderBy('createTime', 'desc').limit(50).get()
  const rows = res.data || []
  const users = await userMap(rows.map(s => s.openid || s._openid))
  const urls = await tempUrls(rows.map(s => {
    const u = users[s.openid || s._openid]
    return u && u.avatar
  }))
  return rows.map(s => {
    const oid = s.openid || s._openid || ''
    const u = users[oid] || {}
    const av = u.avatar || ''
    return {
      _id: s._id, openid: oid,
      name: u.name || '微信用户',
      avatarUrl: /^https?:\/\//.test(av) ? av : (urls[av] || ''),
      kind: 'complaint',
      content: s.content || '', contact: s.contact || '',
      status: s.status === 'DONE' ? 'DONE' : 'PENDING',
      reply: s.reply || '', replyAt: ts(s.replyAt), createTime: ts(s.createTime)
    }
  })
}
async function suggestReply(params) {
  const id = String(params.id || '').trim()
  const reply = String(params.reply || '').trim().slice(0, 500)
  check(id, '缺少工单编号')
  check(reply, '请填写回复内容')
  const doc = await db.collection(SUGGESTIONS).doc(id).get().catch(() => null)
  const oid = doc && doc.data && (doc.data.openid || doc.data._openid) || ''
  await db.collection(SUGGESTIONS).doc(id).update({
    data: { status: 'DONE', reply, replyAt: Date.now() }
  })
  if (oid) {
    try {
      await db.collection(NOTICES).add({
        data: { openid: oid, now: Date.now(), type: 'feedback_reply',
          title: '投诉建议已回复', desc: reply, taskId: '' }
      })
    } catch (e) {}
  }
  await writeLog('suggest_reply', { id, reply })
  return { success: true }
}
async function suggestStats() {
  const where = { kind: _.neq('service') }
  const [pending, done] = await Promise.all([
    countWhere(SUGGESTIONS, Object.assign({}, where, { status: 'PENDING' })),
    countWhere(SUGGESTIONS, Object.assign({}, where, { status: 'DONE' }))
  ])
  return { pending, done }
}

// ---------------- 在线客服（jh_chat 会话，按顾客分会话） ----------------
async function chatLoadDoc(openid, create) {
  const r = await db.collection(CHAT).doc(openid).get().catch(() => null)
  if (r && r.data) return r.data
  if (!create) return null
  const users = await userMap([openid])
  const u = users[openid] || {}
  return {
    _id: openid, openid, name: u.name || '微信用户', avatar: u.avatar || '',
    messages: [], lastText: '', lastAt: 0, lastFrom: '', unreadAdmin: 0, unreadUser: 0
  }
}
async function chatList() {
  const r = await db.collection(CHAT).orderBy('lastAt', 'desc').limit(50).get().catch(() => null)
  let rows = (r && r.data) || []
  // 把历史客服留言自动迁移成会话，避免旧消息丢失
  const legacy = await db.collection(SUGGESTIONS).where({ kind: 'service' })
    .orderBy('createTime', 'asc').limit(100).get().catch(() => null)
  if (legacy && legacy.data && legacy.data.length) {
    const known = new Set(rows.map(x => x.openid))
    const users = await userMap(legacy.data.map(s => s.openid || s._openid))
    for (const s of legacy.data) {
      const oid = s.openid || s._openid || ''
      if (!oid || known.has(oid)) continue
      known.add(oid)
      const u = users[oid] || {}
      const msgs = []
      if (s.content) msgs.push({ from: 'user', text: s.content, now: ts(s.createTime) })
      if (s.reply) msgs.push({ from: 'admin', text: s.reply, now: ts(s.replyAt) || ts(s.createTime) })
      const doc = {
        _id: oid, openid: oid, name: u.name || '微信用户', avatar: u.avatar || '',
        messages: msgs.slice(-200), lastText: msgs.length ? msgs[msgs.length - 1].text : '',
        lastAt: msgs.length ? msgs[msgs.length - 1].now : ts(s.createTime),
        lastFrom: msgs.length ? msgs[msgs.length - 1].from : '', unreadAdmin: 0, unreadUser: 0
      }
      await db.collection(CHAT).doc(oid).set({ data: doc })
        .catch(() => db.collection(CHAT).add({ data: Object.assign({ _id: oid }, doc) }).catch(() => {}))
      rows.push(doc)
    }
    rows.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0))
  }
  const users = await userMap(rows.map(x => x.openid))
  const urls = await tempUrls(rows.map(x => {
    const u = users[x.openid] || {}
    return u.avatar || x.avatar
  }))
  return {
    rows: rows.map(x => {
      const u = users[x.openid] || {}
      const av = u.avatar || x.avatar || ''
      return {
        openid: x.openid, name: u.name || x.name || '微信用户',
        avatarUrl: /^https?:\/\//.test(av) ? av : (urls[av] || ''),
        messages: x.messages || [], lastText: x.lastText || '', lastAt: ts(x.lastAt),
        lastFrom: x.lastFrom || '', unreadAdmin: Number(x.unreadAdmin) || 0
      }
    })
  }
}
async function chatSend(params) {
  const openid = String(params.openid || '').trim()
  const text = String(params.text || '').trim().slice(0, 1000)
  check(openid, '缺少顾客编号')
  check(text, '请填写回复内容')
  const doc = await chatLoadDoc(openid, true)
  const now = Date.now()
  const messages = (doc.messages || []).concat([{ from: 'admin', text, now }]).slice(-200)
  const data = Object.assign({}, doc, {
    messages, lastText: text, lastAt: now, lastFrom: 'admin',
    unreadAdmin: 0, unreadUser: (Number(doc.unreadUser) || 0) + 1,
    updateTime: now
  })
  try {
    await db.collection(CHAT).doc(openid).set({ data })
  } catch (e) {
    await db.collection(CHAT).add({ data: Object.assign({ _id: openid }, data) })
  }
  try {
    await db.collection(NOTICES).add({
      data: { openid, now, type: 'chat_reply', title: '客服回复', desc: text, taskId: '' }
    })
  } catch (e) {}
  await writeLog('chat_reply', { userId: openid, reason: text.slice(0, 120) })
  return { success: true }
}
async function chatMarkRead(params) {
  const openid = String(params.openid || '').trim()
  check(openid, '缺少顾客编号')
  await db.collection(CHAT).doc(openid).update({ data: { unreadAdmin: 0 } }).catch(() => {})
  return { success: true }
}

// ---------------- 操作日志与云端通知 ----------------
async function logList() {
  const rows = await getPage(ADMIN_LOG, 0, 100, 'now')
  return rows.map(r => ({ _id: r._id, action: r.action, source: r.source || '',
    detail: r.taskId || r.userId || r.id || '', reason: r.reason || '', now: ts(r.now) }))
}
async function noticeList() {
  const rows = await getPage(NOTICES, 0, 100, 'now')
  return rows.map(r => ({ _id: r._id, openid: r.openid || '', type: r.type || '',
    title: r.title || '', desc: r.desc || '', taskId: r.taskId || '', now: ts(r.now) }))
}

exports.main = async (event = {}) => {
  const { token, action, params } = event
  if (token !== TOKEN) return { success: false, message: '管理口令不正确' }
  try {
    const p = params || {}
    let data
    if (action === 'overview') data = await overview()
    else if (action === 'taskList') data = await taskList(p)
    else if (action === 'taskDetail') data = await taskDetail(p)
    else if (action === 'taskDecision') data = await taskDecision(p)
    else if (action === 'userList') data = await userList(p)
    else if (action === 'userAdjust') data = await userAdjust(p)
    else if (action === 'fundList') data = await fundList(p)
    else if (action === 'reviewList') data = await reviewList(p)
    else if (action === 'logList') data = await logList()
    else if (action === 'noticeList') data = await noticeList()
    else if (action === 'list') data = await list(p)
    else if (action === 'decide') data = await decide(p)
    else if (action === 'stats') data = await stats()
    else if (action === 'suggestList') data = await suggestList(p)
    else if (action === 'suggestReply') data = await suggestReply(p)
    else if (action === 'suggestStats') data = await suggestStats()
    else if (action === 'chatList') data = await chatList()
    else if (action === 'chatSend') data = await chatSend(p)
    else if (action === 'chatMarkRead') data = await chatMarkRead(p)
    else fail('未知操作')
    return { success: true, data }
  } catch (e) {
    if (!e.business) console.error('[jhAdmin] 执行出错', action, e)
    return { success: false, message: e.business ? e.message : '服务异常，请稍后重试' }
  }
}
