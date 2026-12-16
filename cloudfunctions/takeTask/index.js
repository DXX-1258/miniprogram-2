// cloudfunctions/takeTask/index.js
const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event, context) => {
  const { taskId } = event
  const openid = cloud.getWXContext().OPENID

  try {
    // 第一步：先查询这条任务是否存在、是否已经被领取
    const taskRes = await db.collection("tasks").doc(taskId).get()
    const taskInfo = taskRes.data

    if (!taskInfo) {
      return { success: false, msg: "任务不存在" }
    }
    if (taskInfo.isTaken === true) {
      return { success: false, msg: "任务已经被别人领走了" }
    }

    // 第二步：更新任务，标记为已领取 isTaken:true
    await db.collection("tasks").doc(taskId).update({
      data: {
        isTaken: true
      }
    })

    // 第三步：新增领取记录到 receive_record
    await db.collection("receive_record").add({
      data: {
        receiveOpenid: openid,
        taskId: taskId,
        createTime: db.serverDate()
      }
    })

    return { success: true, msg: "领取成功" }
  } catch (err) {
    console.error("领取任务云函数报错：", err)
    return { success: false, msg: "领取失败" }
  }
}
