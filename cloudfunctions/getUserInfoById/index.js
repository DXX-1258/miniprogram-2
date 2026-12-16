const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event) => {
  const { openid } = event
  if (!openid) return { success: false, msg: '缺少openid' }
  try {
    const res = await db.collection('users').where({ _openid: openid }).get()
    return { success: true, data: res.data[0] || null }
  } catch (err) {
    console.error(err)
    return { success: false, msg: '查询失败' }
  }
}
