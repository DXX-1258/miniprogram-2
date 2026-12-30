const cloud=require('wx-server-sdk')
cloud.init({env:cloud.DYNAMIC_CURRENT_ENV})
const {engine,ORDER,TASK:BASE_TASK,validId,check,summary}=require('./core')
const {orderKey,cloudStore}=require('./store')
const {payments}=require('./service')
const {credentials,provider,notification}=require('./wechat')
const { fundLegacy, linkedTasks } = require('./legacy')
const db = cloud.database({ throwOnNotFound: false })
function verified(status) { return status === 'APPROVED' || status === 'PASS' || status === '已通过' || status === true }

// 云端决定资金通道。默认仅模拟，不读取正式商户凭据，不处理正式回调或查单。
const mode = process.env.JH_PAYMENT_MODE || 'mock'
const expectedApp = process.env.JH_APPID || (mode === 'mock' ? 'wx2f5b4e375fd95c17' : '')
const store = cloudStore(db, mode)
const ADMIN_TOKEN = process.env.JH_ADMIN_TOKEN || 'AgwguRxpxzh8hH'
const TASK = store.tableName(BASE_TASK), NOTICES = 'jh_notices', ADMIN_LOG = 'jh_admin_log'
const REMIND_MS = 30 * 60 * 1000, ESCALATE_MS = 60 * 60 * 1000

