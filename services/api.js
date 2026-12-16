const config = require('./config')
const { money, parse } = require('./core')
// 生成一次操作的请求编号。支付或发布重试时，页面需要继续使用首次生成的编号。
function nonce() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2,12) + Math.random().toString(36).slice(2,10)
}
function toast(title) { wx.showToast({ title, icon: 'none', duration: 2600 }) }
function confirm(title, content) {
  return new Promise(resolve => wx.showModal({title, content, success: r => resolve(r.confirm), fail: () => resolve(false)}))
}
// 页面统一调用 call(操作名, 参数)。例如 call("list", ...) 查任务，call("wallet") 查余额。
async function call(op, params = {}) {
  const uid = getApp().globalData.openid
  if (!uid) throw new Error('请先登录')
  if (config.local) return require('./local').request(uid, op, params)
  // name 是部署的云函数目录名。op 对应 cloudfunctions/jhWallet/index.js 中的操作分支。
  const { result } = await wx.cloud.callFunction({name:'jhWallet',data:{ op, params }})
  if (!result || !result.success) throw new Error((result && result.message) || '请刷新查看最新状态')
  return result.data
}
function date(ms) {
  const d = new Date(ms)
  const two = v => ('0'+v).slice(-2)
  return d.getFullYear()+'-'+two(d.getMonth()+1)+'-'+two(d.getDate())+' '+two(d.getHours())+':'+two(d.getMinutes())
}
function error(e) {
  const message = e && (e.business || (!e.errMsg && e.message && /[\u4e00-\u9fff]/.test(e.message))) ? e.message :
    '网络或服务异常，请刷新核对原记录'
  wx.showModal({title:'操作提示', content:message, showCancel:false})
}
module.exports = { call, nonce, money, parse, toast, confirm, error, date, local:config.local }
