const crypto = require('crypto')
// 同一用户重试同一请求时生成相同的商户单号。不同用户或业务使用不同编号。
function orderKey(prefix, uid, nonce) {
  return prefix + crypto.createHash('sha256').update(JSON.stringify([prefix,uid,nonce])).digest('hex').slice(0,30)
}
// 只有后端能指定模式。模拟任务与对应账本独立存放，原 users 个人资料两边共用。
function cloudStore(db, mode = 'live') {
  const _ = db.command
  const tableName = name => mode === 'mock' ? name.replace(/^jh_/, 'jh_mock_') : name
  return {
    tableName,
    async profileKey(uid) {
      const r = await db.collection('users').where({ _openid: uid }).limit(1).get()
      return r.data[0] && r.data[0]._id
    },
    // 发布/领取门槛直接读用户资料，不经过事务写集，避免只改性别的约定干扰。
    async profileDoc(uid) {
      const r = await db.collection('users').where({ _openid: uid }).limit(1).get()
      return r.data[0] || null
    },
    // 批量读取公开信誉信息，供任务列表和接单人列表展示。
    async usersInfo(uids) {
      const ids = Array.from(new Set((uids || []).filter(Boolean)))
      if (!ids.length) return {}
      const map = {}
      for (let i = 0; i < ids.length; i += 50) {
        const r = await db.collection('users').where({ _openid: _.in(ids.slice(i, i + 50)) }).limit(50).get()
        r.data.forEach(u => { map[u._openid] = u })
      }
      return map
    },
    // 凭证只接受位于当前用户上传目录中的云文件路径。
    allowImage(url, uid) {
      return url.startsWith('cloud://') && url.split('/').slice(3).join('/').startsWith('jhProof/'+uid+'/') &&
        /^cloud:\/\/[^/]+\/jhProof\/[A-Za-z0-9_-]+\/[A-Za-z0-9]+\.jpg$/.test(url)
    },
    // 任务配图允许发布时自己上传的 jhTask/ 目录，规则与凭证图一致
    allowTaskImage(url, uid) {
      return url.startsWith('cloud://') && url.split('/').slice(3).join('/').startsWith('jhTask/'+uid+'/') &&
        /^cloud:\/\/[^/]+\/jhTask\/[A-Za-z0-9_-]+\/[A-Za-z0-9]+\.jpg$/.test(url)
    },
    // 视频与文档：任务附件和凭证共用目录，按上传者 openid 分目录，扩展名走白名单
    allowVideo(url, uid) {
      return url.startsWith('cloud://') && url.split('/').slice(3).join('/').startsWith('jhVideo/'+uid+'/') &&
        /^cloud:\/\/[^/]+\/jhVideo\/[A-Za-z0-9_-]+\/[A-Za-z0-9]+\.(mp4|mov)$/.test(url)
    },
    allowDoc(url, uid) {
      return url.startsWith('cloud://') && url.split('/').slice(3).join('/').startsWith('jhDoc/'+uid+'/') &&
        /^cloud:\/\/[^/]+\/jhDoc\/[A-Za-z0-9_-]+\/[A-Za-z0-9]+\.(pdf|doc|docx|ppt|pptx|xls|xlsx|zip|rar|7z)$/.test(url)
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
      const _ = db.command
      const {person, future, city, taskMode, ...q} = filter
      if (person) q.participants = _.all([person])
      if (future) q.at = _.gt(future)
      // 线上/线下筛选兼容历史数据：没有 taskMode 字段的记录按线下处理。
      const online = { taskMode: 'online' }
      const offline = { taskMode: _.neq('online') }
      let where = q
      if (taskMode === 'online') {
        where = { ...q, ...online }
      } else if (taskMode === 'offline') {
        where = { ...q, ...offline }
        if (city) where.city = city
      } else if (city) {
        // “全部 + 指定城市”：该城市的线下任务 + 所有线上任务（线上全国可见）。
        where = _.or([ { ...q, ...offline, city }, { ...q, ...online } ])
      }
      const r = await db.collection(tableName(table)).where(where).orderBy(sort,sort==='at'?'asc':'desc')
        .orderBy('id','desc').skip(skip).limit(20).get()
      return r.data
    }
  }
}
module.exports={cloudStore,orderKey}
