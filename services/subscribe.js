/**
 * subscribe.js —— 订阅消息前端
 *
 * 一次性订阅的规则：用户每点一次「允许」换一条通知额度，发完即用尽，
 * 所以额度必须记云端（subscribe_ticket），不能只存在手机缓存。
 *
 * 设计原则：这个模块永远不抛错。没配模板、云函数没部署、用户拒绝，全部静默跳过，
 * 绝不影响领取、发布、验收这些主流程。
 */

const CACHE_KEY = 'jh_tmpl_ids_v2'
const CACHE_TTL = 6 * 3600 * 1000
let memory = null

function readCache() {
  try {
    const cached = wx.getStorageSync(CACHE_KEY)
    if (cached && cached.events && Object.keys(cached.events).length && Date.now() - (cached.at || 0) < CACHE_TTL) {
      return cached.events
    }
  } catch (e) {}
  return null
}

function load() {
  if (memory) return Promise.resolve(memory)
  const cached = readCache()
  if (cached) { memory = cached; return Promise.resolve(memory) }
  if (!wx.cloud || !wx.cloud.callFunction) { memory = {}; return Promise.resolve(memory) }
  return wx.cloud.callFunction({ name: 'notify', data: { action: 'templates' } })
    .then(res => {
      const data = res && res.result && res.result.success && res.result.data
      const events = data && typeof data === 'object' ? data : {}
      memory = events
      if (Object.keys(events).length) {
        try { wx.setStorageSync(CACHE_KEY, { at: Date.now(), events }) } catch (e) {}
      }
      return memory
    })
    .catch(() => { memory = {}; return memory })
}

function preload() {
  try { load() } catch (e) {}
}

/**
 * 发起订阅弹窗，必须由点击事件直接调用。
 * events 只能是 taken / proof / remind / escalated / settled / adminSettled / rejected / verifyPass / verifyReject。
 * 微信单次最多授权 3 个模板，这里自动去重并分批请求。
 */
function ask(events) {
  let map = memory
  const start = map ? Promise.resolve(map) : load()
  return start.then(ids => {
    const list = Array.from(new Set((events || []).map(key => ids[key]).filter(Boolean)))
    if (!list.length || !wx.requestSubscribeMessage) return { skipped: true }
    const batches = []
    for (let i = 0; i < list.length; i += 3) batches.push(list.slice(i, i + 3))
    const accepted = []
    return batches.reduce((chain, batch) => chain.then(() => new Promise(resolve => {
      wx.requestSubscribeMessage({
        tmplIds: batch,
        success: res => {
          batch.forEach(id => { if (res[id] === 'accept') accepted.push(id) })
          resolve()
        },
        fail: () => resolve()
      })
    })), Promise.resolve()).then(() => {
      if (accepted.length) {
        // 用户这次允许了，把额度记到云端；失败也不打扰用户
        wx.cloud.callFunction({ name: 'notify', data: { action: 'record', tmplIds: accepted } }).catch(() => {})
      }
      return { accepted }
    })
  }).catch(() => ({ skipped: true }))
}

// 业务节点通知对方。永远不抛错、不阻塞页面。
function push(event, taskId, member) {
  try {
    return wx.cloud.callFunction({
      name: 'notify',
      data: { action: 'push', event, taskId, member: member || '' }
    }).catch(() => null)
  } catch (e) {
    return Promise.resolve(null)
  }
}

module.exports = { ask, push, preload }
