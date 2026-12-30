const api = require('./api')

// 订阅消息属于增强功能：万一模块没被编译进来，也不能影响任务主流程
let subscribe = null
try { subscribe = require('./subscribe') } catch (e) { console.warn('订阅消息模块未加载，通知功能关闭', e) }

function askSubscribe(keys) {
  if (!subscribe || !subscribe.ask) return Promise.resolve(null)
  try { return subscribe.ask(keys).catch(() => null) } catch (e) { return Promise.resolve(null) }
}
function pushNotice(event, taskId, member) {
  if (!subscribe || !subscribe.push) return
  try { subscribe.push(event, taskId, member) } catch (e) {}
}

// 物品规格展示文案：按件数拼出来，老任务只有一档就退回单档文案
const PACK_TEXT = {
  small: '小件 · 2元起',
  mid: '中件 · 3元起',
  large: '大件 · 5元起'
}
const PACK_ORDER = ['small', 'mid', 'large']
const PACK_NAME = { small: '小件', mid: '中件', large: '大件' }
function packText(task) {
  const q = task.packQty && typeof task.packQty === 'object' ? task.packQty : null
  if (!q) return PACK_TEXT[task.packSize] || ''
  const parts = PACK_ORDER.filter(k => Number(q[k]) > 0).map(k => PACK_NAME[k] + ' ' + Number(q[k]) + ' 件')
  return parts.join(' · ')
}

// 接口返回金额和每人的凭证。转换成原任务页使用的字段，原来的模板和按钮可继续使用。
function display(task) {
  const { me, boys, girls, unitFen, capacity, count, settled, viewerGender } = task
  const timeText = [task.date, task.time].filter(Boolean).join(' ')
  // 截止时间按北京时间解析，和云端 at 的算法保持一致
  const deadlineTs = task.date && task.time ? Date.parse(task.date + 'T' + task.time + ':00+08:00') : NaN
  // 发布时间：新版任务都由云端写 now；老记录退回数据库里的创建时间字段
  const publishTs = Number(task.now) || Number(task.createdAt) || Number(task.createdTime) ||
    Number(task._createTime) || 0
  const needsGender = !task.joined && !task.mine && !viewerGender
  let action = '领取任务'
  if (task.mine) action = '本人发布'
  else if (task.joined) action = '已领取'
  else if (needsGender) action = '先完善性别'
  else if (!task.canTake) {
    action = (viewerGender === '男' ? boys : girls)
      ? viewerGender + '生名额已满' : '本任务未招募' + viewerGender + '生'
  }
  return {
    ...task, mock: api.mock, _id: task.id, _openid: task.owner, taskClass: task.category,
    taskTitle: task.title, taskDesc: task.desc, taskAddr: task.addr, taskRemark: task.remark,
    // 城市 + 学校两个定位维度拼一行展示，都没填就显示「同城」
    city: task.city || '',
    school: task.school || '',
    placeText: [task.city, task.school].filter(Boolean).join(' · ') || '同城',
    taskTime: timeText, takeTime: me ? api.date(me.joinedAt) : '',
    // 发布时云端自动记下当前时间，页面同时展示「发布」和「截止」两个时间
    publishText: publishTs ? api.date(publishTs) : '',
    // 已截止只针对还在招募中的任务；已完成/已取消的走各自的状态文案
    expired: task.state === 'ACTIVE' && Number.isFinite(deadlineTs) ? deadlineTs < Date.now() : false,
    taskBoyNum: boys, taskGirlNum: girls, taskMoney: api.money(unitFen),
    // 单人任务：不限性别在云端存成「男1女1」，这里还原成一句人话给页面展示
    single: !!task.single,
    genderLimitText: task.single ? (boys > 0 && girls > 0 ? '性别不限' : boys > 0 ? '只限男生' : '只限女生') : '',
    myProofInfo: me && me.proof ? {
      ...me.proof,
      videos: Array.isArray(me.proof.videos) ? me.proof.videos : [],
      docs: Array.isArray(me.proof.docs) ? me.proof.docs : [],
      isConfirm: !!me.settled
    } : null,
    needsGender, action, amount: api.money(task.fen),
    // 加急：大厅里标「急」，详情页显示加急费
    taskUrgent: !!task.taskUrgent,
    urgentFenText: api.money(task.urgentFen || 0),
    // 物品规格：大厅卡片和详情页都标出来，接单前就知道是不是大件
    packSize: task.packSize || '',
    packSizeText: packText(task),
    // 任务配图，老任务没有这两个字段时统一补成空数组，页面可以直接取 .length
    taskImages: Array.isArray(task.taskImages) ? task.taskImages : [],
    addrImages: Array.isArray(task.addrImages) ? task.addrImages : [],
    // 附件：视频 1 个、文档 2 个，老任务补空数组
    taskVideos: Array.isArray(task.taskVideos) ? task.taskVideos : [],
    taskDocs: Array.isArray(task.taskDocs) ? task.taskDocs : [],
    ownerTrustText: task.ownerTrust === null || task.ownerTrust === undefined
      ? '暂无评价' : task.ownerTrust + ' 分',
    ownerVerified: !!task.ownerVerified,
    // 议价记录：雇主看全部，侠客仅看自己那条；金额统一转成江湖币文案
    bargains: (task.bargains || []).map(b => ({
      ...b,
      fromText: api.money(b.fromFen),
      toText: api.money(b.toFen),
      diffText: api.money((Number(b.toFen) || 0) - (Number(b.fromFen) || 0)),
      atText: b.at ? api.date(b.at) : '',
      handledText: b.handledAt ? api.date(b.handledAt) : ''
    })),
    toPay: api.money((count - settled) * unitFen),
    release: api.money((capacity - count) * unitFen)
  }
}

