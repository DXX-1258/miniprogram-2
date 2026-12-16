const cloud = require('wx-server-sdk')
cloud.init()
const db = cloud.database()
exports.main = async (event, context) => {
  const { taskId, type } = event
  const { OPENID } = cloud.getWXContext()

  // 删除发布的任务
  if(type === 'deletePublish'){
    const taskRes = await db.collection('tasks').doc(taskId).get()
    if(taskRes.data._openid !== OPENID){
      return {success:false, msg:"不是你发布的任务，不能删除"}
    }
    const receiveRes = await db.collection('receive_record').where({taskId}).get()
    if(receiveRes.data.length > 0){
      return {success:false, msg:"任务已经被领取，无法删除"}
    }
    await db.collection('tasks').doc(taskId).remove()
    return {success:true, msg:"删除成功"}
  }

  // 原来的：领取人放弃任务逻辑
  if(type === 'giveUp'){
    const receiveRes = await db.collection("receive_record").where({taskId, taker:OPENID}).get()
    if(receiveRes.data.length === 0){
      return {success:false, msg:"不是你领取的任务，无法放弃"}
    }
    await db.collection("receive_record").where({taskId, taker:OPENID}).remove()
    await db.collection("tasks").doc(taskId).update({data:{isTaken:false}})
    return {success:true, msg:"放弃成功"}
  }
  return {success:false, msg:"参数错误"}
}
