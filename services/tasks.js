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

// 接口返回金额和每人的凭证。转换成原任务页使用的字段，原来的模板和按钮可继续使用。
function display(task) {
  const { me, boys, girls, unitFen, capacity, count, settled, viewerGender } = task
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
    taskTime: task.date + ' ' + task.time, takeTime: me ? api.date(me.joinedAt) : '',
    taskBoyNum: boys, taskGirlNum: girls, taskMoney: api.money(unitFen),
    // 单人任务：不限性别在云端存成「男1女1」，这里还原成一句人话给页面展示
    single: !!task.single,
    genderLimitText: task.single ? (boys > 0 && girls > 0 ? '性别不限' : boys > 0 ? '只限男生' : '只限女生') : '',
    myProofInfo: me && me.proof ? { ...me.proof, isConfirm: !!me.settled } : null,
    needsGender, action, amount: api.money(task.fen),
    ownerTrustText: task.ownerTrust === null || task.ownerTrust === undefined
      ? '暂无评价' : task.ownerTrust + ' 分',
    ownerVerified: !!task.ownerVerified,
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

// 验收时带上发布者看见的版本、人数和金额。发生变更时由账本拒绝过期操作。
async function submit(op, task, extra = {}) {
  if (task && task.legacy) throw new Error('旧任务没有冻结报酬，无法从江湖币账本结算')
  if (!task) throw new Error('请刷新任务列表后重试')

  // 领取任务、提交凭证时顺手订阅「验收到账」「凭证退回」两条通知
  if (op === 'take' || op === 'proof') await askSubscribe(['settled', 'rejected'])

  const data = await api.call(op, {
    id: task.id, version: task.version, count: task.count,
    fen: task.fen, unitFen: task.unitFen, ...extra
  })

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

module.exports = { list, submit, combine, card, display, denied, openDetail, detail }
