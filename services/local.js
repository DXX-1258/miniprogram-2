// 仅供 Node 自动测试。小程序的页面不再引用该文件，微信登录后的数据一律从云端读取。
// 此模块只保存虚拟数据，不包含商户 API，也没有通往真实账本的写入路径。
const { engine, check, summary } = require('./core')
// 模拟账本沿用已登录用户的 openid，和早期演示账号的数据分开存放。
const KEY = 'jh_payment_preview_v1'
const copy = o => JSON.parse(JSON.stringify(o))
// 把同一设备上的操作排队，每次只改数据副本。业务检查全部通过才写回，失败时丢弃本次变更。
function createStore(read, write) {
  let tail = Promise.resolve()
  return {
    allowImage: s => /^(wxfile:|https?:\/\/(tmp|usr)\/|file:|\/)/.test(s),
    run(work) {
      const job = tail.then(async () => {
        const db = copy(read() || {})
        let dirty = false
        const result = await work({
          get: async (table, key) => db[table] && Object.prototype.hasOwnProperty.call(db[table],key)
            ? copy(db[table][key]) : null,
          put: async (table, key, row) => {
            if (!db[table]) db[table] = {}
            db[table][key] = copy(row)
            dirty = true
          }
        })
        if (dirty) write(db)
        return result
      })
      tail = job.catch(() => {})
      return job
    },
    async find(table, filter, sort, skip) {
      await tail
      const rows = Object.values((read() || {})[table] || {})
      return rows.filter(row => Object.keys(filter).every(k => {
        if (k === 'person') return row.participants.includes(filter[k])
        if (k === 'future') return row.at > filter[k]
        return row[k] === filter[k]
      })).sort((a,b) => (sort === 'at' ? a.at-b.at : b[sort]-a[sort]) || b.id.localeCompare(a.id))
        .slice(skip, skip + 20)
    }
  }
}
const disk = createStore(() => wx.getStorageSync(KEY), db => wx.setStorageSync(KEY,db))
const id = (prefix, user, nonce) => prefix + user + nonce
// 这里模拟云函数入口。simulate 仅供本机测试成功与失败，正式云函数不提供这个操作。
async function request(uid, op, p, store = disk) {
  if (store === disk) check(uid && uid === getApp().globalData.openid, '请先登录')
  const api = engine(store, uid, id)
  if (op === 'recharge' || op === 'withdraw') return summary((await api.begin(op,p)).order)
  if (op === 'simulate') return api.finish(p.id, p.success ? 'SUCCESS' : 'FAILED', 'local')
  if (op === 'query') return summary(await api.myOrder(p.id))
  return api.act(op, p)
}
module.exports = { request, createStore, KEY }