// 小程序通过 wx.cloud.callFunction 调用 jhWallet，data.op 决定业务分支。仅允许下面列出的操作。
const business=['getProfile','saveProfile','wallet','list','orders','ledger','myNotices','publish','publishWithTitle','take','proof','bargain','bargainDecide','reject','giveUp','cancel','settle','settleOne']
const payment=['recharge','withdraw','query','resume','close']
function ts(v) {
  if (!v) return 0
  if (v instanceof Date) return v.getTime()
  if (typeof v === 'number') return v
  if (typeof v === 'object' && v.$date) return new Date(v.$date).getTime() || 0
  const n = new Date(v).getTime()
  return isNaN(n) ? 0 : n
}
async function writeNotice(openid, item) {
  if (!openid) return
  try {
    await db.collection(NOTICES).add({ data: Object.assign({ openid, now: Date.now() }, item) })
  } catch (e) { console.warn('[jhWallet] 通知写入失败', e.message) }
}
async function writeLog(action, detail) {
  try {
    await db.collection(ADMIN_LOG).add({ data: Object.assign({ action, now: Date.now(), source: 'jhWallet' }, detail) })
  } catch (e) {}
}
// 会话文档编号：与 chat 云函数 buildConvId 保持同一算法，双方算出来一致。
function convId(taskId, a, b) {
  const src = (taskId || 'dm') + '_' + [a, b].sort().join('_')
  let h = 5381
  for (let i = 0; i < src.length; i++) h = ((h << 5) + h + src.charCodeAt(i)) & 0x7fffffff
  return 'c' + h.toString(36)
}
// 验收完成后，往「雇主 ↔ 接单人」的会话里写一张任务完成卡片，双方都能看到。
// 写失败不影响验收本身，只记日志。
async function writeTaskCard(taskId, ownerUid, memberUid) {
  try {
    if (!ownerUid || !memberUid) return
    // 重复验收（网络重试、整单结算叠加单人验收）只留一张卡片
    const dup = await db.collection('chat_msg')
      .where({ taskId, type: 'taskCard', receiveOpenid: memberUid }).limit(1).get()
    if ((dup.data || []).length) return
    const r = await db.collection(TASK).doc(taskId).get()
    const t = r && r.data
    if (!t) return
    const nameOf = async uid => {
      try {
        const u = await db.collection('users').where({ _openid: uid }).limit(1).get()
        const doc = (u.data || [])[0]
        return (doc && doc.name) || '微信用户'
      } catch (e) { return '微信用户' }
    }
    const [ownerName, memberName] = await Promise.all([nameOf(ownerUid), nameOf(memberUid)])
    const title = String(t.desc || '').slice(0, 40)
    const payload = JSON.stringify({
      taskId, title,
      money: (Number(t.unitFen || 0) / 100).toFixed(2),
      ownerName, memberName, ownerUid, memberUid,
      now: Date.now()
    })
    await db.collection('chat_msg').add({
      data: {
        sendOpenid: ownerUid,
        receiveOpenid: memberUid,
        content: payload,
        type: 'taskCard',
        taskId,
        createTime: db.serverDate()
      }
    })
    const summary = '[任务完成] ' + title
    const now = new Date()
    const sid = convId(taskId, ownerUid, memberUid)
    const exist = await db.collection('chat_session').doc(sid).get().catch(() => null)
    if (exist && exist.data) {
      await db.collection('chat_session').doc(sid).update({
        data: {
          lastContent: summary, lastTime: now, updateTime: now, lastSender: ownerUid,
          ['unreadMap.' + memberUid]: db.command.inc(1)
        }
      })
    } else {
      await db.collection('chat_session').doc(sid).set({
        data: {
          taskId, userList: [ownerUid, memberUid],
          lastContent: summary, lastTime: now, updateTime: now, lastSender: ownerUid,
          unreadMap: { [memberUid]: 1 },
          createTime: now
        }
      })
    }
  } catch (e) { console.warn('[jhWallet] 完成卡片写入失败', e.message) }
}
// 议价发起/结果都往「雇主 ↔ 侠客」会话写一张卡片，和任务完成卡片同款样式。
async function writeBargainCard(t, b) {
  try {
    const ownerUid = t.owner, memberUid = b.uid
    if (!ownerUid || !memberUid) return
    // 同一议价同一状态重复写卡片时去重（网络重试、轮询叠加）
    const dup = await db.collection('chat_msg')
      .where({ taskId: t.id, type: 'bargainCard', bargainId: b.id, bargainStatus: b.status }).limit(1).get()
    if ((dup.data || []).length) return
    const users = store.usersInfo ? await store.usersInfo([ownerUid, memberUid]) : {}
    const nameOf = uid => {
      const raw = String((users[uid] || {}).name || '').trim()
      return raw && raw !== '微信用户' ? raw : (uid === ownerUid ? '雇主' : '侠客·' + String(uid || '').slice(-4))
    }
    const payload = JSON.stringify({
      taskId: t.id, title: String(t.desc || '').slice(0, 40), bargainId: b.id,
      from: (Number(b.fromFen) / 100).toFixed(2), to: (Number(b.toFen) / 100).toFixed(2),
      diff: ((Number(b.toFen) - Number(b.fromFen)) / 100).toFixed(2),
      note: b.note || '', status: b.status, reason: b.reason || '',
      ownerName: nameOf(ownerUid), memberName: nameOf(memberUid), ownerUid, memberUid,
      now: Date.now()
    })
    const pending = b.status === 'PENDING'
    const sendOpenid = pending ? memberUid : ownerUid
    const receiveOpenid = pending ? ownerUid : memberUid
    await db.collection('chat_msg').add({
      data: {
        sendOpenid, receiveOpenid, content: payload, type: 'bargainCard', taskId: t.id,
        bargainId: b.id, bargainStatus: b.status, createTime: db.serverDate()
      }
    })
    const summary = pending ? '[议价] ' + String(t.desc || '').slice(0, 30) :
      '[议价' + (b.status === 'ACCEPTED' ? '已同意' : '已婉拒') + '] ' + String(t.desc || '').slice(0, 30)
    const now = new Date()
    const sid = convId(t.id, ownerUid, memberUid)
    const exist = await db.collection('chat_session').doc(sid).get().catch(() => null)
    if (exist && exist.data) {
      await db.collection('chat_session').doc(sid).update({
        data: {
          lastContent: summary, lastTime: now, updateTime: now, lastSender: sendOpenid,
          ['unreadMap.' + receiveOpenid]: db.command.inc(1)
        }
      })
    } else {
      await db.collection('chat_session').doc(sid).set({
        data: {
          taskId: t.id, userList: [ownerUid, memberUid],
          lastContent: summary, lastTime: now, updateTime: now, lastSender: sendOpenid,
          unreadMap: { [receiveOpenid]: 1 }, createTime: now
        }
      })
    }
  } catch (e) { console.warn('[jhWallet] 议价卡片写入失败', e.message) }
}
async function systemPush(event, taskId, member, extra) {
  try {
    await cloud.callFunction({
      name: 'notify',
      data: Object.assign({ action: 'systemPush', adminToken: ADMIN_TOKEN, event, taskId, member: member || '' }, extra || {})
    })
  } catch (e) { console.warn('[jhWallet] 订阅消息下发失败', event, e.message) }
}
// 微信支付 HTTPS 通知入口。验签后取商户订单号，再主动向微信查单确认结果。
async function callback(event) {
  try {
    const c=credentials()
    const id=validId(notification(c,event))
    const order=await store.run(tx=>tx.get(ORDER,id))
    if(!order)throw new Error('No matching order')
    const result=await payments(store,order.owner,provider(c)).inspect(id)
    if(result.status==='PENDING')throw new Error('Rechecking')
    return {statusCode:204,body:''}
  } catch(e) {
    return {statusCode:500,body:JSON.stringify({code:'FAIL',message:'Not confirmed'})}
  }
}
// 超时扫描：每 5 分钟由定时器调用，30 分钟催办雇主验收，60 分钟进入人工介入队列。
// 所有标记写在任务成员上，重复扫描幂等；同时写云端通知并下发微信订阅消息。
async function scanOverdue() {
  const now = Date.now()
  let rows = []
  try {
    const r = await db.collection(TASK).where({ state: 'ACTIVE' })
      .orderBy('now', 'desc').limit(100).get()
    rows = r.data || []
  } catch (e) { console.warn('[scanOverdue] 读取任务失败', e.message); return }
  for (const t of rows) {
    const members = t.members || []
    let changed = false
    for (const m of members) {
      if (!m.proof || m.settled) continue
      const proofAt = ts(m.proof.now)
      if (!proofAt) continue
      const elapsed = now - proofAt
      if (elapsed >= ESCALATE_MS && !m.escalate60At) {
        m.escalate60At = now
        changed = true
        await writeNotice(t.owner, { type: 'verify_escalated', title: '平台已介入验收',
          desc: '侠客提交凭证已满1小时仍未验收，平台人工客服将核验凭证并处理', taskId: t.id })
        await writeNotice(m.uid, { type: 'verify_escalated', title: '已转人工客服处理',
          desc: '雇主超过1小时未验收，平台人工客服将查看凭证并尽快给出结果', taskId: t.id })
        await systemPush('escalated', t.id, m.uid)
        await writeLog('escalate', { taskId: t.id, member: m.uid, elapsed })
      } else if (elapsed >= REMIND_MS && !m.remind30At) {
        m.remind30At = now
        changed = true
        await writeNotice(t.owner, { type: 'verify_remind', title: '请尽快验收任务',
          desc: '侠客提交凭证已满30分钟，请及时验收；满1小时平台将人工介入', taskId: t.id })
        await writeNotice(m.uid, { type: 'verify_remind', title: '已提醒雇主验收',
          desc: '已通知雇主尽快验收，若1小时内仍未处理，平台将人工客服介入', taskId: t.id })
        await systemPush('remind', t.id, m.uid)
      }
    }
    if (changed) {
      await db.collection(TASK).doc(t.id).update({
        data: { members, escalated: members.some(m => !!m.escalate60At), updated: now }
      }).catch(e => console.warn('[scanOverdue] 写入任务失败', t.id, e.message))
    }
  }
}
// 定时检查长时间未确认的订单，优先查询最久没有检查过的订单。这里只查原单，不创建新交易。
async function reconcile(){
  await scanOverdue()
  if(!process.env.JH_MCHID)return
  const channel=provider(credentials())
  const {data}=await db.collection(ORDER).where({status:'PENDING'}).orderBy('lastChecked','asc').limit(8).get()
  for (const o of data) {
    await db.collection(ORDER).doc(o.id).update({data:{lastChecked:Date.now()}})
    try{await payments(store,o.owner,channel).inspect(o.id)}
    catch(e){console.error('Reconcile pending',o.id)}
  }
}
// 任务配图同理：数据库只存云文件编号，下发前换成临时链接，接单人也能看到发布者传的图。
// 只处理本系统上传目录（jhTask/<上传者>/xxx.jpg）下的文件，避免变成任意文件读取通道。
const TASK_IMAGE = /^cloud:\/\/[^/]+\/jhTask\/[A-Za-z0-9_-]+\/[A-Za-z0-9]+\.jpg$/
const TASK_VIDEO = /^cloud:\/\/[^/]+\/jhVideo\/[A-Za-z0-9_-]+\/[A-Za-z0-9]+\.(mp4|mov)$/
const TASK_DOC = /^cloud:\/\/[^/]+\/jhDoc\/[A-Za-z0-9_-]+\/[A-Za-z0-9]+\.(pdf|doc|docx|ppt|pptx|xls|xlsx|zip|rar|7z)$/
// 云文件编号换临时链接，统一 50 个一批
async function tempUrls(files) {
  const urls = new Map()
  try {
    for (let start = 0; start < files.length; start += 50) {
      const { fileList } = await cloud.getTempFileURL({ fileList: files.slice(start, start + 50) })
      for (const file of fileList) if (file.tempFileURL) urls.set(file.fileID, file.tempFileURL)
    }
  } catch (e) { console.warn('临时链接暂不可用') }
  return urls
}
async function attachTaskImageUrls(tasks) {
  if (!Array.isArray(tasks) || !tasks.length) return
  const ids = new Set()
  const pairs = []
  const docs = []
  for (const task of tasks) {
    for (const key of ['taskImages', 'addrImages']) {
      const list = task && task[key]
      if (!Array.isArray(list) || !list.length) continue
      for (const file of list) {
        if (typeof file === 'string' && TASK_IMAGE.test(file)) ids.add(file)
      }
      pairs.push([task, key])
    }
    // 视频：字符串数组，直接换链接
    const videos = task && task.taskVideos
    if (Array.isArray(videos) && videos.length) {
      for (const file of videos) if (typeof file === 'string' && TASK_VIDEO.test(file)) ids.add(file)
      pairs.push([task, 'taskVideos'])
    }
    // 文档：{ id, name, size }，换链接时把地址写到 link，文件名保留
    if (Array.isArray(task && task.taskDocs)) {
      for (const doc of task.taskDocs) {
        if (doc && typeof doc.id === 'string' && TASK_DOC.test(doc.id)) { ids.add(doc.id); docs.push(doc) }
      }
    }
  }
  if (!ids.size) return
  const urls = await tempUrls(Array.from(ids))
  for (const [task, key] of pairs) {
    task[key] = task[key].map(id => urls.get(id) || id)
  }
  for (const doc of docs) doc.link = urls.get(doc.id) || ''
}