// 大厅只保留卡片需要的内容。未领取者不能从页面数据里取出描述或备注。
function card(task) {
  const { desc, remark, taskDesc, taskRemark, members, me, myProofInfo, ...brief } = task
  return brief
}
const denied = '任务未领取，不能查看详情'
function openDetail(task) {
  // 发布者从大厅进入自己的管理详情，详情页会按当前账号再次核对归属。
  // 旧任务没有 mine 标记，使用原记录的创建者判断。
  const uid = getApp().globalData.openid
  const owner = task && uid && (task.legacy ? task._openid === uid : task.mine)
  if (!owner && (!task || !task.joined)) {
    return wx.showModal({ title:'操作提示', content:denied, showCancel:false })
  }
  const page = owner ? '/pages/taskPublishedList/taskPublishedList' : '/pages/taskDetail/taskDetail'
  wx.navigateTo({ url: page + '?taskId=' + encodeURIComponent(task._id) + (task.legacy ? '&legacy=1' : '') })
}
// 详情页只接收编号，重新查当前账号的领取记录。直接打开路径或放弃后返回也要复核。
async function detail(id, legacy) {
  if (!id || !getApp().globalData.openid) return null
  if (legacy) {
    const db = wx.cloud.database()
    const receiveOpenid = getApp().globalData.openid
    const receipt = await db.collection('receive_record').where({ taskId:id, receiveOpenid }).get()
    if (!receipt.data.length) return null
    const result = await db.collection('tasks').where({ _id:id }).get()
    const row = result.data[0]
    if (!row || receiveOpenid !== getApp().globalData.openid || (await api.call('linkedTasks', {ids:[id]})).length) return null
    return { ...row, legacy:true, count:1, capacity:Number(row.taskBoyNum || 0) + Number(row.taskGirlNum || 0),
      taskTime:[row.taskDate,row.taskTime].filter(Boolean).join(' ') }
  }
  // 使用现有按本人查询的接口，不依赖新云函数。满员的任务也在已领取列表里。
  for (let skip = 0; ; skip += 20) {
    const rows = await api.call('list', { scope:'joined', skip })
    const mine = rows.find(t => t.id === id && t.joined && t.me)
    if (mine) return display(mine)
    if (rows.length < 20) return null
  }
}

// 大厅的一条任务即使男生已满，只要还缺女生，也应当保留在列表中，反之亦然。
async function list(scope, options = {}, previous = []) {
  const last = previous[previous.length - 1]
  const skip = last && last.nextOffset || previous.length
  const data = await api.call('list', { scope, ...options, skip })
  return { items: previous.concat(data.map(t => scope === 'market' ? card(display(t)) : display(t))), more: data.length === 20 }
}

