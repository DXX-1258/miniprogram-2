// 云函数 chat
// 用 action 区分不同操作，一个云函数搞定消息板块的全部读写
//   send      发消息（同时更新会话摘要、对方未读 +1）
//   list      读取某个会话的历史消息
//   sessions  读取我的会话列表（顺带把对方昵称头像一起查好）
//   read      把某个会话的未读数清零
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const db = cloud.database()
const _ = db.command
function verified(status) { return status === 'APPROVED' || status === 'PASS' || status === '已通过' || status === true }

const MSG_PAGE = 100      // 云函数单次 get 上限 100 条
const MSG_MAX_PAGE = 5    // 最多翻 5 页，即 500 条历史消息
const MAX_CONTENT = 1000  // 单条消息最大长度

// 会话文档 _id：任务 + 双方 压成一个短字符串，双方算出来一致
function buildConvId(taskId, a, b) {
  const src = (taskId || 'dm') + '_' + [a, b].sort().join('_')
  let h = 5381
  for (let i = 0; i < src.length; i++) {
    h = ((h << 5) + h + src.charCodeAt(i)) & 0x7fffffff
  }
  return 'c' + h.toString(36)
}

// 会话里的另一个人
function pickTarget(session, myOpenid) {
  const list = session.userList || []
  const other = list.find(o => o && o !== myOpenid)
  if (other) return other
  if (session.userA && session.userA !== myOpenid) return session.userA
  if (session.userB && session.userB !== myOpenid) return session.userB
  return ''
}

exports.main = async (event, context) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) return { success: false, msg: '未登录' }

  const action = event.action

  try {
    if (action === 'send') return await sendMsg(event, OPENID)
    if (action === 'list') return await listMsg(event, OPENID)
    if (action === 'sessions') return await listSessions(OPENID)
    if (action === 'read') return await markRead(event, OPENID)
    if (action === 'tempUrls') return await tempUrls(event)
    if (action === 'serviceList') return await serviceList(OPENID)
    if (action === 'serviceSummary') return await serviceSummary(OPENID)
    if (action === 'serviceSend') return await serviceSend(event, OPENID)
    if (action === 'serviceRead') return await serviceRead(OPENID)
    return { success: false, msg: '未知操作：' + action }
  } catch (err) {
    console.error('[chat] 执行出错', action, err)
    return { success: false, msg: err.message || '服务异常' }
  }
}

