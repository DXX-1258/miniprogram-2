// 旧入口已停用。任务验收改由 jhWallet 的 settleOne 或 settle 完成，同时扣除发布者冻结款并增加接单人收入。
exports.main = async () => ({success:false, msg:'旧版入口已停用，请更新小程序并使用 jhWallet'})
