/**
 * 订阅消息模板配置 —— 全项目只需要改这个文件。
 *
 * 一、模板 ID 从哪来
 *   微信公众平台 mp.weixin.qq.com → 功能 → 订阅消息 → 公共模板库选用 → 我的模板 → 详情
 *   详情里那串 30 多位字母数字就是模板 ID，复制到下面 tmplId 里。
 *   没填（或者填的不是真实 ID）时会自动跳过通知，不影响任何业务功能。
 *
 * 二、四个事件分别通知谁
 *   taken     有人领取了我的任务        → 通知发布者（发布任务时订阅）
 *   proof     接单人提交了凭证，待验收  → 通知发布者（发布任务时订阅）
 *   settled   验收通过，报酬已到账      → 通知接单人（领取任务时订阅）
 *   rejected  凭证被退回，需要重新提交  → 通知接单人（领取任务时订阅）
 *
 * 三、fields 是「模板关键词 → 语义字段」
 *   模板详情里显示成 thing1 / phrase2 / time3 / amount4 这样。
 *   左边写模板上的关键词名，右边写：title / status / time / amount / remark
 *     title  任务内容（≤20 字）
 *     status 状态短语（≤5 字）
 *     time   任务时间
 *     amount 单人报酬（元）
 *     remark 补充说明（≤20 字）
 *   编号必须和模板完全一致，写错会发送失败。
 */

// developer = 开发/体验版可收到；trial = 体验版；formal = 正式版（上线前改成 formal）
const MINIPROGRAM_STATE = 'developer'

const EVENTS = {
  taken: {
    tmplId: '',
    page: 'pages/ongoing/ongoing',
    fields: { thing1: 'title', phrase2: 'status', thing3: 'remark' }
  },
  proof: {
    tmplId: '',
    page: 'pages/ongoing/ongoing',
    fields: { thing1: 'title', phrase2: 'status', thing3: 'remark' }
  },
  settled: {
    tmplId: '',
    page: 'pages/ongoing/ongoing',
    fields: { thing1: 'title', amount2: 'amount', phrase3: 'status', thing4: 'remark' }
  },
  rejected: {
    tmplId: '',
    page: 'pages/ongoing/ongoing',
    fields: { thing1: 'title', phrase2: 'status', thing3: 'remark' }
  }
}

module.exports = { EVENTS, MINIPROGRAM_STATE }