// 新详情和旧列表共用上传流程。只把云文件编号写入当前接单人的凭证。
// extra: { videos: [fileID], docs: [{ id, name, size }] }，都已由页面上的 attach-picker 上传好
async function submitProof(task, paths, note, extra = {}) {
  const uid = getApp().globalData.openid
  if (!uid || !task || task.legacy || !task.me || task.me.uid !== uid) throw new Error('请重新进入已领取的任务')
  if (task.me.proof || task.me.settled) throw new Error('该任务已提交凭证')
  note = (note || '').trim()
  const videos = (Array.isArray(extra.videos) ? extra.videos : []).slice(0, 1)
  const docs = (Array.isArray(extra.docs) ? extra.docs : []).slice(0, 2)
  if (!note && !paths.length && !videos.length && !docs.length) {
    throw new Error('请上传附件或填写说明')
  }
  if (note.length > 300 || paths.length > 3) throw new Error('说明最多 300 字，图片最多 3 张')
  const images = []
  for (const filePath of paths) {
    const res = await wx.cloud.uploadFile({
      cloudPath: 'jhProof/' + uid + '/' + api.nonce() + '.jpg',
      filePath
    })
    if (!res.fileID) throw new Error('图片上传失败，请重试')
    images.push(res.fileID)
  }
  if (uid !== getApp().globalData.openid) throw new Error('登录账号已变化，请刷新')
  return submit('proof', task, { images, videos, docs, note })
}

// 验收时带上发布者看见的版本、人数和金额。发生变更时由账本拒绝过期操作。
async function submit(op, task, extra = {}) {
  if (task && task.legacy) throw new Error('旧任务没有冻结报酬，无法从江湖币账本结算')
  if (!task) throw new Error('请刷新任务列表后重试')

  // 领取任务、提交凭证时顺手订阅「验收到账」「凭证退回」两条通知
  if (op === 'take' || op === 'proof') await askSubscribe(['settled', 'rejected', 'escalated', 'adminSettled'])
  if (op === 'proof' && (!task.me || task.me.uid !== getApp().globalData.openid)) {
    throw new Error('登录账号已变化，请刷新')
  }

  const params = {
    id: task.id, version: task.version, count: task.count,
    fen: task.fen, unitFen: task.unitFen, ...extra
  }
  let data
  try {
    data = await api.call(op, params)
  } catch (err) {
    // 多人同时交凭证时，前一个人提交会使版本变化。仅自己的同一次接单仍待提交时，
    // 复用已经上传的文件重试一次；验收、付款等操作绝不自动重试。
    if (op !== 'proof' || err.message !== '任务已更新，请刷新后确认') throw err
    const fresh = await detail(task.id, false)
    if (!fresh || fresh.me.uid !== task.me.uid || fresh.me.joinedAt !== task.me.joinedAt ||
      fresh.me.proof || fresh.me.settled || fresh.me.reason !== task.me.reason) throw err
    data = await api.call('proof', { ...params, version: fresh.version, count: fresh.count })
  }

  // 成功后通知对方，不阻塞、不影响任务状态
  if (op === 'take') pushNotice('taken', task.id)
  else if (op === 'proof') pushNotice('proof', task.id)
  else if (op === 'settleOne') pushNotice('settled', task.id, extra.member)
  else if (op === 'settle') {
    (task.members || []).filter(m => !m.settled).forEach(m => pushNotice('settled', task.id, m.uid))
  } else if (op === 'reject') pushNotice('rejected', task.id, extra.member)

  return data
}

// 已补冻的旧任务由新账本展示，完成或取消也不会再回到旧列表。
// 旧集合和新集合相互独立，任一边暂时不可用时保留另一边的记录。
async function combine(paid, original, fallback) {
  const [result, rows] = await Promise.all([
    paid.catch(e => { api.error(e); return fallback }),
    Promise.resolve(original).catch(() => { api.toast('原任务加载失败，请刷新'); return [] })
  ])
  if (!rows.length) return [result, rows]
  if (result === fallback) return [result, rows.map(row => ({ ...row, linkUnknown: true }))]
  try {
    const ids = Array.from(new Set(rows.map(row => row._id)))
    const linked = await api.call('linkedTasks', { ids })
    return [result, rows.filter(row => !linked.includes(row._id))]
  } catch (err) {
    api.error(err)
    // 未能确认关联关系时避免重复操作原任务。
    return [result, rows.map(row => ({ ...row, linkUnknown: true }))]
  }
}

module.exports = { list, submit, submitProof, combine, card, display, denied, openDetail, detail }
