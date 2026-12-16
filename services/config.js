// 任务、凭证和资料始终走原有 wx.cloud 环境。这里只声明页面预期的支付通道。
// 云函数也会独立核对模式。仅修改小程序不会开启真实收付款。
module.exports = { paymentMode: 'mock' }
