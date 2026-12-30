// 江湖令 · 用户资料 / 证件审核 / 双向信誉评价
// 所有写入都只认微信上下文中的 OPENID，客户端传来的 uid 一律不采信。
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const USERS = 'users'
const REVIEWS = 'jh_reviews'
const TASK_TABLES = ['jh_tasks', 'jh_mock_tasks']
const TAGS = ['守时', '靠谱', '沟通顺畅', '认真细致', '爽快', '态度好', '未按约完成', '沟通困难', '迟到', '不符描述']
const PHONE_RE = /^1[3-9]\d{9}$/

function fail(msg) { const e = new Error(msg); e.business = true; throw e }
function check(ok, msg) { if (!ok) fail(msg) }
function clean(v, max) { return typeof v === 'string' ? v.trim().slice(0, max) : '' }
function isApproved(status) {
  return status === 'APPROVED' || status === 'PASS' || status === '已通过' || status === true
}
function normalizedStatus(status) {
  return isApproved(status) ? 'APPROVED' : (status || 'NONE')
}

async function userDoc(uid) {
  const r = await db.collection(USERS).where({ _openid: uid }).limit(1).get()
  return r.data[0] || null
}

async function ensureUser(uid) {
  const u = await userDoc(uid)
  if (u) return u._id
  const add = await db.collection(USERS).add({ data: { _openid: uid, createAt: Date.now() } })
  return add._id
}

function publicUser(u) {
  if (!u) return null
  const score = Number(u.trustScore)
  // 微信不给真实昵称，没填过资料的人名字是「微信用户」。统一换成「侠客·末4位」
  const raw = String(u.name || '').trim()
  const name = raw && raw !== '微信用户' ? raw : '侠客·' + String(u._openid || u._id || '').slice(-4)
  return {
    name,
    avatar: u.avatar || '',
    intro: u.intro || '',
    gender: u.gender || '',
    verified: isApproved(u.verifyStatus),
    verifyStatus: normalizedStatus(u.verifyStatus),
    verifyType: u.verifyType || '',
    verifyNote: u.verifyNote || '',
    trustScore: Number.isFinite(score) && score >= 0 ? score : null,
    trustCount: Number(u.trustCount) || 0
  }
}

async function tempAvatars(list) {
  const ids = Array.from(new Set(list.map(x => x && x.avatar).filter(a => typeof a === 'string' && a.startsWith('cloud://'))))
  const map = {}
  if (!ids.length) return map
  try {
    for (let i = 0; i < ids.length; i += 50) {
      const { fileList } = await cloud.getTempFileURL({ fileList: ids.slice(i, i + 50) })
      ;(fileList || []).forEach(f => { if (f && f.fileID && f.tempFileURL) map[f.fileID] = f.tempFileURL })
    }
  } catch (e) {
    console.warn('[jhUser] 头像临时链接获取失败', e)
  }
  return map
}

function avatarView(u, map) {
  const v = publicUser(u)
  if (!v) return null
  v.avatarUrl = map[v.avatar] || ''
  return v
}

/* ---------------------- 我的资料 ---------------------- */
async function getMine(uid) {
  const u = await userDoc(uid)
  const p = publicUser(u) || { name: '微信用户', avatar: '', intro: '', gender: '', verified: false,
    verifyStatus: 'NONE', verifyType: '', verifyNote: '', trustScore: null, trustCount: 0 }
  return {
    ...p,
    phone: u && u.phone ? u.phone.replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2') : '',
    hasPhone: !!(u && u.phone),
    profileComplete: !!(u && u.name && u.avatar && u.phone && u.gender),
    verifyFileID: u && isApproved(u.verifyStatus) ? '' : ((u && u.verifyFileID) || '')
  }
}

async function saveProfile(uid, p) {
  const name = clean(p.name, 20)
  const intro = clean(p.intro, 100)
  const gender = p.gender === '男' || p.gender === '女' ? p.gender : ''
  const avatar = clean(p.avatar, 300)
  const phone = clean(p.phone, 20)
  check(name.length >= 1, '请填写昵称')
  check(gender, '请选择性别')
  check(!phone || PHONE_RE.test(phone), '手机号格式不正确')
  if (avatar) {
    check(avatar.startsWith('cloud://') && avatar.split('/').slice(3).join('/').startsWith('jhAvatar/' + uid + '/'),
      '头像请先上传后再保存')
  }
  const id = await ensureUser(uid)
  const u = await userDoc(uid)
  const next = {
    name, intro, gender, avatar,
    phone: phone || (u && u.phone) || '',
    profileComplete: !!(name && avatar && (phone || (u && u.phone)) && gender),
    updateAt: Date.now()
  }
  await db.collection(USERS).doc(id).update({ data: next })
  return getMine(uid)
}

