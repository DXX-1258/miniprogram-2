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
  // 资料、任务和余额均以云端为准。不能在网络失败后悄悄切换到本机数据。
  const paymentMode = config.paymentMode
  let result
  try {
    const response = await wx.cloud.callFunction({
      name: 'jhWallet', data: { op, params, paymentMode, sessionUid: uid }
    })
    result = response.result
  } catch (e) {
    // 调用层失败（未部署 / 执行报错 / 超时 / 网络）时打印原始错误，便于定位
    console.error('[api.call] jhWallet op=' + op, e && (e.errMsg || e.message), e)
    const raw = String((e && (e.errMsg || e.message || e.errCode)) || '')
    if (/FUNCTIONS?_NOT_FOUND|FunctionName parameter could not be found|function not found|云函数不存在|-505005|-501000/i.test(raw)) {
      const err = new Error('jhWallet 云函数还没有部署到云端。请在微信开发者工具左侧 cloudfunctions/jhWallet 上右键 → 上传并部署：云端安装依赖，部署成功后重新编译。')
      err.code = 'CLOUD_FUNCTION_MISSING'
      throw err
    }
    throw e
  }
  if (uid !== getApp().globalData.openid) throw new Error('登录账号已变化，请刷新')
  if (!result || !result.success) throw new Error((result && result.message) || '请刷新查看最新状态')
  if (result.paymentMode !== paymentMode) throw new Error('请检查 jhWallet 云函数版本和支付模式')
  return result.data
}
function date(ms) {
  const d = new Date(ms)
  const two = v => ('0'+v).slice(-2)
  return d.getFullYear()+'-'+two(d.getMonth()+1)+'-'+two(d.getDate())+' '+two(d.getHours())+':'+two(d.getMinutes())
}
function error(e) {
  // 原始错误先打到控制台，避免兜底文案掩盖真实原因
  console.error('[api.error]', e && (e.errMsg || e.message), e)
  const raw = String((e && (e.errMsg || e.message || e.errCode)) || '')
  const message = e && (e.code === 'CLOUD_FUNCTION_MISSING' || e.business || (!e.errMsg && e.message && /[\u4e00-\u9fff]/.test(e.message)))
    ? e.message
    : '网络或服务异常（' + (raw.slice(0, 120) || '请查看云函数日志') + '），请刷新核对原记录'
  wx.showModal({title:'操作提示', content:message, showCancel:false})
}
module.exports = { call, nonce, money, parse, toast, confirm, error, date, mock:config.paymentMode === 'mock' }
