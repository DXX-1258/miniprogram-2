// 金额一律按整数分记账。模拟和正式通道共用校验及事务规则，资金分别存放。
// ACC 保存当前账户，LOG 保存逐笔流水，TASK 保存任务，ORDER 保存充值和提现订单。
const ACC = 'jh_accounts', LOG = 'jh_ledger', TASK = 'jh_tasks', ORDER = 'jh_orders'
// 平台收入账户：服务费与加急分成记在这里，不混入用户余额统计，也不开放提现。
const PLATFORM = '__PLATFORM__'
const LIMIT = 99999999
const CATEGORY_NAME = { fast: '快令', art: '艺令', business: '商令' }
const FEE_RULE = {
  fast: '报酬 20%，封顶 10 元',
  art: '报酬 10%，封顶 20 元',
  business: '≤50 元收 3 元；50~200 元 10%；>200 元封顶 30 元'
}
// 平台服务费按整单报酬总额（不含加急费）向雇主收取，侠客端 0 抽成。单位：分。
function feeOf(category, rewardFen) {
  check(['fast','art','business'].includes(category), '任务类型不正确')
  check(Number.isSafeInteger(rewardFen) && rewardFen > 0, '报酬金额不正确')
  let fee
  if (category === 'fast') fee = Math.round(rewardFen * 0.2)
  else if (category === 'art') fee = Math.round(rewardFen * 0.1)
  else if (rewardFen <= 5000) fee = 300
  else fee = Math.round(rewardFen * 0.1)
  const cap = category === 'fast' ? 1000 : category === 'art' ? 2000 : 3000
  return Math.min(fee, cap)
}
// 业务校验失败就抛出异常，事务会放弃本次写入。页面可展示这里给出的提示。
function check(ok, message) {
  if (!ok) { const e = new Error(message); e.business = true; throw e }
}
function amount(fen) {
  check(Number.isSafeInteger(fen) && fen > 0 && fen <= LIMIT, '金额须为正数，最多两位小数，单笔上限 999999.99')
  return fen
}
function validId(id) {
  check(typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id), '编号格式不正确')
  return id
}
function verified(status) {
  return status === 'APPROVED' || status === 'PASS' || status === '已通过' || status === true
}
function text(v, max, optional = false) {
  check(typeof v === 'string' && (optional || v.trim()) && v.length <= max, '请检查必填项或文字长度')
  return v.trim()
}
// 把整数分格式化为保留两位小数的江湖币，例如 1050 显示为 10.50。
function money(n) {
  return (n < 0 ? '-' : '') + Math.floor(Math.abs(n) / 100) + '.' + ('0' + Math.abs(n) % 100).slice(-2)
}
// 将用户输入按小数点拆开后换算成分，避免直接乘 100 带来的浮点误差。无效输入返回 0。
function parse(s) {
  s = String(s).trim()
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(s)) return 0
  const [a, b = ''] = s.split('.')
  return Number(a) * 100 + Number((b + '00').slice(0, 2))
}
// paid 是尚可使用的充值款，earned 是已结算收入。已冻结的款项不参与再次消费或提现。
function available(a) { return a.paid + a.earned }
// 先用充值款，再用任务收入。记住两部分的金额，取消或失败时才能分别退回。
function portion(a, fen) {
  check(available(a) >= fen, '可用余额不足，请先充值')
  return { paid: Math.min(a.paid, fen), earned: Math.max(fen - a.paid, 0) }
}
// taskHold 是任务冻结款，outHold 是提现冻结款。seq 每记一笔流水加 1，用来检测余额变化。
// recharge 和 withdraw 存各自正在处理的订单号，空字符串表示没有待处理订单。
function account(id) {
  return { id, paid: 0, earned: 0, taskHold: 0, outHold: 0, seq: 0, recharge: '', withdraw: '' }
}
async function load(tx, id) {
  return await tx.get(ACC, id) || account(id)
}
// 在同一事务内同时更新账户和流水。change 里的正数表示增加，负数表示减少。
async function post(tx, a, change, title, ref, now) {
  const before = available(a)
  for (const key of ['paid','earned','taskHold','outHold']) {
    a[key] += change[key] || 0
    check(Number.isSafeInteger(a[key]) && a[key] >= 0, '余额校验失败，请核账')
  }
  check(Number.isSafeInteger(available(a) + a.taskHold + a.outHold), '金额超过可用范围')
  a.seq++
  // delta 只反映可用余额的变化。发布时已经扣过可用额，验收扣冻结款时 delta 可以为 0。
  const log = { id: a.id + '_' + a.seq, owner: a.id, seq: a.seq, title, ref, now,
    delta: available(a) - before, after: available(a), taskHold: a.taskHold, outHold: a.outHold,
    paidDelta: change.paid || 0, earnedDelta: change.earned || 0 }
  await tx.put(ACC, a.id, a)
  await tx.put(LOG, log.id, log)
}
// 从任务冻结款释放时，按发布时资金来源（充值款/任务收入）的比例返还，累计不超过原充值部分。
function splitRelease(t, fen) {
  const base = Number(t.fen) || fen
  const totalPaid = Number(t.source && t.source.paid) || 0
  const target = Math.round(fen * totalPaid / base)
  const paid = Math.max(0, Math.min(fen, Math.min(target, totalPaid - (Number(t.releasedPaid) || 0))))
  t.releasedPaid = (Number(t.releasedPaid) || 0) + paid
  return { paid, earned: fen - paid }
}
// 任务完成时分配加急费：50% 均分给已结算侠客，余下（含平分零头）归平台。仅执行一次。
async function distributeUrgent(tx, t, id, now, label) {
  const urgentFen = Number(t.urgentFen) || 0
  if (!urgentFen || t.urgentSettled) return
  t.urgentSettled = true
  const settled = t.members.filter(m => m.settled)
  const workerTotal = settled.length ? Math.ceil(urgentFen / 2) : 0
  const per = settled.length ? Math.floor(workerTotal / settled.length) : 0
  const workerActual = per * settled.length
  const platformPart = urgentFen - workerActual
  const publisher = await load(tx, t.owner)
  if (platformPart) {
    // 这部分冻结款直接划给平台，不返还雇主可用余额。
    await post(tx, publisher, { taskHold: -platformPart }, '加急分成划出 · ' + label, id, now)
    const pacc = await load(tx, PLATFORM)
    await post(tx, pacc, { paid: platformPart }, '加急分成 · 平台 · ' + label, id, now)
  }
  for (let i = 0; i < settled.length && per > 0; ++i) {
    const w = await load(tx, settled[i].uid)
    await post(tx, w, { earned: per }, '加急奖励 · ' + label, id, now)
    await post(tx, publisher, { taskHold: -per }, '加急奖励支出 · ' + label, id, now)
  }
}
// 无人结算而关闭任务时，把发布时收的平台服务费按原资金来源退回雇主。
async function refundFee(tx, t, id, now, label) {
  const fee = Number(t.feeFen) || 0
  if (!fee || t.feeRefunded) return
  t.feeRefunded = true
  const src = t.feeSource || { paid: fee, earned: 0 }
  const pacc = await load(tx, PLATFORM)
  await post(tx, pacc, { paid: -(Number(src.paid) || 0), earned: -(Number(src.earned) || 0) },
    '服务费退还 · ' + label, id, now)
  const a = await load(tx, t.owner)
  await post(tx, a, { paid: Number(src.paid) || 0, earned: Number(src.earned) || 0 },
    '取消退还服务费 · ' + label, id, now)
}
// 仅返回页面展示订单所需的字段，资金来源等内部数据保留在账本里。
function summary(o) {
  if (!o) return null
  const { id, kind, fen, status, now } = o
  return { id, kind, fen, status, now }
}
function normalizedGender(value) {
  return value === '男' || value === '女' ? value : ''
}
// 按接单当时的名额计数。旧版记录可能没有性别，只计入总人数，不猜测个人资料。
function seats(t) {
  let male = 0, female = 0
  for (const m of t.members) {
    if (m.gender === '男') male++
    if (m.gender === '女') female++
  }
  const unknown = t.members.length - male - female
  const left = Math.max(0, t.capacity - t.members.length)
  // 每一组的剩余名额都不能超过总空位。只要还有一组缺人，任务就继续招募。
  const boysLeft = Math.min(left, Math.max(0, t.boys - male))
  const girlsLeft = Math.min(left, Math.max(0, t.girls - female))
  return { male, female, unknown, left, boysLeft, girlsLeft,
    open: t.state === 'ACTIVE' && (boysLeft > 0 || girlsLeft > 0) }
}
// open 控制任务是否还在招募，canTake 单独判断当前用户能否领取。
// 例如男生已满、女生还缺一人，男生仍能看见任务，但领取按钮会禁用。
// 大厅公开视图：只保留侠客决策所需的最小字段。
// 详细地址、任务描述、备注、发布者身份一律不出现在大厅，领取后由 joined/detail 视图解锁。
// 注意：脱敏必须在云端做，前端删除字段不可信（抓包/直接调云函数可绕过）。
function marketTask(t, uid, gender) {
  const v = publicTask(t, uid, gender)
  const { desc, remark, addr, taskImages, addrImages, taskVideos, taskDocs, members, me, owner, bargains, ...safe } = v
  // taskMode 老数据缺省按线下处理；online 任务不下发城市，线下任务只下发城市。
  safe.taskMode = t.taskMode === 'online' ? 'online' : 'offline'
  safe.city = safe.taskMode === 'offline' ? (t.city || '') : ''
  safe.school = safe.taskMode === 'offline' ? (t.school || '') : ''
  // 大厅只带「加急」标识，配图留到详情页再下发，免得列表变重
  safe.taskUrgent = t.taskUrgent === true
  safe.detailLocked = true
  return safe
}
function publicTask(t, uid, gender = '') {
  const mine = t.owner === uid
  const index = t.members.findIndex(m => m.uid === uid)
  const me = t.members[index]
  const count = t.members.length
  const quota = seats(t)
  const vacancy = gender === '男' ? quota.boysLeft : gender === '女' ? quota.girlsLeft : 0
  // 发布者可以验收所有人的凭证，其他人只拿到自己的接单记录 me。
  // 议价同意后的个人单价记在成员 unitFen 上，结算和展示都以它为准。
  const members = mine ? t.members.map(m => ({ ...m, share: m.unitFen || t.unitFen })) : []
  const settled = t.members.filter(m => m.settled).length
  return {
    id: t.id, version: t.version, state: t.state, open: quota.open, title: t.title || '', desc: t.desc, date: t.date,
    quota, viewerGender: gender, canTake: !mine && !me && quota.open && vacancy > 0,
    time: t.time, addr: t.addr, remark: t.remark, category: t.category, capacity: t.capacity,
    boys: t.boys, girls: t.girls, single: t.single === true, fen: t.fen, count, mine, joined: !!me, members, me: me || null,
    // 议价记录只下发给发布者（全部）与本人（仅自己那条），其他侠客不可见
    bargains: mine ? (t.bargains || []) : (me ? (t.bargains || []).filter(b => b.uid === uid) : []),
    taskMode: t.taskMode === 'online' ? 'online' : 'offline', city: t.city || '',
    school: t.taskMode === 'online' ? '' : (t.school || ''),
    // 加急标识和加急费、平台服务费；配图只在详情视图下发，列表不带
    taskUrgent: t.taskUrgent === true, urgentFen: t.urgentFen || 0, feeFen: t.feeFen || 0,
    // 物品规格：按件数记 { small: 2, mid: 0, large: 1 }，老任务只有 packSize
    packQty: t.packQty && typeof t.packQty === 'object' ? t.packQty : null,
    packSize: t.packSize || '',
    taskImages: Array.isArray(t.taskImages) ? t.taskImages : [],
    addrImages: Array.isArray(t.addrImages) ? t.addrImages : [],
    // 附件：视频最多 1 个、文档最多 2 个
    taskVideos: Array.isArray(t.taskVideos) ? t.taskVideos : [],
    taskDocs: Array.isArray(t.taskDocs) ? t.taskDocs : [],
    share: me ? (me.unitFen || t.unitFen) : 0, unitFen: t.unitFen, settled,
    held: t.state === 'ACTIVE' ? t.fen - t.members.reduce((s, m) => s + (m.settled ? (m.unitFen || t.unitFen) : 0), 0) : 0,
    ready: count > 0 && t.members.every(m => !!m.proof),
    owner: mine || me ? t.owner : '', now: t.now
  }
}
// store 提供事务和查询，uid 是本次操作的用户。云端使用微信身份，单元测试可传入内存数据库。
function engine(store, uid, orderKey, time = Date.now) {
  validId(uid)
  const view = t => publicTask(t, uid)
  // 任务配图：只接受本人上传到 jhTask/ 目录的云文件，最多 3 张，防止前端乱传别人的文件编号
  function taskImagesOf(v, owner) {
    if (v === undefined || v === null) return []
    check(Array.isArray(v) && v.length <= 3, '图片最多 3 张')
    const ok = f => typeof f === 'string' && f.length <= 500 &&
      (store.allowTaskImage ? store.allowTaskImage(f, owner)
        : /^cloud:\/\/[^/]+\/jhTask\/[A-Za-z0-9_-]+\/[A-Za-z0-9]+\.jpg$/.test(f))
    check(v.every(ok), '图片无效，请重新上传')
    return v
  }
  // 视频：最多 1 个，必须是本人上传到 jhVideo/ 的 mp4/mov
  function videosOf(v, owner) {
    if (v === undefined || v === null) return []
    check(Array.isArray(v) && v.length <= 1, '视频最多 1 个')
    const ok = f => typeof f === 'string' && f.length <= 500 &&
      (store.allowVideo ? store.allowVideo(f, owner)
        : /^cloud:\/\/[^/]+\/jhVideo\/[A-Za-z0-9_-]+\/[A-Za-z0-9]+\.(mp4|mov)$/.test(f))
    check(v.every(ok), '视频无效，请重新上传')
    return v
  }
  // 文档：最多 2 个，[{ id, name, size }]，文件名 1-60 字，单个不超过 20MB
  function docsOf(v, owner) {
    if (v === undefined || v === null) return []
    check(Array.isArray(v) && v.length <= 2, '文档最多 2 个')
    const ok = d => d && typeof d === 'object' && typeof d.id === 'string' && d.id.length <= 500 &&
      typeof d.name === 'string' && d.name.trim().length > 0 && d.name.length <= 60 &&
      (!d.size || (Number.isFinite(Number(d.size)) && Number(d.size) <= 20 * 1024 * 1024)) &&
      (store.allowDoc ? store.allowDoc(d.id, owner)
        : /^cloud:\/\/[^/]+\/jhDoc\/[A-Za-z0-9_-]+\/[A-Za-z0-9]+\.(pdf|doc|docx|ppt|pptx|xls|xlsx|zip|rar|7z)$/.test(d.id))
    check(v.every(ok), '文档无效，请重新上传（单个不超过 20MB）')
    return v.map(d => ({ id: d.id, name: d.name.trim(), size: Number(d.size) || 0 }))
  }
  // 云端从登录上下文确定用户，先定位用户文档，再在事务中复核所有权与性别。
  async function profileKey() {
    if (!store.profileKey) return uid
    const key = await store.profileKey(uid)
    check(key, '找不到个人资料，请重新登录')
    return key
  }
  // 发布和领取的统一门槛：资料完整、证件审核通过、信誉分不低于 60。
  // 前端也会拦一次，但这里才是不可绕过的最终校验。
  async function gate() {
    const key = await profileKey()
    if (!store.profileDoc) return key
    const user = await store.profileDoc(uid)
    check(user && user.profileComplete, '请先完善个人信息（头像、昵称、手机号、性别）')
    check(user && verified(user.verifyStatus), '请先上传证件并通过人工审核后再操作')
    check(user.trustScore === undefined || user.trustScore === null || user.trustScore >= 60,
      '信誉分低于 60，暂不能发布或领取任务，请联系客服申诉')
    return key
  }
  async function readProfile(tx, key) {
    const user = await tx.get('users', key)
    check(user ? user._openid === uid : !store.profileKey, '请重新登录后再试')
    return { gender: normalizedGender(user && user.gender) }
  }
  async function profile(op, p) {
    const key = await profileKey()
    return store.run(async tx => {
      const current = await readProfile(tx, key)
      if (op === 'getProfile') return current
      // 选“未知”时，页面会明确传入 clear。普通缺参不会意外清空已保存的性别。
      const gender = normalizedGender(p.gender)
      check(gender || (p.clear === true && p.gender === ''), '请选择男或女后保存')
      if (gender !== current.gender) await tx.put('users', key, { _openid:uid, gender })
      return { gender }
    })
  }
  // 以操作类型、用户和请求编号生成固定编号，同一次操作网络重试时可找到原单。
  function unique(type, key) {
    check(typeof key === 'string' && /^[A-Za-z0-9]{10,48}$/.test(key), '缺少有效请求编号')
    return orderKey(type, uid, key)
  }
  async function wallet() {
    return store.run(async tx => {
      const a = await load(tx, uid)
      const pendingIn = a.recharge ? summary(await tx.get(ORDER, a.recharge)) : null
      const pendingOut = a.withdraw ? summary(await tx.get(ORDER, a.withdraw)) : null
      return { ...a, available: available(a), pendingIn, pendingOut }
    })
  }
  // 充值先建待支付订单，确认到账后再加钱。提现申请先冻结，等待渠道确认结果。
  async function begin(kind, p) {
    check(['recharge','withdraw'].includes(kind), '订单类型不正确')
    const id = unique(kind === 'recharge' ? 'R' : 'W', p.key)
    const fen = amount(p.fen)
    const now = time()
    return store.run(async tx => {
      const old = await tx.get(ORDER, id)
      if (old) {
        check(old.owner === uid && old.fen === fen && old.kind === kind, '请核对原单')
        return { order: old, created: false }
      }
      const a = await load(tx, uid)
      check(!a[kind], '已有处理中订单，请先查询原单')
      const order = { id, owner: uid, kind, fen, status: 'PENDING', lastChecked: 0, now }
      a[kind] = id
      if (kind === 'withdraw') {
        // “全部提现”时重新核对余额与流水序号，防止用户确认期间余额已变化。
        check(p.version === a.seq && (!p.all || fen === available(a)), '余额已变化，请刷新后重新确认')
        order.source = portion(a, fen)
        const { paid, earned } = order.source
        await post(tx, a, { paid: -paid, earned: -earned, outHold: fen }, '申请提现 · 冻结', id, now)
      } else {
        await tx.put(ACC, uid, a)
      }
      await tx.put(ORDER, id, order)
      return { order, created: true }
    })
  }
  // 只允许经过验证的服务端渠道调用。云函数不向客户端暴露这个方法。
  async function finish(id, status, channelRef) {
    check(['SUCCESS','FAILED'].includes(status), '订单还未到终态')
    const now = time()
    return store.run(async tx => {
      const o = await tx.get(ORDER, validId(id))
      check(o && o.owner === uid, '订单不存在')
      // 通知、定时查单和用户刷新可能同时到达。已结算订单只返回已有结果，避免二次入账。
      if (o.status !== 'PENDING') {
        check(o.status === status, '订单终态冲突，请核账')
        return summary(o)
      }
      const a = await load(tx, uid)
      check(a[o.kind] === id, '待处理订单不一致')
      a[o.kind] = ''
      const ok = status === 'SUCCESS'
      if (o.kind === 'withdraw') {
        check(a.outHold === o.fen, '提现冻结金额不一致')
        const change = { outHold: -o.fen }
        // 无论成功还是失败都扣除本次冻结额。仅在提现明确失败后恢复原来的可用款项。
        if (!ok) Object.assign(change, o.source)
        await post(tx, a, change, ok ? '提现到账 · 扣除冻结款 ' + money(o.fen) : '提现失败 · 解冻', id, now)
      } else if (ok) {
        await post(tx, a, { paid: o.fen }, '充值到账', id, now)
      } else {
        await tx.put(ACC, uid, a)
      }
      Object.assign(o, { status, channelRef: channelRef || '', finishedAt: now })
      await tx.put(ORDER, id, o)
      return summary(o)
    })
  }
  // 发布者输入的是每个人的报酬 unitFen。招 2 人、每人 10 江湖币，共冻结 2000 分。
  // 旧任务只能由服务端适配器传入。客户端 publish 即使附带同名字段也无法指定成员或任务号。
  function publish(p, legacy, requireTitle = false) {
    // 资料门槛在审核前校验，避免无效请求占用编号或产生冻结流水。
    return gate().then(key => publishAfterGate(p, legacy, requireTitle, key))
  }
  function publishAfterGate(p, legacy, requireTitle, gateKey) {
    const id = legacy ? legacy.id : unique('T', p.key)
    const unitFen = amount(p.unitFen)
    const { boys, girls, category } = p
    // 单人任务固定 1 个名额：不限性别存「男1女1」，只限男「男1女0」，只限女「男0女1」。
    // 名额计算仍沿用男女分组，领取时的性别校验无需改动。
    const single = p.single === true
    const capacity = single ? 1 : boys + girls
    check([boys,girls].every(n => Number.isInteger(n) && n >= 0) && capacity > 0 && capacity <= 100,
      '每个任务合计需要 1 至 100 人')
    check(!single || boys + girls === 1 || boys + girls === 2, '单人任务的人数设置不正确')
    // 加急：urgentFen 是加急费（分），1 至 1000 江湖币，随报酬一起冻结。
    // 任务完成时 50% 均分给已结算侠客，50%（含零头）归平台；无人领取取消则全额退回雇主。
    const urgent = p.urgent === true || p.taskUrgent === true
    let urgentFen = 0
    if (urgent) {
      urgentFen = Number(p.urgentFen)
      check(Number.isSafeInteger(urgentFen) && urgentFen >= 100 && urgentFen <= 100000, '加急费请填 1 至 1000 江湖币')
    }
    check(['fast','art','business'].includes(category), '任务类型不正确')
    const rewardFen = amount(unitFen * capacity)
    const feeFen = feeOf(category, rewardFen)
    const fen = amount(rewardFen + urgentFen)
    const now = time()
    // 新版发布必须填写标题。旧版发布和旧任务补冻允许没有标题，仍按原字段核对重试。
    const title = typeof p.title === 'string' ? p.title.trim() : ''
    check((!requireTitle && p.title === undefined) || legacy || (title && title.length <= 40), '请填写 1 至 40 字的任务标题')
    // 任务形式：线上全国可见、线下按城市筛选。缺省按线下，兼容旧版客户端。
    const taskMode = p.taskMode === 'online' ? 'online' : 'offline'
    // 城市与学校至少填一个即可：只选学校或只选城市都能发布，空值不写字段
    const city = taskMode === 'offline' ? text(p.city || '', 40, true) : ''
    const school = taskMode === 'offline' ? text(p.school || '', 20, true) : ''
    check(taskMode === 'online' || city || school, '请至少选择所在城市或所在学校')
    const fields = { desc: text(p.desc, 300), addr: text(p.addr, 120), remark: text(p.remark || '', 300, true),
      date: text(p.date, 10), time: text(p.time, 5), category, boys, girls, unitFen, fen, feeFen, taskMode }
    if (city) fields.city = city
    if (school) fields.school = school
    if (title) fields.title = title
    if (single) fields.single = true
    // 物品规格：快令涉及取送物件时选，服务端再兜一次最低赏金。
    // 前端能被抓包绕过，所以这道校验必须在云端；和 pages/publish/publish.js 的 PACKS 保持一致。
    // 一次取多件：每人最低赏金 = 各档单价 × 件数累加
    const PACK_MIN = { none: 0, small: 200, mid: 300, large: 500 }
    const PACK_ORDER = ['small', 'mid', 'large']
    const packQty = {}
    if (category === 'fast' && p.packQty && typeof p.packQty === 'object') {
      PACK_ORDER.forEach(k => {
        const n = Math.floor(Number(p.packQty[k]) || 0)
        if (n > 0) packQty[k] = Math.min(99, n)
      })
    }
    // 老版本只传 packSize，按 1 件算，保证新旧客户端都能发
    if (category === 'fast' && !Object.keys(packQty).length && PACK_MIN[p.packSize]) packQty[p.packSize] = 1
    const packMinFen = PACK_ORDER.reduce((sum, k) => sum + (packQty[k] || 0) * PACK_MIN[k], 0)
    if (packMinFen) {
      check(unitFen >= packMinFen, '按物品规格共 ' + PACK_ORDER.reduce((s, k) => s + (packQty[k] || 0), 0)
        + ' 件，每人赏金最低 ' + (packMinFen / 100) + ' 元（小件 2 元 / 中件 3 元 / 大件 5 元）')
      fields.packQty = packQty
      fields.packSize = PACK_ORDER.filter(k => packQty[k]).pop() || ''
    }
    // 加急与配图：没填就不写字段，兼容老任务的重试比对
    if (urgent) { fields.taskUrgent = true; fields.urgentFen = urgentFen }
    const taskImages = taskImagesOf(p.taskImages, uid)
    const addrImages = taskImagesOf(p.addrImages, uid)
    if (taskImages.length) fields.taskImages = taskImages
    if (addrImages.length) fields.addrImages = addrImages
    // 附件：视频最多 1 个、文档最多 2 个（艺令的任务描述用）
    const taskVideos = videosOf(p.taskVideos, uid)
    const taskDocs = docsOf(p.taskDocs, uid)
    if (taskVideos.length) fields.taskVideos = taskVideos
    if (taskDocs.length) fields.taskDocs = taskDocs
    const stamp = fields.date + 'T' + fields.time + ':00'
    // 统一按北京时间解析，避免部署服务器的时区影响任务截止时间。
    const at = Date.parse(stamp + '+08:00')
    check(/^\d{4}-\d\d-\d\dT\d\d:\d\d:00$/.test(stamp) && Number.isFinite(at) &&
      new Date(at + 28800000).toISOString().slice(0,19) === stamp, '任务日期或时间无效')
    return store.run(async tx => {
      const existing = await tx.get(TASK, id)
      if (existing) {
        // 数组字段（配图）按内容比对，引用不同但内容一样视为同一次重试
        const same = k => {
          const v = fields[k]
          return Array.isArray(v)
            ? JSON.stringify(existing[k] || []) === JSON.stringify(v)
            : existing[k] === v
        }
        check(existing.owner === uid && Object.keys(fields).every(same), '提交内容变化，请刷新任务列表')
        return view(existing)
      }
      // 已有接单人可以在任务时间过后继续验收，过期的空任务不能重新招募。
      const members = legacy ? await legacy.readMembers(tx) : []
      check(at > now || members.length > 0, '任务时间须晚于当前时间')
      const a = await load(tx, uid)
      const total = fen + feeFen
      const src = portion(a, total)
      // 冻结额优先用充值款，服务费占用剩余部分；两部分的来源分别记录，取消时可原路退还。
      const holdPaid = Math.min(src.paid, fen)
      const holdEarned = fen - holdPaid
      const feeSource = { paid: src.paid - holdPaid, earned: src.earned - holdEarned }
      const source = { paid: holdPaid, earned: holdEarned }
      // 任务、冻结流水与平台服务费在同一事务内提交。余额不够或写入失败则全部回滚。
      const t = { id, owner: uid, ...fields, now, at, capacity, source, feeSource, state: 'ACTIVE', open: true,
        members, participants: members.map(m => m.uid), version: 1 }
      if (legacy) t.legacyId = legacy.originalId
      t.open = seats(t).open
      await post(tx, a, { paid: -src.paid, earned: -src.earned, taskHold: fen },
        '发布冻结 · ' + fields.desc.slice(0, 26), id, now)
      if (feeFen) {
        const pacc = await load(tx, PLATFORM)
        await post(tx, pacc, { paid: feeSource.paid, earned: feeSource.earned },
          '平台服务费 · ' + CATEGORY_NAME[category] + ' · ' + fields.desc.slice(0, 20), id, now)
      }
      await tx.put(TASK, id, t)
      return view(t)
    })
  }
  // 所有接单、凭证和验收操作都在事务里读取最新的任务，按发布者和接单人分别校验权限。
  async function task(op, p) {
    const id = validId(p.id)
    const now = time()
    const userKey = op === 'take' ? await gate() : null
    return store.run(async tx => {
      const t = await tx.get(TASK, id)
      check(t, '任务不存在或属于旧系统')
      const mine = t.owner === uid
      const admin = op === 'adminClose' && p.admin === true
      const me = t.members.find(m => m.uid === uid)
      // 加急任务的总冻结额里多了一笔加急费，议价同意后的个人补冻也要一起算上
      const bargainFen = Number.isSafeInteger(t.bargainFen) ? t.bargainFen : 0
      check(Number.isSafeInteger(t.unitFen) && t.unitFen>0 &&
        t.fen === t.unitFen*t.capacity + (Number.isSafeInteger(t.urgentFen) ? t.urgentFen : 0) + bargainFen,
        '旧任务不能按新规则结算')
      if (mine && op === 'settleOne' && t.members.some(m => m.uid === p.member && m.settled)) return view(t)
      if (mine && ((op === 'settle' && t.state === 'DONE') || (op === 'cancel' && t.state === 'CANCELLED'))) return view(t)
      check(t.state === 'ACTIVE', '任务已结束')
      // 两个不同名额可以从同一列表版本领取。其他操作仍需精确匹配版本。
      const freshTake = op === 'take' && Number.isInteger(p.version) &&
        p.version >= (t.lastExitVersion || 1) && p.version <= t.version
      check(admin || t.version === p.version || freshTake, '任务已更新，请刷新后确认')
      const label = t.desc.slice(0,26)
      if (op === 'take') {
        check(!mine && !me, '不可领取本人任务或重复领取')
        const quota = seats(t)
        check(quota.open && now < t.at, '已满员或已过任务时间')
        // 按资料里保存的性别占用名额。把当时的性别写入接单记录，后续修改资料不影响旧名额。
        const { gender } = await readProfile(tx, userKey)
        check(gender, '请先在个人信息里设置性别')
        const left = gender === '男' ? quota.boysLeft : quota.girlsLeft
        check(left > 0, gender + '生名额已满，其他名额仍可领取')
        t.members.push({ uid, gender, joinedAt: now, proof: null, reason: '' })
      } else if (op === 'giveUp') {
        check(me && !me.proof, '只有本人在未提交凭证时可以退出')
        t.members = t.members.filter(m => m.uid !== uid)
        // 退出后释放该名额。拦住退出之前发出的旧请求，避免网络重试把用户重新加回任务。
        t.lastExitVersion = t.version + 1
      } else if (op === 'proof') {
        check(me && !me.proof, '请勿重复提交或代交')
        const desc = text(p.note || '', 300, true)
        const images = p.images || []
        check(Array.isArray(images) && images.length <= 3, '凭证图片最多 3 张')
        check(images.every(f => typeof f === 'string' && f.length <= 500 && store.allowImage(f, uid)), '凭证图片无效')
        // 凭证也支持视频和文档，规则与任务附件一致，同样只认本人目录
        const videos = videosOf(p.videos, uid)
        const docs = docsOf(p.docs, uid)
        check(desc || images.length || videos.length || docs.length, '请填写说明或者提交至少 1 个附件')
        me.proof = { desc, images, videos, docs, now }
        me.reason = ''
      } else if (op === 'bargain') {
        // 侠客在交凭证前向雇主提出一次涨价；仅写议价记录，不动冻结资金。
        check(me && !me.proof && !me.settled, '已提交凭证或已结算，不能再议价')
        check(now < t.at, '任务已截止，无法议价')
        const toFen = Number(p.toFen)
        const maxFen = Math.min(t.unitFen * 3, 100000)
        check(Number.isSafeInteger(toFen) && toFen > t.unitFen && toFen <= maxFen,
          '期望报酬须高于原价，且不超过原价 3 倍或 1000 元')
        t.bargains = t.bargains || []
        check(!t.bargains.some(b => b.uid === uid), '每个任务只能议价一次')
        const note = text(p.note || '', 120, true)
        const bid = 'B' + now.toString(36) + Math.floor(Math.random() * 1e6).toString(36)
        const b = { id: bid, uid, fromFen: t.unitFen, toFen, note, at: now, status: 'PENDING' }
        t.bargains.push(b)
      } else if (op === 'bargainDecide') {
        // 雇主单轮同意/拒绝。同意时只补冻这一位侠客的差额，不补收服务费。
        check(mine, '只有发布者可以处理议价')
        check(t.state === 'ACTIVE', '任务已结束')
        const bid = validId(String(p.bargainId || ''))
        t.bargains = t.bargains || []
        const b = t.bargains.find(x => x.id === bid && x.status === 'PENDING')
        check(b, '议价已处理或不存在')
        const m = t.members.find(x => x.uid === b.uid)
        check(m && !m.proof && !m.settled, '该侠客已提交凭证或已结算，议价自动失效')
        if (p.accept === true) {
          const diff = b.toFen - b.fromFen
          check(Number.isSafeInteger(diff) && diff > 0, '议价金额不正确')
          const a = await load(tx, t.owner)
          check(available(a) >= diff, '可用余额不足，请先充值 ' + money(diff - available(a)) + ' 江湖币')
          const src = portion(a, diff)
          await post(tx, a, { paid: -src.paid, earned: -src.earned, taskHold: diff },
            '议价补冻 · ' + label, id, now)
          const paidPart = src.paid, earnedPart = src.earned
          t.source = {
            paid: (Number(t.source && t.source.paid) || 0) + paidPart,
            earned: (Number(t.source && t.source.earned) || 0) + earnedPart
          }
          t.fen += diff
          t.bargainFen = (Number(t.bargainFen) || 0) + diff
          m.unitFen = b.toFen
          b.status = 'ACCEPTED'
        } else {
          b.status = 'REJECTED'
          b.reason = text(p.reason || '', 120, true)
        }
        b.handledAt = now
      } else if (op === 'reject') {
        const m = t.members.find(m => m.uid === p.member)
        check(mine && m && m.proof && !m.settled, '无法退回这份凭证')
        m.proof = null
        m.reason = text(p.reason, 120)
      } else if (op === 'cancel') {
        check(mine && !t.members.length, '仅发布者可取消无人领取的任务')
        const a = await load(tx, uid)
        const src = t.source || { paid: t.fen, earned: 0 }
        await post(tx, a, { ...src, taskHold: -t.fen }, '取消解冻 · ' + label, id, now)
        await refundFee(tx, t, id, now, label)
        t.state = 'CANCELLED'
      } else if (op === 'adminClose') {
        // 后台强制关闭：已结算款不动，加急费按已结算情况分配，其余冻结款按原资金来源退回发布者。
        check(admin, '仅管理后台可强制关闭任务')
        const settledFen = t.members.reduce((s, m) => s + (Number(m.settled) || 0), 0)
        if (settledFen > 0) await distributeUrgent(tx, t, id, now, label)
        else await refundFee(tx, t, id, now, label)
        const urgentOut = t.urgentSettled ? (Number(t.urgentFen) || 0) : 0
        const remainHold = Math.max(0, t.fen - settledFen - urgentOut)
        if (remainHold) {
          const a = await load(tx, t.owner)
          const rel = splitRelease(t, remainHold)
          await post(tx, a, { taskHold: -remainHold, ...rel },
            '平台强制关闭 · 解冻 ' + money(remainHold), id, now)
        }
        t.state = 'CANCELLED'
        t.adminClosedAt = now
        t.adminCloseReason = text(p.reason || '平台强制关闭', 200, true)
      } else if (op === 'settle' || op === 'settleOne') {
        const n = t.members.length
        check(mine && n, '仅发布者可以验收')
        check(n === p.count && t.fen === p.fen && t.unitFen === p.unitFen, '请重新确认结算金额')
        // settleOne 只给指定接单人付款。settle 结清未付款成员并关闭招募，空位预算退给发布者。
        const close = op === 'settle'
        // 先排除已付款的人，避免逐人验收后再点整单结算时给同一个人发两次钱。
        const unpaid = t.members.filter(m => !m.settled)
        const payees = close ? unpaid : unpaid.filter(m => m.uid === p.member)
        check((close || payees.length === 1) && payees.every(m => m.proof), '请先核实领取记录和凭证')
        // 议价同意的侠客按个人单价结算，其余仍按原单价；空缺名额按原单价退回。
        const units = payees.map(m => m.unitFen || t.unitFen)
        const charge = units.reduce((s, v) => s + v, 0)
        // 整单关闭时退回空缺名额报酬；加急费在任务完成时按 50/50 单独分配。
        const release = close ? (t.capacity - n) * t.unitFen : 0
        const publisher = await load(tx, uid)
        const people = []
        for (const m of payees) people.push(await load(tx, m.uid))
        // 先从发布者的冻结款扣本次支出，再给接单人逐笔计入 earned。全部变更在同一事务中提交。
        if (charge) await post(tx, publisher, { taskHold: -charge },
          '任务支出 ' + money(charge) + ' · ' + label, id, now)
        if (release) {
          const rel = splitRelease(t, release)
          await post(tx, publisher, { taskHold:-release, ...rel },
            '空缺名额解冻 · ' + label, id, now)
        }
        for (let i = 0; i < payees.length; ++i) {
          payees[i].settled = units[i]
          payees[i].settledAt = now
          await post(tx, people[i], { earned: units[i] }, '任务收入 · ' + label, id, now)
        }
        if (close || (t.capacity===n && t.members.every(m=>m.settled))) {
          await distributeUrgent(tx, t, id, now, label)
          t.state = 'DONE'
        }
      } else check(false, '不支持的操作')
      t.version++
      t.updated = now
      // participants 方便按用户查询已领取任务。每次变更成员后同时刷新列表和剩余名额。
      t.participants = t.members.map(m => m.uid)
      t.open = seats(t).open
      await tx.put(TASK, id, t)
      return view(t)
    })
  }
  async function read(op, p) {
    const skip = p.skip || 0
    check(Number.isSafeInteger(skip) && skip >= 0, '页码错误')
    if (op === 'wallet') return wallet()
    if (op === 'ledger' || op === 'orders') {
      const logs = op === 'ledger'
      const rows = await store.find(logs ? LOG : ORDER, { owner: uid }, logs ? 'seq' : 'now', skip)
      return logs ? rows : rows.map(summary)
    }
    const q = {}
    let order = 'now'
    if (p.scope === 'market') {
      check(['fast','art','business'].includes(p.category), '类别无效')
      // 旧记录的 open 可能过早置为 false。以实际名额为准，满员记录不占展示页的条数。
      Object.assign(q, { category: p.category, state:'ACTIVE', future: time() })
      // 城市与形式筛选由前端传入；线上任务全国可见，城市不影响它。
      if (p.city) q.city = p.city
      if (p.taskMode === 'online' || p.taskMode === 'offline') q.taskMode = p.taskMode
      order = 'at'
    } else {
      check(['mine','joined'].includes(p.scope), '请选择列表')
      if (p.scope === 'mine') q.owner = uid
      else q.person = uid
      q.state = p.history ? 'DONE' : 'ACTIVE'
    }
    if (p.scope !== 'market') return (await store.find(TASK,q,order,skip)).map(view)
    const { gender } = await profile('getProfile', {})
    const visible = []
    // 跳过满员任务时仍要推进数据库偏移量，避免翻页重复或漏掉后面的可领任务。
    let offset = skip
    while (visible.length < 20) {
      const page = await store.find(TASK, q, order, offset)
      for (const t of page) {
        offset++
        const item = marketTask(t, uid, gender)
        // 已领取/满员的任务同样留在公共大厅（仅脱敏信息），前端灰化置底作为信任展示。
        // owner 在脱敏视图里被移除，这里临时保留编号用于取公开信誉信息。
        visible.push({ ...item, ownerRef: t.owner, nextOffset:offset })
        if (visible.length === 20) break
      }
      if (page.length < 20) break
    }
    // 加急任务在当前这页里置顶，其余保持原有的截止时间顺序
    visible.sort((x, y) => (y.taskUrgent ? 1 : 0) - (x.taskUrgent ? 1 : 0))
    if (store.usersInfo) {
      const users = await store.usersInfo(visible.map(v => v.ownerRef))
      visible.forEach(v => {
        const u = users[v.ownerRef] || {}
        v.ownerTrust = Number.isFinite(u.trustScore) ? u.trustScore : null
        v.ownerVerified = verified(u.verifyStatus)
        delete v.ownerRef
      })
    }
    return visible
  }
  async function act(op, p = {}) {
    if (op === 'getProfile' || op === 'saveProfile') return profile(op, p)
    if (['wallet','ledger','orders','list'].includes(op)) return read(op,p)
    if (op === 'publish' || op === 'publishWithTitle') return publish(p, null, op === 'publishWithTitle')
    return task(op,p)
  }
  async function myOrder(id) {
    const o = await store.run(tx => tx.get(ORDER, validId(id)))
    check(o && o.owner === uid, '订单不存在')
    return o
  }
  return { act, begin, finish, myOrder, fundLegacy: publish }
}
module.exports = { engine, parse, money, check, summary, validId, feeOf, FEE_RULE, CATEGORY_NAME, PLATFORM, ACC, TASK, ORDER, LOG }
