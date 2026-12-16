const cloud=require('wx-server-sdk')
cloud.init({env:cloud.DYNAMIC_CURRENT_ENV})
const {engine,ORDER,validId,check}=require('./core')
const {orderKey,cloudStore}=require('./store')
const {payments}=require('./service')
const {credentials,provider,notification}=require('./wechat')
const db=cloud.database({throwOnNotFound:false}), store=cloudStore(db)
// 小程序通过 wx.cloud.callFunction 调用 jhWallet，data.op 决定业务分支。仅允许下面列出的操作。
const business=['getProfile','saveProfile','wallet','list','orders','ledger','publish','take','proof','reject','giveUp','cancel','settle','settleOne']
const payment=['recharge','withdraw','query','resume','close']
// 微信支付 HTTPS 通知入口。验签后取商户订单号，再主动向微信查单确认结果。
async function callback(event) {
  try {
    const c=credentials()
    const id=validId(notification(c,event))
    const order=await store.run(tx=>tx.get(ORDER,id))
    if(!order)throw new Error('No matching order')
    const result=await payments(store,order.owner,provider(c)).inspect(id)
    if(result.status==='PENDING')throw new Error('Rechecking')
    return {statusCode:204,body:''}
  } catch(e) {
    return {statusCode:500,body:JSON.stringify({code:'FAIL',message:'Not confirmed'})}
  }
}
// 定时检查长时间未确认的订单，优先查询最久没有检查过的订单。这里只查原单，不创建新交易。
async function reconcile(){
  if(!process.env.JH_MCHID)return
  const channel=provider(credentials())
  const {data}=await db.collection(ORDER).where({status:'PENDING'}).orderBy('lastChecked','asc').limit(8).get()
  for (const o of data) {
    await db.collection(ORDER).doc(o.id).update({data:{lastChecked:Date.now()}})
    try{await payments(store,o.owner,channel).inspect(o.id)}
    catch(e){console.error('Reconcile pending',o.id)}
  }
}
exports.main=async event=>{
  // 云端从微信调用上下文识别操作者。请求参数里的用户编号不能代替登录身份。
  const {OPENID:uid,APPID:app}=cloud.getWXContext()
  if(event.headers && event.body)return callback(event)
  try{
    if(!uid && event.Type==='Timer' && event.TriggerName==='jhReconcile')return await reconcile()
    check(uid && app && process.env.JH_APPID===app,'请先配置小程序身份并登录')
    const {op,params={}}=event
    // 资料、任务和内部账本交给 core.js，涉及外部支付的操作交给 service.js。
    if(business.includes(op)){
      return {success:true,data:await engine(store,uid,orderKey).act(op,params)}
    }
    check(payment.includes(op),'操作不存在')
    const data=await payments(store,uid,provider(credentials())).run(op,params)
    return {success:true,data}
  }catch(e){
    if(!e.business)console.error('Wallet service error',e.channelCode||e.errCode||'CHECK_LOGS')
    return {success:false,message:e.business?e.message:'结果待核实，请刷新查看原单，勿重复操作'}
  }
}
