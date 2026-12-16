const crypto = require('crypto')
// 同一用户重试同一请求时生成相同的商户单号。不同用户或业务使用不同编号。
function orderKey(prefix, uid, nonce) {
  return prefix + crypto.createHash('sha256').update(JSON.stringify([prefix,uid,nonce])).digest('hex').slice(0,30)
}
// 只有后端能指定模式。模拟任务与对应账本独立存放，原 users 个人资料两边共用。
function cloudStore(db, mode = 'live') {
  const tableName = name => mode === 'mock' ? name.replace(/^jh_/, 'jh_mock_') : name
  return {
    tableName,
    async profileKey(uid) {
      const r = await db.collection('users').where({ _openid: uid }).limit(1).get()
      return r.data[0] && r.data[0]._id
    },
    // 凭证只接受位于当前用户上传目录中的云文件路径。
    allowImage(url, uid) {
      return url.startsWith('cloud://') && url.split('/').slice(3).join('/').startsWith('jhProof/'+uid+'/') &&
        /^cloud:\/\/[^/]+\/jhProof\/[A-Za-z0-9_-]+\/[A-Za-z0-9]+\.jpg$/.test(url)
    },
    run(work) {
      return db.runTransaction(async raw => {
        // 暂存写集，先完成所有读取与检查，避免事务内读写穿插。
        const writes = new Map()
        const result = await work({
          async get(table,id) {
            const p = writes.get(table+'/'+id)
            if (p) return p.data
            const r = await raw.collection(tableName(table)).doc(id).get()
            return r.data || null
          },
          async put(table,id,data) {
            const body = { ...data }
            delete body._id
            writes.set(table+'/'+id,{table,id,data:body})
          }
        })
        for (const {table,id,data} of writes.values()) {
          const ref = raw.collection(tableName(table)).doc(id)
          // 个人资料这里只改性别，保留用户已有的姓名、头像和其他字段。
          if (table === 'users') await ref.update({ data: { gender: data.gender } })
          else await ref.set({data})
        }
        return result
      })
    },
    // 大厅优先展示任务时间最近的记录，个人列表和流水按最新记录在前排序。
    async find(table, filter, sort, skip) {
      const {person, future, ...q} = filter
      if (person) q.participants = db.command.all([person])
      if (future) q.at = db.command.gt(future)
      const r = await db.collection(tableName(table)).where(q).orderBy(sort,sort==='at'?'asc':'desc')
        .orderBy('id','desc').skip(skip).limit(20).get()
      return r.data
    }
  }
}
module.exports={cloudStore,orderKey}
