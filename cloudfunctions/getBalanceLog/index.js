const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event, context) => {
  const { openid } = event
  if (!openid) {
    return { success: false, msg: "缺少 openid" }
  }
  try {
    // 用 _openid，和你原来代码保持一致
    const res = await db.collection("balance_log")
      .where({ openid: openid })
      .orderBy("createTime", "desc")
      .get()
    return {
      success: true,
      list: res.data
    }
  } catch (err) {
    console.error("余额明细查询异常：", err)
    return { success: false, msg: "查询失败" }
  }
}
