const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

exports.main = async (event, context) => {
  const { taskId } = event
  const employerOpenid = cloud.getWXContext().OPENID

  try {
    const taskRes = await db.collection("tasks").doc(taskId).get()
    const task = taskRes.data
    if (!task) {
      return { success: false, msg: "任务不存在" }
    }
    if (task._openid !== employerOpenid) {
      return { success: false, msg: "不是任务发布人，不能确认" }
    }

    // 你的数据库金额字段：taskMoney，转数字
    const rewardMoney = Number(task.taskMoney)
    if (isNaN(rewardMoney) || rewardMoney <= 0) {
      return { success: false, msg: "任务金额异常" }
    }

    const proofRes = await db.collection("taskProof")
      .where({ taskId: taskId })
      .get()
    if (proofRes.data.length === 0) {
      return { success: false, msg: "对方还没有提交凭证" }
    }
    const proof = proofRes.data[0]
    if (proof.isConfirm === true) {
      return { success: false, msg: "已经确认完成，无需重复操作" }
    }
    const takerOpenid = proof.takerOpenid

    // 标记凭证已确认
    await db.collection("taskProof").doc(proof._id).update({
      data: {
        isConfirm: true,
        confirmTime: db.serverDate()
      }
    })

    // 余额表：沿用你原来的 openid 字段，不是 _openid
    const balanceRes = await db.collection("user_balance")
      .where({ openid: takerOpenid })
      .get()
    if (balanceRes.data.length > 0) {
      await db.collection("user_balance")
        .doc(balanceRes.data[0]._id)
        .update({
          data: {
            balance: _.inc(rewardMoney),
            updateTime: db.serverDate()
          }
        })
    } else {
      await db.collection("user_balance").add({
        data: {
          openid: takerOpenid,
          balance: rewardMoney,
          updateTime: db.serverDate()
        }
      })
    }

    // 明细：沿用 openid；taskDesc 是你的任务描述，没有 taskName
    await db.collection("balance_log").add({
      data: {
        openid: takerOpenid,
        type: "income",
        amount: rewardMoney,
        remark: `任务【${task.taskDesc}】完成报酬`,
        createTime: db.serverDate()
      }
    })

    return { success: true, msg: "确认完成成功，报酬已发放" }
  } catch (err) {
    console.error("确认任务失败：", err)
    return { success: false, msg: "确认失败" }
  }
}
