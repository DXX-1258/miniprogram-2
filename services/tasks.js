const api = require('./api')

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
    taskDesc: task.desc, taskAddr: task.addr, taskRemark: task.remark,
    taskTime: task.date + ' ' + task.time, takeTime: me ? api.date(me.joinedAt) : '',
    taskBoyNum: boys, taskGirlNum: girls, taskMoney: api.money(unitFen),
    myProofInfo: me && me.proof ? { ...me.proof, isConfirm: !!me.settled } : null,
    needsGender, action, amount: api.money(task.fen),
    toPay: api.money((count - settled) * unitFen),
    release: api.money((capacity - count) * unitFen)
  }
}

// 大厅的一条任务即使男生已满，只要还缺女生，也应当保留在列表中，反之亦然。
async function list(scope, options = {}, previous = []) {
  const last = previous[previous.length - 1]
  const skip = last && last.nextOffset || previous.length
  const data = await api.call('list', { scope, ...options, skip })
  return { items: previous.concat(data.map(display)), more: data.length === 20 }
}

// 验收时带上发布者看见的版本、人数和金额。发生变更时由账本拒绝过期操作。
function submit(op, task, extra = {}) {
  if (task && task.legacy) throw new Error('旧任务没有冻结报酬，无法从江湖币账本结算')
  if (!task) throw new Error('请刷新任务列表后重试')
  return api.call(op, {
    id: task.id, version: task.version, count: task.count,
    fen: task.fen, unitFen: task.unitFen, ...extra
  })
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

module.exports = { list, submit, combine }
