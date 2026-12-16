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
    ...task, _id: task.id, _openid: task.owner, taskClass: task.category,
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

module.exports = { list, submit }