/* ---------------------------- 发消息 ---------------------------- */
async function sendMsg(event, openid) {
  const targetOpenid = event.targetOpenid
  const taskId = event.taskId || ''
  const content = String(event.content || '').trim()

  // text 文字 / notice 系统通知 / image 图片（content 存的是云存储 fileID）
  let msgType = 'text'
  if (event.msgType === 'notice') msgType = 'notice'
  if (event.msgType === 'image') msgType = 'image'

  if (!targetOpenid) return { success: false, msg: '缺少接收人' }
  if (targetOpenid === openid) return { success: false, msg: '不能发给自己' }
  if (content.length > MAX_CONTENT) return { success: false, msg: '内容太长了' }

  if (msgType === 'image') {
    // 只接受云存储文件 ID，防止前端塞一个任意外链进来
    if (!/^cloud:\/\//.test(content)) return { success: false, msg: '图片地址不合法' }
  } else if (!content) {
    return { success: false, msg: '消息不能为空' }
  }

  // 会话列表里显示"[图片]"，不显示一长串 fileID
  const summaryText = msgType === 'image' ? '[图片]' : content

  // 1. 写入消息本体
  const addRes = await db.collection('chat_msg').add({
    data: {
      sendOpenid: openid,
      receiveOpenid: targetOpenid,
      content: content,
      type: msgType,
      taskId: taskId,
      createTime: db.serverDate()
    }
  })

  // 2. 更新会话摘要。先找已有会话（兼容没有 taskId 的老数据），找不到才新建
  const now = new Date()
  const summary = {
    lastContent: summaryText,
    lastTime: now,
    updateTime: now,
    lastSender: openid,
    ['unreadMap.' + targetOpenid]: _.inc(1)
  }

  const existRes = await db.collection('chat_session')
    .where({ userList: _.all([openid, targetOpenid]) })
    .limit(20)
    .get()

  const hit = existRes.data.find(s => !taskId || !s.taskId || s.taskId === taskId)

  if (hit) {
    await db.collection('chat_session').doc(hit._id).update({ data: summary })
  } else {
    await db.collection('chat_session').doc(buildConvId(taskId, openid, targetOpenid)).set({
      data: {
        taskId: taskId,
        userList: [openid, targetOpenid],
        lastContent: summaryText,
        lastTime: now,
        updateTime: now,
        lastSender: openid,
        unreadMap: { [targetOpenid]: 1 },
        createTime: now
      }
    })
  }

  return { success: true, data: { _id: addRes._id } }
}

/* ---------------------------- 读消息 ---------------------------- */
async function listMsg(event, openid) {
  const targetOpenid = event.targetOpenid
  const taskId = event.taskId || ''
  const since = Number(event.since) || 0 // 只取这个时间之后的消息，用于轮询增量

  if (!targetOpenid) return { success: false, msg: '缺少参数' }

  const where = {
    sendOpenid: _.in([openid, targetOpenid]),
    receiveOpenid: _.in([openid, targetOpenid])
  }
  if (since > 0) {
    where.createTime = _.gt(new Date(since))
  }

  const countRes = await db.collection('chat_msg').where(where).count()
  const total = countRes.total || 0
  const times = Math.max(1, Math.min(Math.ceil(total / MSG_PAGE), MSG_MAX_PAGE))

  const tasks = []
  for (let i = 0; i < times; i++) {
    tasks.push(
      db.collection('chat_msg')
        .where(where)
        .orderBy('createTime', 'asc')
        .skip(i * MSG_PAGE)
        .limit(MSG_PAGE)
        .get()
    )
  }
  const pages = await Promise.all(tasks)

  let list = []
  pages.forEach(p => {
    list = list.concat(p.data || [])
  })

  // 按任务隔离：老消息没有 taskId，保留显示
  if (taskId) {
    list = list.filter(m => !m.taskId || m.taskId === taskId)
  }

  return { success: true, data: list, total: list.length }
}

/* ---------------------------- 会话列表 ---------------------------- */
async function listSessions(openid) {
  const res = await db.collection('chat_session')
    .where({ userList: _.all([openid]) })
    .orderBy('updateTime', 'desc')
    .limit(50)
    .get()

  const rows = res.data || []

  // 把所有对方的 openid 收集起来，一次查完用户表，避免前端一个个查
  const targets = []
  rows.forEach(s => {
    const t = pickTarget(s, openid)
    if (t) targets.push(t)
  })
  const uniq = Array.from(new Set(targets))

  const userMap = {}
  if (uniq.length) {
    const uRes = await db.collection('users')
      .where({ _openid: _.in(uniq) })
      .limit(100)
      .get()
    uRes.data.forEach(u => {
      userMap[u._openid] = u
    })
    // 兜底：早期文档可能没写 _openid，再按 _id 查一遍
    const missing = uniq.filter(id => !userMap[id])
    if (missing.length) {
      const r2 = await db.collection('users')
        .where({ _id: _.in(missing) })
        .limit(100)
        .get()
      ;(r2.data || []).forEach(u => {
        userMap[u._openid || u._id] = u
      })
    }
  }

  // 头像存的是云存储 fileID，<image> 不能直接显示，云函数管理员身份换成临时链接。
  const avatarUrlMap = {}
  const avatarIds = uniq
    .map(id => userMap[id] && userMap[id].avatar)
    .filter(a => typeof a === 'string' && a.startsWith('cloud://'))
  if (avatarIds.length) {
    try {
      for (let i = 0; i < avatarIds.length; i += 50) {
        const { fileList } = await cloud.getTempFileURL({ fileList: avatarIds.slice(i, i + 50) })
        ;(fileList || []).forEach(f => {
          if (f && f.fileID && f.tempFileURL) avatarUrlMap[f.fileID] = f.tempFileURL
        })
      }
    } catch (e) {
      console.warn('[chat] 会话头像临时链接获取失败', e)
    }
  }

  // 顺带把任务标题查出来，列表里能区分"同一个人的不同任务"
  const taskIds = Array.from(new Set(rows.map(s => s.taskId).filter(Boolean)))
  const taskMap = {}
  if (taskIds.length) {
    const tRes = await db.collection('tasks')
      .where({ _id: _.in(taskIds) })
      .limit(100)
      .get()
    tRes.data.forEach(t => {
      taskMap[t._id] = t
    })
  }

  const list = []
  rows.forEach(s => {
    const target = pickTarget(s, openid)
    if (!target) return
    const u = userMap[target] || {}
    const t = s.taskId ? taskMap[s.taskId] : null
    const avatar = u.avatar || ''
    // 头像：cloud:// 换成临时链接；已经是 http 的直接用
    const avatarUrl = /^https?:\/\//.test(avatar) ? avatar : (avatarUrlMap[avatar] || '')
    list.push({
      _id: s._id,
      taskId: s.taskId || '',
      targetOpenid: target,
      nickName: u.name || '微信用户',
      avatar,
      avatarUrl,
      trustScore: Number.isFinite(u.trustScore) ? u.trustScore : null,
      verified: verified(u.verifyStatus),
      taskTitle: (t && t.taskDesc) || '',
      lastContent: s.lastContent || '',
      lastTime: s.lastTime || s.updateTime || null,
      unread: (s.unreadMap && s.unreadMap[openid]) || 0
    })
  })

  return { success: true, data: list }
}

/* ---------------------------- 官方客服会话（jh_chat） ---------------------------- */
// 一个用户一条会话，消息按数组追加；客服后台用 jhAdmin 的 chatSend 追加 from:'admin'。
const SERVICE_CHAT = 'jh_chat'
async function serviceDoc(openid, create) {
  const r = await db.collection(SERVICE_CHAT).doc(openid).get().catch(() => null)
  if (r && r.data) return r.data
  if (!create) return null
  const u = await db.collection('users').where({ _openid: openid }).limit(1).get().catch(() => ({ data: [] }))
  const me = (u.data || [])[0] || {}
  return { _id: openid, openid, name: me.name || '微信用户', avatar: me.avatar || '',
    messages: [], lastText: '', lastAt: 0, lastFrom: '', unreadAdmin: 0, unreadUser: 0 }
}
async function serviceList(openid) {
  const doc = await serviceDoc(openid, false)
  if (!doc) return { success: true, data: { messages: [], unreadUser: 0, lastAt: 0, lastFrom: '' } }
  await db.collection(SERVICE_CHAT).doc(openid).update({ data: { unreadUser: 0 } }).catch(() => {})
  return {
    success: true,
    data: {
      messages: doc.messages || [],
      unreadUser: Number(doc.unreadUser) || 0,
      lastText: doc.lastText || '',
      lastAt: doc.lastAt || 0,
      lastFrom: doc.lastFrom || ''
    }
  }
}
// 只取摘要，不动未读数。消息列表要靠它显示「客服有新回复」，取一次就清零会把红点吃掉。
async function serviceSummary(openid) {
  const doc = await serviceDoc(openid, false)
  if (!doc) return { success: true, data: { lastText: '', lastAt: 0, unreadUser: 0 } }
  return {
    success: true,
    data: {
      lastText: doc.lastText || '',
      lastAt: doc.lastAt || 0,
      lastFrom: doc.lastFrom || '',
      unreadUser: Number(doc.unreadUser) || 0
    }
  }
}
async function serviceSend(event, openid) {
  const text = String(event.content || '').trim().slice(0, 1000)
  if (!text) return { success: false, msg: '消息不能为空' }
  const doc = await serviceDoc(openid, true)
  const now = Date.now()
  const messages = (doc.messages || []).concat([{ from: 'user', text, now }]).slice(-200)
  const data = Object.assign({}, doc, {
    messages, lastText: text, lastAt: now, lastFrom: 'user',
    unreadAdmin: (Number(doc.unreadAdmin) || 0) + 1, unreadUser: 0, updateTime: now
  })
  try {
    await db.collection(SERVICE_CHAT).doc(openid).set({ data })
  } catch (e) {
    // 集合首次写入时部分环境不支持 doc().set 隐式建集合，改用 add 创建
    await db.collection(SERVICE_CHAT).add({ data: Object.assign({ _id: openid }, data) })
  }
  return { success: true, data: { now } }
}
async function serviceRead(openid) {
  await db.collection(SERVICE_CHAT).doc(openid).update({ data: { unreadUser: 0 } }).catch(() => {})
  return { success: true }
}

/* ---------------------------- 图片临时链接 ---------------------------- */
// 免费版云存储只有「仅创建者可读写」，别人直接访问图片会被拒。
// 云函数是管理员身份，能拿到临时链接，客户端拿这个链接就能显示了。
async function tempUrls(event) {
  const fileList = (event.fileList || [])
    .filter(f => typeof f === 'string' && f.startsWith('cloud://'))
    .slice(0, 50)

  if (!fileList.length) return { success: true, data: [] }

  const res = await cloud.getTempFileURL({ fileList })
  return { success: true, data: res.fileList || [] }
}

/* ---------------------------- 未读清零 ---------------------------- */
async function markRead(event, openid) {
  const targetOpenid = event.targetOpenid
  const taskId = event.taskId || ''
  if (!targetOpenid) return { success: false, msg: '缺少参数' }

  const res = await db.collection('chat_session')
    .where({ userList: _.all([openid, targetOpenid]) })
    .limit(20)
    .get()

  const hit = res.data.find(s => !taskId || !s.taskId || s.taskId === taskId)
  if (!hit) return { success: true }

  await db.collection('chat_session').doc(hit._id).update({
    data: { ['unreadMap.' + openid]: 0 }
  })

  return { success: true }
}
