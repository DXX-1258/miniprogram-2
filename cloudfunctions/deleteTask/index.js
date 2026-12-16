const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

exports.main = async (event, context) => {
  const { taskId } = event
  const openid = cloud.getWXContext().OPENID

  // 查询这条任务，校验是不是本人发布
  const taskRes = await db.collection("tasks").doc(taskId).get()
  const task = taskRes.data

  if(task._openid !== openid){
    return {success:false,msg:"不是你的任务，无权删除"}
  }

  //① 删除自己发布的任务
  await db.collection("tasks").doc(taskId).remove()

  //② 级联删除所有这条任务对应的领取记录，领取人那边页面就自动消失
  await db.collection("receive_record").where({taskId:taskId}).remove()

  return {success:true}
}