// 云文件可能只允许上传者读取。只对发布者自己待验收的任务签发临时预览链接。
// 数据库存原始文件编号，刷新时再取链接。不会开放任意文件编号的查询接口。
async function attachPreviews(tasks) {
  const proofs = []
  const ids = new Set()
  const docs = []
  for (const task of tasks) {
    if (!task.mine) continue
    for (const member of (task.members || [])) {
      const proof = member.proof
      if (!proof) continue
      proofs.push(proof)
      for (const file of (proof.images || [])) {
        if (store.allowImage(file, member.uid)) ids.add(file)
      }
      // 凭证也支持视频和文档，同样只放行本人在自己目录下传的文件
      for (const file of (proof.videos || [])) {
        if (store.allowVideo && store.allowVideo(file, member.uid)) ids.add(file)
      }
      for (const doc of (proof.docs || [])) {
        if (doc && store.allowDoc && store.allowDoc(doc.id, member.uid)) { ids.add(doc.id); docs.push(doc) }
      }
    }
  }
  if (!ids.size) return
  const urls = await tempUrls(Array.from(ids))
  for (const proof of proofs) {
    if (Array.isArray(proof.images)) proof.images = proof.images.map(id => urls.get(id) || id)
    if (Array.isArray(proof.videos)) proof.videos = proof.videos.map(id => urls.get(id) || id)
  }
  for (const doc of docs) doc.link = urls.get(doc.id) || ''
}

