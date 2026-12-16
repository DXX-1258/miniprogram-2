const api = require('./api')
// 始终查原单，支付页面的回调不能改变钱包余额。
async function follow(order) {
  if (order.status !== 'PENDING') return order
  // 充值拉起付款页，提现拉起确认收款页。无论用户完成还是取消，关闭界面后都按原单号查询。
  if (order.pay) {
    await new Promise(resolve => wx.requestPayment({ ...order.pay, complete: resolve }))
  } else if (order.receipt) {
    if (!wx.canIUse('requestMerchantTransfer')) throw new Error('请更新微信，回到原单继续确认收款')
    await new Promise(resolve => wx.requestMerchantTransfer({
      mchId: order.receipt.mchId, appId: wx.getAccountInfoSync().miniProgram.appId,
      package: order.receipt.package, success: resolve, fail: resolve
    }))
  } else return order
  return api.call('query', {id:order.id})
}
module.exports = { follow }
