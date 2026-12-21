/**
 * local-features.js — 本地增强功能数据层
 * 只使用 wx.getStorageSync / setStorageSync，不触碰云函数、任务与余额结算。
 * 因此这些功能在任何支付模式下都安全、可用。
 */

const FAV_KEY = 'jh_favorites'          // 收藏的任务 id 列表
const FAV_SNAP = 'jh_fav_snapshots'     // 收藏任务快照（供收藏页展示）
const GUIDE_SEEN = 'jh_guide_seen'      // 是否已读过江湖指南
const STATS_KEY = 'jh_local_stats'      // 本地统计（发布/领取点击次数等）

function read(key, fallback) {
  try {
    const v = wx.getStorageSync(key)
    return v === '' || v === undefined || v === null ? fallback : v
  } catch (e) {
    return fallback
  }
}
function write(key, value) {
  try { wx.setStorageSync(key, value) } catch (e) {}
}

/* ---------------- 收藏 ---------------- */
function getFavorites() {
  return read(FAV_KEY, [])
}
function isFavorite(id) {
  return getFavorites().indexOf(id) !== -1
}
function toggleFavorite(id) {
  const list = getFavorites()
  const i = list.indexOf(id)
  if (i === -1) list.unshift(id)
  else list.splice(i, 1)
  write(FAV_KEY, list)
  return i === -1
}
function removeFavorite(id) {
  write(FAV_KEY, getFavorites().filter(x => x !== id))
  const snaps = read(FAV_SNAP, {})
  delete snaps[id]
  write(FAV_SNAP, snaps)
}
// 保存收藏任务的最小快照，任务下架后收藏页仍可显示标题，并可标记失效。
function saveFavoriteSnapshot(task) {
  if (!task || !task._id) return
  const snaps = read(FAV_SNAP, {})
  snaps[task._id] = {
    id: task._id,
    title: task.taskTitle || '未命名任务',
    taskClass: task.taskClass || '',
    time: task.taskTime || '',
    addr: task.taskAddr || '',
    money: task.taskMoney || '',
    savedAt: Date.now()
  }
  write(FAV_SNAP, snaps)
}
function getFavoriteSnapshots() {
  const ids = getFavorites()
  const snaps = read(FAV_SNAP, {})
  return ids.map(id => snaps[id]).filter(Boolean)
}

/* ---------------- 新手引导 ---------------- */
function guideSeen() { return !!read(GUIDE_SEEN, false) }
function markGuideSeen() { write(GUIDE_SEEN, true) }

/* ---------------- 本地统计 ---------------- */
function getStats() {
  return read(STATS_KEY, { published: 0, taken: 0, guideRead: 0 })
}
function bump(field) {
  const s = getStats()
  s[field] = (s[field] || 0) + 1
  write(STATS_KEY, s)
  return s
}

/**
 * 江湖称号：根据历史任务数量计算（只读 historyTask 已用的集合，不新增查询）。
 * 传入 { published, received } 完成数，返回称号与进度。
 */
function rankOf(published, received) {
  const total = published + received
  const ranks = [
    { need: 0,   name: '江湖新人', desc: '初入江湖，未来可期' },
    { need: 3,   name: '江湖游侠', desc: '小试牛刀，声名渐起' },
    { need: 10,  name: '江湖好手', desc: '行走江湖，颇有名望' },
    { need: 30,  name: '江湖大侠', desc: '义薄云天，众人敬仰' },
    { need: 100, name: '江湖盟主', desc: '一呼百应，威震武林' }
  ]
  let current = ranks[0], next = null
  for (let i = 0; i < ranks.length; i++) {
    if (total >= ranks[i].need) {
      current = ranks[i]
      next = ranks[i + 1] || null
    }
  }
  return {
    name: current.name,
    desc: current.desc,
    total,
    next: next ? next.name : null,
    nextNeed: next ? next.need : null,
    progress: next ? Math.min(100, Math.round((total - current.need) / (next.need - current.need) * 100)) : 100
  }
}

module.exports = {
  getFavorites, isFavorite, toggleFavorite, removeFavorite,
  saveFavoriteSnapshot, getFavoriteSnapshots,
  guideSeen, markGuideSeen,
  getStats, bump, rankOf
}