// 我的任务列表：给接单人和发布者补上公开信誉信息，便于双方互相判断。
async function attachPeerTrust(tasks) {
  if (!store.usersInfo || !Array.isArray(tasks)) return
  const ids = new Set()
  for (const t of tasks) {
    if (t.mine) (t.members || []).forEach(m => ids.add(m.uid))
    else if (t.owner) ids.add(t.owner)
    ;(t.bargains || []).forEach(b => ids.add(b.uid))
  }
  if (!ids.size) return
  const users = await store.usersInfo(Array.from(ids))
  const trust = uid => {
    const u = users[uid] || {}
    // 微信不给真实昵称，没填过资料的一律是「微信用户」。这里换成固定可读的「侠客·末4位」
    const raw = String(u.name || '').trim()
    const name = raw && raw !== '微信用户' ? raw : '侠客·' + String(uid || '').slice(-4)
    return { peerTrust: Number.isFinite(u.trustScore) ? u.trustScore : null,
      peerCount: Number(u.trustCount) || 0,
      peerVerified: verified(u.verifyStatus), peerName: name }
  }
  for (const t of tasks) {
    if (t.mine) (t.members || []).forEach(m => Object.assign(m, trust(m.uid)))
    else if (t.owner) Object.assign(t, trust(t.owner))
    ;(t.bargains || []).forEach(b => Object.assign(b, trust(b.uid)))
  }
}

