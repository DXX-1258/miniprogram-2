/**
 * 订阅消息模板配置 —— 全项目只需要改这个文件。
 *
 * 一、已配置的两个「一次性订阅」模板（微信公众平台 → 我的模板 → 详情）
 *   模板一 · 订单进度提醒（场景：任务领取及凭证验收提醒）
 *     ID: wQL5PxFUtlhIKNIQGB_ON7KGbIlpBiWJui3XQFqcbU
 *     字段: thing3(进度节点) / thing71(任务类型) / thing18(审核状态) / thing9(温馨提示)
 *   模板二 · 订单进度提醒（场景：任务报酬到账提醒）
 *     ID: wQL5PxFUtlhIKNIQGB_ON2qutGzoLAqvLyL8zPDQEc
 *     字段: thing10(进度内容) / amount24(订单金额) / amount43(结算金额) / phrase13(订单状态) / thing9(温馨提示)
 *
 * 二、七个事件分别通知谁
 *   taken        有人领取了我的任务        → 通知发布者（发布任务时订阅）
 *   proof        接单人提交了凭证，待验收  → 通知发布者（发布任务时订阅）
 *   remind       交凭证满30分钟仍未验收    → 通知发布者（发布任务时订阅，复用模板一）
 *   escalated    满1小时转人工客服介入     → 通知接单人（领取/交凭证时订阅，复用模板一）
 *   settled      验收通过，报酬已到账      → 通知接单人（领取任务时订阅）
 *   adminSettled 平台人工验收通过          → 通知接单人（领取任务时订阅，复用模板二）
 *   rejected     凭证被退回，需要重新提交  → 通知接单人（领取任务时订阅，复用模板一）
 *   verifyPass   身份认证审核通过          → 通知提交认证的本人（提交认证时订阅，复用模板一）
 *   verifyReject 身份认证审核驳回          → 通知提交认证的本人（提交认证时订阅，复用模板一）
 *
 * 三、fields 是「模板关键词 → 语义字段」
 *   左边写模板详情里的关键词编号，右边写：title / status / time / amount / remark
 *     title  任务内容（≤20 字）
 *     status 状态短语（≤5 字）
 *     time   任务时间
 *     amount 单人报酬（元，纯数字两位小数）
 *     remark 补充说明（≤20 字）
 *   同一模板被多个事件复用时，额度按模板 ID 记账，不会重复扣订阅次数。
 */
// developer = 开发/体验版可收到；trial = 体验版；formal = 正式版（上线前改成 formal）
const MINIPROGRAM_STATE = 'developer'

const TMPL_PROGRESS = 'wQL5PxFUtlhIKNIQGB_ON7KGbIlpBiWJui3XQFqcbU'
const TMPL_SETTLED = 'wQL5PxFUtlhIKNIQGB_ON2qutGzoLAqvLyL8zPDQEc'

// 模板一字段：进度节点 / 任务类型 / 审核状态 / 温馨提示（4 个字段都要给值，否则微信拒发）
const PROGRESS_FIELDS = {
  thing3: 'status',
  thing71: 'title',
  thing18: 'status',
  thing9: 'remark'
}

// 模板二字段：进度内容 / 订单金额 / 结算金额 / 订单状态 / 温馨提示
const SETTLED_FIELDS = {
  thing10: 'title',
  amount24: 'amount',
  amount43: 'amount',
  phrase13: 'status',
  thing9: 'remark'
}

const EVENTS = {
  taken: {
    tmplId: TMPL_PROGRESS,
    page: 'pages/ongoing/ongoing',
    fields: PROGRESS_FIELDS
  },
  proof: {
    tmplId: TMPL_PROGRESS,
    page: 'pages/taskPublishedList/taskPublishedList',
    fields: PROGRESS_FIELDS
  },
  remind: {
    tmplId: TMPL_PROGRESS,
    page: 'pages/taskPublishedList/taskPublishedList',
    fields: PROGRESS_FIELDS
  },
  escalated: {
    tmplId: TMPL_PROGRESS,
    page: 'pages/ongoing/ongoing',
    fields: PROGRESS_FIELDS
  },
  rejected: {
    tmplId: TMPL_PROGRESS,
    page: 'pages/ongoing/ongoing',
    fields: PROGRESS_FIELDS
  },
  settled: {
    tmplId: TMPL_SETTLED,
    page: 'pages/ongoing/ongoing',
    fields: SETTLED_FIELDS
  },
  adminSettled: {
    tmplId: TMPL_SETTLED,
    page: 'pages/ongoing/ongoing',
    fields: SETTLED_FIELDS
  },
  verifyPass: {
    tmplId: TMPL_PROGRESS,
    page: 'pages/verify/verify',
    fields: PROGRESS_FIELDS
  },
  verifyReject: {
    tmplId: TMPL_PROGRESS,
    page: 'pages/verify/verify',
    fields: PROGRESS_FIELDS
  }
}

module.exports = { EVENTS, MINIPROGRAM_STATE }
