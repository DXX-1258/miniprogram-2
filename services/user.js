// 用户资料 / 证件 / 信誉相关的统一入口
// 与 jhWallet 分开：这里的读写由 jhUser 云函数按微信身份完成。
const api = require('./api')

const DEPLOY_TIP = 'jhUser 云函数还没有部署到云端。请在微信开发者工具左侧 cloudfunctions/jhUser 上右键 → 上传并部署：云端安装依赖，部署成功后重新编译小程序。'

function isFunctionMissing(e) {
  const text = String((e && (e.errMsg || e.message || e.errCode)) || '')
  return /FUNCTIONS?_NOT_FOUND|FunctionName parameter could not be found|-505005|-501000|云函数不存在|function not found/i.test(text)
}

function missingError() {
  const e = new Error(DEPLOY_TIP)
  e.code = 'CLOUD_FUNCTION_MISSING'
  return e
}

// 统一错误提示：云函数未部署时用弹窗给出明确步骤，其余用轻提示。
function notifyError(e) {
  if (e && e.code === 'CLOUD_FUNCTION_MISSING') {
    wx.showModal({ title: '云函数未部署', content: e.message, showCancel: false, confirmText: '知道了' })
    return true
  }
  wx.showToast({ title: (e && e.message) || '操作失败', icon: 'none' })
  return false
}

async function call(op, params = {}) {
  const uid = getApp().globalData.openid
  if (!uid) throw new Error('请先登录')
  let result
  try {
    const res = await wx.cloud.callFunction({
      name: 'jhUser',
      data: { op, params, sessionUid: uid }
    })
    result = res.result
  } catch (e) {
    if (isFunctionMissing(e)) throw missingError()
    throw e
  }
  if (uid !== getApp().globalData.openid) throw new Error('登录账号已变化，请刷新')
  if (!result || !result.success) throw new Error((result && result.message) || '操作失败，请重试')
  return result.data
}

// 发布 / 领取前的统一门槛：资料完整 + 证件审核通过 + 信誉分不低于 60
// 返回 true 表示可以继续；否则已经给出弹窗并引导到对应页面。
async function ensureEligible() {
  let me
  try {
    me = await call('getMine')
  } catch (e) {
    notifyError(e)
    return false
  }
  const go = url => wx.navigateTo({ url, fail: () => {} })
  if (!me.profileComplete) {
    wx.showModal({
      title: '请先完善个人信息',
      content: '发布和领取任务需要先填写昵称、头像、手机号和性别，方便双方核实身份。',
      confirmText: '去完善',
      success: r => { if (r.confirm) go('/pages/profileEdit/profileEdit') }
    })
    return false
  }
  if (!me.verified) {
    const content = me.verifyStatus === 'PENDING'
      ? '证件已提交，正在人工审核。审核通过后即可发布或领取任务。'
      : me.verifyStatus === 'REJECTED'
        ? '证件审核未通过：' + (me.verifyNote || '请重新上传清晰照片') + '。请重新提交。'
        : '为防止接单跑路和诈骗，请上传身份证或学生证照片，审核通过后再发布或领取任务。'
    wx.showModal({
      title: '请先完成身份认证',
      content,
      confirmText: me.verifyStatus === 'PENDING' ? '知道了' : '去认证',
      success: r => { if (r.confirm && me.verifyStatus !== 'PENDING') go('/pages/verify/verify') }
    })
    return false
  }
  if (me.trustScore !== null && me.trustScore < 60) {
    wx.showModal({
      title: '信誉分不足',
      content: '当前信誉分 ' + me.trustScore + ' 分，低于 60 分暂不能发布或领取任务。请联系客服申诉或查看评价记录。',
      confirmText: '查看信誉',
      success: r => {
        if (r.confirm) {
          const openid = getApp().globalData.openid
          go('/pages/userProfile/userProfile?openid=' + encodeURIComponent(openid) + '&self=1')
        }
      }
    })
    return false
  }
  return true
}

module.exports = { call, ensureEligible, notifyError, isFunctionMissing }
