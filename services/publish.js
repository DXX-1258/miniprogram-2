const api = require('./api')
const user = require('./user')
const feeSvc = require('./fee')

// 订阅消息是增强功能，模块异常时不影响发布
let subscribe = null
try { subscribe = require('./subscribe') } catch (e) { console.warn('订阅消息模块未加载，通知功能关闭', e) }

// 三种发布页沿用各自的输入和校验。这里只处理单价、预算确认和提交。
module.exports = async function publish(category, data) {
  // 标题随草稿参与重试校验，修改标题时会重新生成发布编号。
  const title = (data.taskTitle || '').trim()
  if (!title || title.length > 40) return api.toast('请填写 1 至 40 字的任务标题')
  // 单人任务固定 1 个名额，性别要求映射成男女名额：不限=男1女1、只限男=男1女0、只限女=男0女1。
  // 这样云端仍是「男女人数」模型，领取时的性别校验不用改。
  const single = data.taskType === 'single'
  const limit = data.genderLimit || 'any'
  const boys = single ? (limit === 'girl' ? 0 : 1) : Number(data.taskBoyNum)
  const girls = single ? (limit === 'boy' ? 0 : 1) : Number(data.taskGirlNum)
  const count = single ? 1 : boys + girls
  const unitFen = api.parse(data.taskMoney)
  if (![boys, girls].every(n => Number.isInteger(n) && n >= 0) || count < 1 || count > 100) {
    return api.toast(single ? '单人任务的人数设置不正确' : '合计人数须为 1 到 100')
  }
  // 单笔冻结上限 99999999 分（999999.99 江湖币），人数调高后更容易撞上限，提示要说清原因
  if (!unitFen) return api.toast('请填写正确的每人报酬')
  // 加急费：1 江湖币 = 1 元，按整数元收，1 至 1000；关掉加急就是 0
  const urgent = data.taskUrgent === true
  const urgentFen = urgent ? Math.round(Number(data.urgentFen) || 0) * 100 : 0
  if (urgent && (urgentFen < 100 || urgentFen > 100000)) return api.toast('加急费请填 1 至 1000 江湖币')
  const rewardFen = unitFen * count
  const feeFen = feeSvc.feeOf(category, rewardFen)
  const payFen = rewardFen + urgentFen + feeFen
  if (payFen > 99999999) return api.toast('实付总额不能超过 999999.99 江湖币，请调低单价、人数或加急费')

  // 任务形式：线上全国可见、线下按城市/学校筛选。
  // 城市和学校是两个独立维度，可以都填，也可以只填一个，但不能都不填。
  const taskMode = data.taskMode === 'online' ? 'online' : 'offline'
  const city = (data.city || '').trim()
  const school = (data.school || '').trim()
  if (school.length > 20) return api.toast('学校名请控制在 20 字内')
  if (taskMode === 'offline' && !city && !school) return api.toast('请至少选择所在城市或所在学校')

  // 强制门槛：资料完整 + 证件审核通过 + 信誉分不低于 60（云端也会独立复核）
  try {
    if (!await user.ensureEligible()) return false
  } catch (e) {
    api.error(e)
    return false
  }

  // 描述配图 / 地点实景图：只接受云存储文件编号，最多 3 张，云端还会再校验一次
  const pickImages = (list) => (Array.isArray(list) ? list.filter(f => typeof f === 'string' && f.indexOf('cloud://') === 0).slice(0, 3) : [])
  const taskImages = pickImages(data.taskImages)
  const addrImages = pickImages(data.addrImages)
  // 附件：视频 1 个、文档 2 个。云端还会按上传目录和扩展名再校验一次
  const taskVideos = (Array.isArray(data.taskVideos) ? data.taskVideos : [])
    .filter(f => typeof f === 'string' && f.indexOf('cloud://') === 0).slice(0, 1)
  const taskDocs = (Array.isArray(data.taskDocs) ? data.taskDocs : [])
    .filter(d => d && typeof d.id === 'string' && d.id.indexOf('cloud://') === 0)
    .slice(0, 2)
    .map(d => ({ id: d.id, name: String(d.name || '文档').slice(0, 60), size: Number(d.size) || 0 }))

  const draft = {
    category, boys, girls, unitFen, title, taskMode, city, school, single, urgent, urgentFen,
    taskImages, addrImages, taskVideos, taskDocs,
    desc: data.taskDesc, addr: data.taskAddr,
    remark: data.taskRemark, date: data.date, time: data.time
  }
  // 物品规格只在快令带，用来在云端兜住最低赏金（小 2 / 中 3 / 大 5 元，按件累加）
  if (category === 'fast' && data.packSize) draft.packSize = data.packSize
  if (category === 'fast' && data.packQty && typeof data.packQty === 'object') draft.packQty = data.packQty
  const placeText = [city, school].filter(Boolean).join(' · ')
  const scopeText = taskMode === 'online' ? '线上任务 · 全国侠客可见' : '线下任务 · ' + placeText + ' 附近可见'
  const peopleText = single
    ? '单人任务（' + (limit === 'any' ? '性别不限' : limit === 'boy' ? '只限男生' : '只限女生') + '）'
    : '每人 ' + api.money(unitFen) + ' × ' + count + ' 人'
  const detail = [
    peopleText + '，报酬小计 ' + api.money(rewardFen) + ' 江湖币',
    urgent ? '加急费 ' + api.money(urgentFen) + ' 江湖币（50% 给接单侠客，50% 归平台）' : '',
    '平台服务费 ' + api.money(feeFen) + ' 江湖币（' + feeSvc.RULE_TEXT[category] + '；侠客不抽成，无人领取取消全退）',
    '本次实付 ' + api.money(payFen) + ' 江湖币' + (single ? '' : '，空缺名额结算时解冻')
  ].filter(Boolean).join('\n')
  const msg = detail + '\n' + scopeText + '。'
  if (!await api.confirm(api.mock ? '确认发布并冻结模拟余额' : '确认发布并冻结', msg)) return false

  // 发布后要收「有人领取」「凭证待验收」，先把订阅额度拿到；用户拒绝也能继续发布
  if (subscribe && subscribe.ask) {
    try { await subscribe.ask(['taken', 'proof', 'remind']) } catch (e) {}
  }

  // 同一张表单超时重试时复用原编号，避免重复发布和冻结。
  const storage = 'jh_draft_' + (api.mock ? 'cloud_mock_' : 'live_') + getApp().globalData.openid + '_' + category
  const previous = wx.getStorageSync(storage)
  const signature = JSON.stringify(draft)
  const key = previous && previous.signature === signature ? previous.key : api.nonce()
  wx.setStorageSync(storage, { signature, key })
  try {
    // 旧版云函数会忽略标题。用专用操作名，避免在旧环境里无标题发布并冻结余额。
    const result = await api.call('publishWithTitle', { ...draft, key })
    wx.removeStorageSync(storage)
    // 记录本次发布摘要，供发布成功页展示（redirectTo 无法回传参数）。
    try {
      wx.setStorageSync('jh_last_publish', {
        id: result && result.id, title, category,
        taskMode, city, school, boys, girls, unitFen, single, urgent, urgentFen,
        fen: unitFen * count + urgentFen, feeFen, payFen, date: data.date, time: data.time,
        at: Date.now()
      })
    } catch (e) {}
    return true
  } catch (err) {
    if (err.message === '模拟支付参数错误' || err.message === '操作不存在') {
      throw new Error('当前云函数不支持任务标题，请先更新 jhWallet')
    }
    if (!err.message || !err.message.includes('余额不足')) throw err
    if (await api.confirm('余额不足', '任务尚未发布，是否前往我的余额充值？')) {
      wx.navigateTo({ url: '/pages/myDuration/myDuration' })
    }
    return false
  }
}