// 管理后台专用入口：用固定管理口令鉴权，复用同一套资金事务，不新写结算逻辑。
async function adminAction(op, p = {}) {
  const id = validId(p.id)
  const r = await db.collection(TASK).doc(id).get()
  const t = r.data
  check(t, '任务不存在')
  const uid = t.owner
  const params = Object.assign({}, p, { id, version: t.version })
  const walletEngine = engineFor(uid)
  let result
  if (op === 'accept') {
    const member = String(p.member || '')
    const m = (t.members || []).find(x => x.uid === member)
    check(m && m.proof && !m.settled, '该侠客暂无待验收凭证')
    params.count = t.members.length
    params.fen = t.fen
    params.unitFen = t.unitFen
    result = await walletEngine.act('settleOne', params)
    await writeNotice(member, { type: 'admin_settled', title: '平台人工验收通过',
      desc: '平台已核验凭证并通过验收，报酬 ' + ((m.unitFen || t.unitFen) / 100).toFixed(2) + ' 江湖币已发放到余额', taskId: id })
    await writeNotice(t.owner, { type: 'admin_settled', title: '平台已代验收任务',
      desc: '雇主超时未验收，平台人工客服已核验凭证并从冻结款支付报酬', taskId: id })
    await systemPush('adminSettled', id, member)
    await writeTaskCard(id, t.owner, member)
  } else if (op === 'reject') {
    const member = String(p.member || '')
    const reason = String(p.reason || '').trim().slice(0, 120)
    check(reason, '请填写退回原因')
    const m = (t.members || []).find(x => x.uid === member)
    check(m && m.proof && !m.settled, '该侠客暂无待验收凭证')
    params.reason = reason
    result = await walletEngine.act('reject', params)
    await writeNotice(member, { type: 'admin_rejected', title: '凭证被平台退回',
      desc: '原因：' + reason + '，请重新提交凭证', taskId: id })
    await writeNotice(t.owner, { type: 'admin_rejected', title: '平台已退回凭证',
      desc: '平台人工客服已退回该侠客凭证，原因：' + reason, taskId: id })
    await systemPush('rejected', id, member, { adminBypass: true })
  } else if (op === 'close') {
    const reason = String(p.reason || '平台强制关闭').trim().slice(0, 200)
    params.admin = true
    params.reason = reason
    result = await walletEngine.act('adminClose', params)
    await writeNotice(t.owner, { type: 'admin_closed', title: '任务已被平台关闭',
      desc: '原因：' + reason + '；剩余冻结款已退回你的余额', taskId: id })
    for (const m of (t.members || [])) {
      if (m.settled) continue
      await writeNotice(m.uid, { type: 'admin_closed', title: '任务已被平台关闭',
        desc: '原因：' + reason, taskId: id })
    }
  } else check(false, '不支持的管理操作')
  await writeLog('task_' + op, { taskId: id, member: p.member || '', reason: p.reason || '', adminToken: '***' })
  return result
}
function engineFor(uid) { return engine(store, uid, orderKey) }

// 模拟支付也使用微信登录身份和云数据库。只处理本人在模拟账本创建的订单。
async function mockPayment(wallet, op, params) {
  if (op === 'recharge' || op === 'withdraw') {
    return summary((await wallet.begin(op, params)).order)
  }
  if (op === 'query') return summary(await wallet.myOrder(params.id))
  check(op === 'simulate' && typeof params.success === 'boolean', '模拟支付参数错误')
  return wallet.finish(params.id, params.success ? 'SUCCESS' : 'FAILED', 'mock')
}

