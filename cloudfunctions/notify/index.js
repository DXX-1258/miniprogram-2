/**
 * notify —— 订阅消息云函数
 *
 * action:
 *   templates  取已配置的模板 ID（前端缓存，用来发起订阅弹窗）
 *   record     记录用户「允许」换来的通知额度
 *   push       按业务节点下发通知，参数 { event, taskId, member }
 *
 * 安全：push 不信任前端，一律回读任务文档，核对事件真的发生、调用者真有资格才发；
 * 只扣对方本人的额度，所以前端无法伪造通知，也无法给别人刷消息。
 */
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command
const { EVENTS, MINIPROGRAM_STATE } = require('./config')

// 与 jhWallet 保持一致：模拟环境下任务在 jh_mock_tasks
const MODE = process.env.JH_PAYMENT_MODE || 'mock'
const TASK = MODE === 'mock' ? 'jh_mock_tasks' : 'jh_tasks'
const TICKET = 'subscribe_ticket'
const MAX_REMAIN = 9

// 模板 ID 是 30 多位字母数字，占位文字一律当作"未配置"，不拿假 ID 去调微信接口
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{20,}$/.test(id)

const BY_ID = {}
Object.keys(EVENTS).forEach(key => {
  const conf = EVENTS[key]
  if (conf && validId(conf.tmplId)) BY_ID[conf.tmplId] = key
})
const IDS = {}
Object.keys(BY_ID).forEach(id => { IDS[BY_ID[id]] = id })

function fail(message) {
  const e = new Error(message)
  e.business = true
  return e
}

function yuan(fen) {
  return ((Number(fen) || 0) / 100).toFixed(2) + '元'
}

// 模板关键词的类型由前缀决定，长度/格式不符合微信要求整条都发不出去
function formatValue(key, raw) {
  const type = String(key).replace(/\d+$/, '')
  if (type === 'amount' || type === 'price') return yuan(raw)
  if (type === 'phrase' || type === 'word') return String(raw || '进行中').slice(0, 5)
  if (type === 'thing' || type === 'name' || type === 'character_string') return String(raw || '江湖令任务').slice(0, 20)
  if (type === 'time' || type === 'date') return String(raw || '—').slice(0, 32)
  return String(raw === undefined || raw === null || raw === '' ? '—' : raw).slice(0, 32)
}

function buildData(conf, values) {
  const data = {}
  Object.keys(conf.fields || {}).forEach(key => {
    data[key] = { value: formatValue(key, values[conf.fields[key]]) }
  })
  return data
}

async function readTask(taskId) {
  const id = String(taskId || '')
  if (!id) return null
  try {
    const res = await db.collection(TASK).doc(id).get()
    return res.data || null
  } catch (e) {
    return null
  }
}

// 核对事件真实性：领取人只能触发 taken/proof，发布者只能触发 settled/rejected
function verify(event, task, uid, memberUid) {
  const members = task.members || []
  const me = members.find(m => m.uid === uid)

  if (event === 'taken') {
    if (!me) throw fail('只有领取人可以触发这条通知')
    return { to: task.owner, member: me }
  }
  if (event === 'proof') {
    if (!me || !me.proof) throw fail('还没有提交凭证')
    return { to: task.owner, member: me }
  }
  if (event === 'settled' || event === 'rejected') {
    if (task.owner !== uid) throw fail('只有发布者可以触发这条通知')
    const target = members.find(m => m.uid === memberUid)
    if (!target) throw fail('找不到该接单人')
    if (event === 'settled' && !target.settled) throw fail('该接单人还没有结算')
    if (event === 'rejected' && (target.proof || !target.reason)) throw fail('该凭证不在退回状态')
    return { to: target.uid, member: target }
  }
  throw fail('未知的通知类型')
}

