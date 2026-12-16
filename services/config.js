// 仅模拟江湖币收付和对应的付费任务。登录、聊天等仍使用 app.js 原有的云环境。
// jhWallet 已在目标环境部署并完成配置后才能关闭模拟。模拟余额不会写进云端账本。
module.exports = { local: true }
