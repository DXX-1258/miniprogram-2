const cloud=require('wx-server-sdk')
cloud.init({env:cloud.DYNAMIC_CURRENT_ENV})
const {engine,ORDER,validId,check,summary}=require('./core')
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
// 小程序通过 wx.cloud.callFunction 调用 jhWallet，data.op 决定业务分支。仅允许下面列出的操作。
const business=['getProfile','saveProfile','wallet','list','orders','ledger','publish','publishWithTitle','take','proof','reject','giveUp','cancel','settle','settleOne']
const payment=['recharge','withdraw','query','resume','close']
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
// 定时检查长时间未确认的订单，优先查询最久没有检查过的订单。这里只查原单，不创建新交易。
async function reconcile(){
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
async function attachTaskImageUrls(tasks) {
  if (!Array.isArray(tasks) || !tasks.length) return
  const ids = new Set()
  const pairs = []
  for (const task of tasks) {
    for (const key of ['taskImages', 'addrImages']) {
      const list = task && task[key]
      if (!Array.isArray(list) || !list.length) continue
      for (const file of list) {
        if (typeof file === 'string' && TASK_IMAGE.test(file)) ids.add(file)
      }
      pairs.push([task, key])
    }
  }
  if (!ids.size) return
  const files = Array.from(ids)
  const urls = new Map()
  try {
    for (let start = 0; start < files.length; start += 50) {
      const { fileList } = await cloud.getTempFileURL({ fileList: files.slice(start, start + 50) })
      for (const file of fileList) {
        if (file.tempFileURL) urls.set(file.fileID, file.tempFileURL)
      }
    }
  } catch (e) {
    console.warn('任务配图链接暂不可用')
  }
  for (const [task, key] of pairs) {
    task[key] = task[key].map(id => urls.get(id) || id)
  }
}

// 云文件可能只允许上传者读取。只对发布者自己待验收的任务签发临时预览链接。
// 数据库存原始文件编号，刷新时再取链接。不会开放任意文件编号的查询接口。
async function attachPreviews(tasks) {
  const proofs = []
  const ids = new Set()
  for (const task of tasks) {
    if (!task.mine) continue
    for (const member of task.members) {
      if (!member.proof || !Array.isArray(member.proof.images)) continue
      proofs.push(member.proof)
      for (const file of member.proof.images) {
        if (store.allowImage(file, member.uid)) ids.add(file)
      }
    }
  }
  if (!ids.size) return
  const files = Array.from(ids)
  const urls = new Map()
  try {
    for (let start = 0; start < files.length; start += 50) {
      const { fileList } = await cloud.getTempFileURL({ fileList: files.slice(start, start + 50) })
      for (const file of fileList) {
        if (file.tempFileURL) urls.set(file.fileID, file.tempFileURL)
      }
    }
  } catch (e) {
    // 获取临时链接失败时仍保留凭证中的原始云文件编号和文字。
    console.warn('凭证预览链接暂不可用')
  }
  for (const proof of proofs) proof.images = proof.images.map(id => urls.get(id) || id)
}

// 我的任务列表：给接单人和发布者补上公开信誉信息，便于双方互相判断。
async function attachPeerTrust(tasks) {
  if (!store.usersInfo || !Array.isArray(tasks)) return
  const ids = new Set()
  for (const t of tasks) {
    if (t.mine) (t.members || []).forEach(m => ids.add(m.uid))
    else if (t.owner) ids.add(t.owner)
  }
  if (!ids.size) return
  const users = await store.usersInfo(Array.from(ids))
  const trust = uid => {
    const u = users[uid] || {}
    return { peerTrust: Number.isFinite(u.trustScore) ? u.trustScore : null,
      peerVerified: verified(u.verifyStatus), peerName: u.name || '微信用户' }
  }
  for (const t of tasks) {
    if (t.mine) (t.members || []).forEach(m => Object.assign(m, trust(m.uid)))
    else if (t.owner) Object.assign(t, trust(t.owner))
  }
}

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
    if (mode === 'live') return reconcile()
    return
  }
  try {
    check(mode === 'live' || mode === 'mock', '云端支付模式配置错误')
    check(uid && app && app === expectedApp, '请检查云函数 AppID 并重新登录')
    // sessionUid 仅用于检查缓存是否过期，实际操作人的身份只取微信上下文。
    check(event.sessionUid === uid, '登录账号已变化，请重新登录')
    check(event.paymentMode === mode, '小程序和云函数支付模式不一致，操作已停止')
    const { op, params = {} } = event
    const wallet = engine(store, uid, orderKey)
    let data
    if (business.includes(op)) {
      data = await wallet.act(op, params)
      if (op === 'list' && params.scope === 'mine' && !params.history) await attachPreviews(data)
      if (op === 'list' && (params.scope === 'mine' || params.scope === 'joined')) await attachPeerTrust(data)
      if (op === 'list' || op === 'detail' || op === 'task') await attachTaskImageUrls(Array.isArray(data) ? data : [data])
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