exports.main = async (event = {}) => {
  const { OPENID: uid, APPID: app } = cloud.getWXContext()
  if (event.headers && event.body) {
    return mode === 'live' ? callback(event) : { statusCode: 403, body: '' }
  }
  if (!uid && event.Type === 'Timer' && event.TriggerName === 'jhReconcile') {
    return reconcile()
  }
  // 管理后台云函数间调用：固定口令鉴权，不走小程序登录态
  if (event.op === 'adminTask') {
    if (event.adminToken !== ADMIN_TOKEN) {
      return { success: false, message: '管理口令不一致，请同步 jhAdmin 与 jhWallet 的 JH_ADMIN_TOKEN 后重新部署' }
    }
    try { return { success: true, data: await adminAction(String(event.action || ''), event.params || {}) } }
    catch (e) {
      if (!e.business) console.error('[jhWallet] adminTask error', e)
      return { success: false, message: e.message || '操作失败，请稍后重试' }
    }
  }
  try {
    check(mode === 'live' || mode === 'mock', '云端支付模式配置错误')
    check(uid && app && app === expectedApp, '请检查云函数 AppID 并重新登录')
    // sessionUid 仅用于检查缓存是否过期，实际操作人的身份只取微信上下文。
    check(event.sessionUid === uid, '登录账号已变化，请重新登录')
    check(event.paymentMode === mode, '小程序和云函数支付模式不一致，操作已停止')
    const { op, params = {} } = event
    const wallet = engineFor(uid)
    let data
    if (business.includes(op)) {
      data = await wallet.act(op, params)
      // 议价发起/裁决成功后，往双方会话写一张议价卡片
      if (op === 'bargain') {
        const b = (data.bargains || []).find(x => x.uid === uid && x.status === 'PENDING')
        if (b) await writeBargainCard(data, b)
      } else if (op === 'bargainDecide') {
        const b = (data.bargains || []).find(x => x.id === params.bargainId)
        if (b) await writeBargainCard(data, b)
      }
      // 验收成功后给雇主与接单人的会话写一张完成卡片
      if (op === 'settle' || op === 'settleOne') {
        let members = []
        if (op === 'settleOne') members = [String(params.member || '')]
        else {
          try {
            const rr = await db.collection(TASK).doc(params.id).get()
            members = (((rr || {}).data || {}).members || []).filter(m => m.settled).map(m => m.uid)
          } catch (e) { console.warn('[jhWallet] 结算后读取任务失败', e.message) }
        }
        for (const mUid of members) await writeTaskCard(params.id, uid, mUid)
      }
      if (op === 'list' && params.scope === 'mine' && !params.history) await attachPreviews(data)
      if (op === 'list' && (params.scope === 'mine' || params.scope === 'joined')) await attachPeerTrust(data)
      if (op === 'list' || op === 'detail' || op === 'task') await attachTaskImageUrls(Array.isArray(data) ? data : [data])
      if (op === 'myNotices') {
        const r = await db.collection(NOTICES).where({ openid: uid })
          .orderBy('now', 'desc').limit(50).get()
        data = r.data || []
      }
    } else if (op === 'linkedTasks') {
      data = await linkedTasks(db, store, params.ids)
      await attachTaskImageUrls(data)
    } else if (op === 'fundLegacy') {
      check(mode === 'mock', '旧任务目前只支持模拟补冻，请先核对真实资金来源')
      data = await fundLegacy(db, wallet, uid, params)
    } else if (mode === 'mock') {
      data = await mockPayment(wallet, op, params)
    } else {
      check(payment.includes(op), '操作不存在')
      data = await payments(store, uid, provider(credentials())).run(op, params)
    }
    return { success: true, paymentMode: mode, data }
  } catch (e) {
    if (!e.business) console.error('Wallet service error', e.channelCode || e.errCode || 'CHECK_LOGS')
    const missing = /collection.*(not exist|not found)|集合不存在|-502005/i.test(e.message || '')
    return { success: false, message: e.business ? e.message :
      missing ? '请检查云数据库集合与读写权限' : '操作结果待核实，请刷新后查看原记录' }
  }
}
