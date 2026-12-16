const {engine,validId,check,summary,ORDER}=require('./core')
const {orderKey}=require('./store')
// 连接内部账本和微信渠道。数据库事务只处理本地数据，微信网络请求放在事务外。
function payments(store, uid, channel) {
  const wallet=engine(store,uid,orderKey)
  // 支付通知可能比下单响应更早返回，写回预支付参数时不能覆盖已完成订单。
  async function remember(id,patch){
    return store.run(async tx=>{
      const o=await tx.get(ORDER,id)
      check(o && o.owner===uid,'订单不存在')
      if (o.status==='PENDING') {
        Object.assign(o,patch)
        await tx.put(ORDER,id,o)
      }
      return o
    })
  }
  async function place(o) {
    const patch=await channel.place(o)
    const current=await remember(o.id,patch)
    if(current.status!=='PENDING')return summary(current)
    if(current.kind==='recharge')return {...summary(current),pay:channel.args(current.prepay)}
    return inspect(current.id,'prompt')
  }
  // 查询、继续支付、关闭订单都从这里进入。先核对订单归属，再读取微信侧状态。
  async function inspect(id, op='query'){
    const o=await wallet.myOrder(id)
    if(o.status!=='PENDING')return summary(o)
    let state
    try { state=await channel.lookup(o) }
    catch(e) {
      if(op==='resume' && ['ORDER_NOT_EXIST','NOT_FOUND'].includes(e.channelCode)){
        // 查询不到也只允许同单号、同参数继续。提现订单超过查询期必须人工对账。
        check(Date.now()-o.now<86400000,'请联系运营核查原单，不要重新发起')
        return place(o)
      }
      throw e
    }
    // 仅在渠道确认最终成功或失败后修改余额。未知结果保留待处理状态，等待继续查单。
    if(state.status!=='PENDING')return wallet.finish(id,state.status,state.ref)
    if(op==='close'){
      check(o.kind==='recharge'&&state.state==='NOTPAY','仅可关闭尚未支付的充值单')
      await channel.close(o)
      return inspect(id)
    }
    if(op==='resume' && state.state==='NOTPAY' && o.kind==='recharge') {
      if(!o.prepay)return place(o)
      return {...summary(o),pay:channel.args(o.prepay)}
    }
    if(['resume','prompt'].includes(op) && state.state==='WAIT_USER_CONFIRM' && o.kind==='withdraw'){
      if(!o.receipt && op==='resume')return place(o)
      if(o.receipt)return {...summary(o),receipt:{mchId:channel.mch,package:o.receipt}}
    }
    return summary(o)
  }
  async function run(op,p){
    if(['query','resume','close'].includes(op))return inspect(validId(p.id),op)
    check(op==='recharge'||op==='withdraw','操作不存在')
    channel.validate(op,p.fen)
    // 先创建本地订单并完成必要冻结。已有同一单号时走原单查询，防止重复扣款。
    const {order,created}=await wallet.begin(op,p)
    return created?place(order):inspect(order.id,'resume')
  }
  return {run,inspect}
}
module.exports={payments}