function valuesOf(event, task, member) {
  const when = [task.date, task.time].filter(Boolean).join(' ')
  const title = task.desc || task.title || '江湖令任务'
  if (event === 'taken') return { title, status: '有人领取', time: when, amount: task.unitFen, remark: '去我的任务查看接单人' }
  if (event === 'proof') return { title, status: '待验收', time: when, amount: task.unitFen, remark: '已提交凭证，请及时验收' }
  if (event === 'settled') return { title, status: '已到账', time: when, amount: task.unitFen, remark: '报酬已发放到我的余额' }
  return { title, status: '凭证退回', time: when, amount: task.unitFen, remark: (member && member.reason) || '请重新提交凭证' }
}

// 原子扣减对方额度；没额度就静默跳过（对方没订阅，不能打扰也不能报错）
async function consume(openid, event) {
  const id = openid + '_' + event
  try {
    const res = await db.collection(TICKET)
      .where({ _id: id, remain: _.gt(0) })
      .update({ data: { remain: _.inc(-1), updateTime: Date.now() } })
    return !!(res && res.stats && res.stats.updated)
  } catch (e) {
    return false
  }
}

// 发送失败把额度退回，避免用户白订阅一次
async function refund(openid, event) {
  const id = openid + '_' + event
  try {
    await db.collection(TICKET)
      .where({ _id: id, remain: _.lt(MAX_REMAIN) })
      .update({ data: { remain: _.inc(1), updateTime: Date.now() } })
  } catch (e) {}
}

async function record(uid, tmplIds) {
  const list = (Array.isArray(tmplIds) ? tmplIds : []).filter(id => BY_ID[id])
  let saved = 0
  for (const tmplId of list) {
    const event = BY_ID[tmplId]
    const id = uid + '_' + event
    const bumped = await db.collection(TICKET)
      .where({ _id: id, remain: _.lt(MAX_REMAIN) })
      .update({ data: { remain: _.inc(1), updateTime: Date.now() } })
      .catch(() => null)
    if (bumped && bumped.stats && bumped.stats.updated) { saved++; continue }
    const exists = await db.collection(TICKET).doc(id).get().then(r => !!r.data).catch(() => false)
    if (exists) continue
    const added = await db.collection(TICKET).add({
      data: { _id: id, openid: uid, event, remain: 1, updateTime: Date.now() }
    }).then(() => true).catch(() => false)
    if (added) saved++
  }
  return { saved }
}

async function push(uid, p) {
  const event = String(p.event || '')
  const conf = EVENTS[event]
  if (!conf) throw fail('未知的通知类型')
  if (!validId(conf.tmplId)) throw fail('模板未配置：' + event + '（在 notify/config.js 里填真实模板ID）')

  const task = await readTask(p.taskId)
  if (!task) throw fail('任务不存在或已删除')

  const target = verify(event, task, uid, String(p.member || ''))
  if (target.to === uid) return { sent: false, reason: 'SELF' }

  const values = valuesOf(event, task, target.member)
  if (!await consume(target.to, event)) return { sent: false, reason: 'NO_TICKET' }

  try {
    await cloud.openapi.subscribeMessage.send({
      touser: target.to,
      templateId: conf.tmplId,
      page: conf.page || 'pages/ongoing/ongoing',
      miniprogramState: MINIPROGRAM_STATE,
      lang: 'zh_CN',
      data: buildData(conf, values)
    })
    return { sent: true }
  } catch (e) {
    await refund(target.to, event)
    return { sent: false, reason: 'SEND_FAIL', message: (e && (e.errMsg || e.message)) || '发送失败' }
  }
}

exports.main = async (event = {}) => {
  const action = event.action
  try {
    if (action === 'templates') return { success: true, data: IDS }

    const { OPENID } = cloud.getWXContext()
    if (!OPENID) throw fail('请重新登录后再试')

    if (action === 'record') return { success: true, data: await record(OPENID, event.tmplIds) }
    if (action === 'push') return { success: true, data: await push(OPENID, event) }
    throw fail('不支持的操作')
  } catch (e) {
    return { success: false, message: e.business ? e.message : '通知服务异常', error: e.message }
  }
}