// 手机号授权：需要小程序主体已开通「获取手机号」权限。失败时前端降级为手动填写。
async function getPhone(uid, code) {
  check(typeof code === 'string' && code.length > 10, '缺少手机号授权码')
  const res = await cloud.openapi.phonenumber.getPhoneNumber({ code })
  const info = res && res.phoneInfo
  const phone = info && (info.phoneNumber || info.purePhoneNumber)
  check(phone && PHONE_RE.test(phone), '未能获取手机号，请手动填写')
  const id = await ensureUser(uid)
  await db.collection(USERS).doc(id).update({ data: { phone, updateAt: Date.now() } })
  return { phone: phone.replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2') }
}

/* ---------------------- 证件审核 ---------------------- */
async function submitVerify(uid, p) {
  const u = await userDoc(uid)
  check(u && u.name && u.avatar && u.phone && u.gender, '请先完善个人信息')
  const type = p.type === 'idcard' || p.type === 'student' ? p.type : ''
  check(type, '请选择证件类型')
  const fileID = clean(p.fileID, 300)
  check(fileID.startsWith('cloud://') && fileID.split('/').slice(3).join('/').startsWith('jhVerify/' + uid + '/'),
    '证件照片请先上传后再提交')
  const id = await ensureUser(uid)
  await db.collection(USERS).doc(id).update({
    data: { verifyStatus: 'PENDING', verifyType: type, verifyFileID: fileID, verifyNote: '', verifyAt: Date.now() }
  })
  return { success: true }
}

async function getVerify(uid) {
  const u = await userDoc(uid)
  const fileID = (u && u.verifyFileID) || ''
  let fileUrl = ''
  if (fileID.startsWith('cloud://')) {
    try {
      const { fileList } = await cloud.getTempFileURL({ fileList: [fileID] })
      fileUrl = (fileList && fileList[0] && fileList[0].tempFileURL) || ''
    } catch (e) {
      console.warn('[jhUser] 证件预览链接获取失败', e)
    }
  }
  return {
    status: normalizedStatus(u && u.verifyStatus),
    type: (u && u.verifyType) || '',
    note: (u && u.verifyNote) || '',
    fileID,
    fileUrl,
    profileComplete: !!(u && u.name && u.avatar && u.phone && u.gender)
  }
}

/* ---------------------- 信誉评价 ---------------------- */
async function findTask(id) {
  for (const table of TASK_TABLES) {
    const r = await db.collection(table).doc(id).get().catch(() => null)
    if (r && r.data) return r.data
  }
  return null
}

async function reviewsWhere(where, skip = 0, limit = 100) {
  // 云函数单次 get 最多 100 条，超过会直接报「服务异常」；按 100 分页累积
  const out = []
  const PAGE = 100
  for (let offset = skip; out.length < limit; offset += PAGE) {
    const take = Math.min(PAGE, limit - out.length)
    const r = await db.collection(REVIEWS).where(where)
      .orderBy('createTime', 'desc').skip(offset).limit(take).get()
    const rows = r.data || []
    out.push(...rows)
    if (rows.length < take) break
  }
  return out
}

async function recompute(uid) {
  const rows = await reviewsWhere({ target: uid, visible: true }, 0, 500)
  const n = rows.length
  const score = n ? Math.round(rows.reduce((s, r) => s + Number(r.stars || 0), 0) / n * 20) : null
  const u = await userDoc(uid)
  if (u) await db.collection(USERS).doc(u._id).update({ data: { trustScore: score, trustCount: n } })
  return { score, count: n }
}

// 写一条评价并处理「双方都提交后同时公开」；返回是否触发公开
async function writeReview(uid, taskId, target, stars, tags, comment) {
  const old = await reviewsWhere({ taskId, reviewer: uid, target }, 0, 1)
  if (old.length) return { duplicated: true, bothSubmitted: false }
  const add = await db.collection(REVIEWS).add({
    data: { taskId, reviewer: uid, target, stars, tags, comment, visible: false, createTime: Date.now() }
  })
  const opposite = await reviewsWhere({ taskId, reviewer: target, target: uid }, 0, 1)
  if (opposite.length) {
    await db.collection(REVIEWS).doc(add._id).update({ data: { visible: true } })
    if (!opposite[0].visible) {
      await db.collection(REVIEWS).doc(opposite[0]._id).update({ data: { visible: true } })
    }
  }
  return { duplicated: false, bothSubmitted: !!opposite.length }
}

async function submitReview(uid, p) {
  const taskId = clean(p.taskId, 64)
  const target = clean(p.target, 64)
  const stars = Number(p.stars)
  const tags = Array.isArray(p.tags) ? p.tags.filter(t => TAGS.includes(t)).slice(0, 3) : []
  const comment = clean(p.comment, 200)
  check(taskId && target, '缺少任务或评价对象')
  check(target !== uid, '不能评价自己')
  check(Number.isInteger(stars) && stars >= 1 && stars <= 5, '请选择 1 至 5 星')
  const t = await findTask(taskId)
  check(t, '旧任务暂不支持评价')
  check(t.state === 'DONE', '任务完成后才能评价')
  const mine = t.owner === uid
  const me = (t.members || []).find(m => m.uid === uid)
  check(mine || me, '你不是这个任务的参与者')
  if (mine) {
    check((t.members || []).some(m => m.uid === target && m.settled), '只能评价已结算的接单人')
  } else {
    check(target === t.owner && me.settled, '只能评价已结算的发布者')
  }

  const res = await writeReview(uid, taskId, target, stars, tags, comment)
  if (res.duplicated) return { duplicated: true, score: (await userDoc(target) || {}).trustScore || null }
  const myScore = await recompute(uid)
  const targetScore = await recompute(target)
  return { score: myScore.score, targetScore: targetScore.score, bothSubmitted: res.bothSubmitted }
}

// 整单完成后，雇主一次给所有已结算侠客批量评价；可逐人覆盖星级/标签/说明
async function submitBatchReviews(uid, p) {
  const taskId = clean(p.taskId, 64)
  const items = Array.isArray(p.items) ? p.items.slice(0, 50) : []
  check(taskId && items.length, '缺少任务或评价对象')
  const t = await findTask(taskId)
  check(t, '旧任务暂不支持评价')
  check(t.owner === uid, '只有雇主可以批量评价侠客')
  check(t.state === 'DONE', '全部侠客完成任务后才能评价')
  const settled = new Set((t.members || []).filter(m => m.settled).map(m => m.uid))
  const seen = new Set()
  const valid = []
  for (const it of items) {
    const target = clean(it && it.target, 64)
    const stars = Number(it && it.stars)
    const tags = Array.isArray(it && it.tags) ? it.tags.filter(x => TAGS.includes(x)).slice(0, 3) : []
    const comment = clean(it && it.comment, 200)
    check(target && settled.has(target), '只能评价已结算的接单人')
    check(Number.isInteger(stars) && stars >= 1 && stars <= 5, '请选择 1 至 5 星')
    if (seen.has(target)) continue
    seen.add(target)
    valid.push({ target, stars, tags, comment })
  }
  let created = 0
  let both = 0
  for (const it of valid) {
    const r = await writeReview(uid, taskId, it.target, it.stars, it.tags, it.comment)
    if (!r.duplicated) {
      created++
      if (r.bothSubmitted) both++
      await recompute(it.target)
    }
  }
  const myScore = await recompute(uid)
  return { created, bothSubmitted: both > 0, score: myScore.score }
}

async function pendingReviews(uid) {
  const rows = []
  for (const table of TASK_TABLES) {
    // 单表失败（如旧集合未建/权限异常）不应让整个待评接口报错
    try {
      const r = await db.collection(table)
        .where(_.or([{ owner: uid }, { participants: uid }]))
        .orderBy('now', 'desc').limit(50).get()
      rows.push(...(r.data || []))
    } catch (e) {
      console.warn('[jhUser] 待评任务读取失败', table, e && e.message)
    }
  }
  const done = rows.filter(t => t.state === 'DONE')
  const ids = Array.from(new Set(done.map(t => t.id)))
  const mineReviews = ids.length ? await reviewsWhere({ reviewer: uid, taskId: _.in(ids) }, 0, 500) : []
  const reviewed = new Set(mineReviews.map(r => r.taskId + '_' + r.target))
  // 按任务分组：整单完成后才出现；雇主多人任务一次展示所有待评侠客，避免逐人弹窗
  const groupsMap = new Map()
  const addTarget = (t, role, target) => {
    const key = t.id + '_' + role
    if (!groupsMap.has(key)) {
      groupsMap.set(key, {
        taskId: t.id, taskTitle: t.title || t.desc || '',
        role, multi: false, targets: []
      })
    }
    const g = groupsMap.get(key)
    g.targets.push({ target, targetName: '', avatarUrl: '' })
    g.multi = g.targets.length > 1
  }
  for (const t of done) {
    if (t.owner === uid) {
      for (const m of (t.members || [])) {
        if (m.settled && !reviewed.has(t.id + '_' + m.uid)) addTarget(t, '雇主评侠客', m.uid)
      }
    } else if (t.owner && !reviewed.has(t.id + '_' + t.owner)) {
      const me = (t.members || []).find(m => m.uid === uid)
      if (me && me.settled) addTarget(t, '侠客评雇主', t.owner)
    }
  }
  const groups = Array.from(groupsMap.values())
  const uids = Array.from(new Set(groups.reduce((arr, g) => arr.concat(g.targets.map(x => x.target)), [])))
  const users = {}
  if (uids.length) {
    const uRes = await db.collection(USERS).where({ _openid: _.in(uids) }).limit(100).get()
    ;(uRes.data || []).forEach(u => { users[u._openid] = u })
  }
  const avatarMap = await tempAvatars(uids.map(id => users[id]).filter(Boolean))
  groups.forEach(g => {
    g.targets.forEach(x => {
      const v = avatarView(users[x.target], avatarMap)
      x.targetName = (v && v.name) || '微信用户'
      x.avatarUrl = (v && v.avatarUrl) || ''
    })
  })
  return groups
}

async function trustOf(uid, target, skip) {
  const u = await userDoc(target)
  const map = await tempAvatars([u])
  const profile = avatarView(u, map) || { name: '微信用户', avatar: '', avatarUrl: '', intro: '',
    verified: false, verifyStatus: 'NONE', trustScore: null, trustCount: 0 }
  const rows = await reviewsWhere({ target, visible: true }, skip, 20)
  const reviewers = []
  for (const r of rows) {
    const ru = await userDoc(r.reviewer)
    reviewers.push(ru)
  }
  const rmap = await tempAvatars(reviewers)
  const reviews = rows.map((r, i) => ({
    stars: r.stars, tags: r.tags || [], comment: r.comment || '', createTime: r.createTime,
    reviewer: avatarView(reviewers[i], rmap) || { name: '江湖同道', avatarUrl: '' }
  }))
  return { profile, reviews, more: rows.length === 20 }
}

exports.main = async (event = {}) => {
  const { OPENID: uid } = cloud.getWXContext()
  if (!uid) return { success: false, message: '未登录' }
  const op = event.op || ''
  const p = event.params || {}
  try {
    let data
    if (op === 'getMine') data = await getMine(uid)
    else if (op === 'saveProfile') data = await saveProfile(uid, p)
    else if (op === 'getPhone') data = await getPhone(uid, p.code)
    else if (op === 'submitVerify') data = await submitVerify(uid, p)
    else if (op === 'getVerify') data = await getVerify(uid)
    else if (op === 'getTrust') data = await trustOf(uid, p.openid || uid, Number(p.skip) || 0)
    else if (op === 'submitReview') data = await submitReview(uid, p)
    else if (op === 'submitBatchReviews') data = await submitBatchReviews(uid, p)
    else if (op === 'pendingReviews') data = await pendingReviews(uid)
    else fail('未知操作')
    return { success: true, data }
  } catch (e) {
    if (!e.business) console.error('[jhUser] 执行出错', op, e)
    return { success: false, message: e.business ? e.message : '服务异常，请稍后重试' }
  }
}
