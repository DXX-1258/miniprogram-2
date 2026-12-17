// 旧任务补冻。原任务、原领取记录和原凭证均只读，不能把旧余额直接记入钱包。
const { check, validId, parse, TASK } = require('./core')
const { orderKey } = require('./store')

// 每个旧任务只有一个对应编号。重试同一操作、任务结清或取消后，都不会再次冻结。
const linkedId = id => orderKey('L', 'tasks', validId(id))

async function linkedTasks(db, store, ids) {
  check(Array.isArray(ids) && ids.length <= 100, '旧任务列表参数错误')
  if (!ids.length) return []
  const { data } = await db.collection(store.tableName(TASK))
    .where({ _id: db.command.in(ids.map(linkedId)) })
    .field({ legacyId: true }).limit(100).get()
  return data.map(t => t.legacyId)
}

function fields(task) {
  return {
    category: task.taskClass, title: task.taskTitle || '', desc: task.taskDesc, addr: task.taskAddr,
    remark: task.taskRemark || '', date: task.taskDate || task.date, time: task.taskTime || task.time,
    boys: Number(task.taskBoyNum || 0), girls: Number(task.taskGirlNum || 0),
    unitFen: parse(task.taskMoney)
  }
}

function timeOf(value) {
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? ms : Date.now()
}

async function fundLegacy(db, wallet, uid, params) {
  const id = validId(params.id)
  const { data: original } = await db.collection('tasks').doc(id).get()
  check(original && original._openid === uid, '只有原发布者可以补冻')
  const draft = fields(original)
  // 按云端的原始人数和报酬重新算，不接受前端指定收款人、单价或总额。
  check(draft.unitFen > 0 && draft.unitFen === params.unitFen &&
    draft.boys === params.boys && draft.girls === params.girls &&
    draft.desc === params.desc, '旧任务信息已变化，请重新确认人数和金额')
  const [receipts, proofs] = await Promise.all(['receive_record', 'taskProof'].map(name =>
    db.collection(name).where({ taskId: id }).limit(21).get()
  ))
  check(receipts.data.length <= draft.boys + draft.girls && receipts.data.length <= 20 &&
    proofs.data.length <= receipts.data.length, '旧任务记录异常，请先核对')
  check(!original.isTaken || receipts.data.length > 0, '旧任务缺少领取记录，请先核对')
  check(!proofs.data.some(p => p.isConfirm), '此旧任务已结算，不可重复补冻')
  // 很早的领取记录没有保存性别。如本人已在云端填写，补冻时记录该值。
  // 后续编辑资料不会更改已占名额。未填写或资料有冲突时保留未知，不推测。
  const missing = receipts.data.filter(r => !['男', '女'].includes(r.gender))
    .map(r => validId(r.receiveOpenid))
  const known = new Map()
  if (missing.length) {
    const { data } = await db.collection('users').where({ _openid: db.command.in(missing) })
      .field({ _openid: true, gender: true }).limit(100).get()
    for (const profile of data) {
      const value = ['男', '女'].includes(profile.gender) ? profile.gender : ''
      const id = profile._openid
      known.set(id, known.has(id) && known.get(id) !== value ? '' : value)
    }
  }
  const changed = '旧任务记录已变化，请刷新后重新确认'
  return wallet.fundLegacy(draft, {
    id: linkedId(id), originalId: id,
    async readMembers(tx) {
      // 冻结前在同一事务中复核原任务和凭证，任何一项异常都不扣款。
      const row = await tx.get('tasks', id)
      check(row && row._openid === uid && row.isTaken === original.isTaken &&
        JSON.stringify(fields(row)) === JSON.stringify(draft), changed)
      const people = new Map()
      for (const r of receipts.data) {
        const record = await tx.get('receive_record', r._id)
        check(record && record.taskId === id && record.receiveOpenid === r.receiveOpenid, changed)
        const person = validId(record.receiveOpenid)
        check(person !== uid && !people.has(person), '旧任务领取人重复或身份异常')
        const gender = ['男', '女'].includes(record.gender) ? record.gender : (known.get(person) || '')
        people.set(person, {uid:person, gender, joinedAt:timeOf(record.createTime), proof:null, reason:''})
      }
      const members = Array.from(people.values())
      check(members.filter(m => m.gender === '男').length <= draft.boys &&
        members.filter(m => m.gender === '女').length <= draft.girls, '旧任务人数与名额不一致')
      for (const p of proofs.data) {
        const proof = await tx.get('taskProof', p._id)
        check(proof && proof.taskId === id && !proof.isConfirm && p.takerOpenid === proof.takerOpenid, changed)
        const m = people.get(proof.takerOpenid)
        check(m && !m.proof && (!proof._openid || proof._openid === m.uid), '旧凭证与接单人不匹配')
        const images = proof.imgList || []
        const desc = typeof proof.desc === 'string' ? proof.desc.trim() : ''
        check(Array.isArray(images) && images.length <= 3 && desc.length <= 300 &&
          images.every(src => typeof src === 'string' && src.length <= 500 && src.startsWith('cloud://')) &&
          (desc || images.length), '旧凭证内容异常，请先核对')
        m.proof = { desc, images, now: timeOf(proof.createTime) }
      }
      return members
    }
  })
}

module.exports = { fundLegacy, linkedTasks }
