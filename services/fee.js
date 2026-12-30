// 平台收费口径，与 cloudfunctions/jhWallet/core.js 的 feeOf 保持一致。
// 服务费只向雇主收，侠客 0 抽成；加急费任务完成时 50% 均分给已结算侠客、50% 归平台。
const RULE_TEXT = {
  fast: '报酬 20%，封顶 10 元',
  art: '报酬 10%，封顶 20 元',
  business: '≤50 元收 3 元；50~200 元 10%；>200 元封顶 30 元'
}
const LABEL = { fast: '快令', art: '艺令', business: '商令' }

function feeOf(category, rewardFen) {
  if (!['fast','art','business'].includes(category) || !Number.isSafeInteger(rewardFen) || rewardFen <= 0) return 0
  let fee
  if (category === 'fast') fee = Math.round(rewardFen * 0.2)
  else if (category === 'art') fee = Math.round(rewardFen * 0.1)
  else if (rewardFen <= 5000) fee = 300
  else fee = Math.round(rewardFen * 0.1)
  const cap = category === 'fast' ? 1000 : category === 'art' ? 2000 : 3000
  return Math.min(fee, cap)
}

function fmt(fen) {
  const s = (Math.max(0, fen) / 100).toFixed(2)
  return s.slice(-3) === '.00' ? s.slice(0, -3) : s
}
function summary(category, rewardFen, urgentFen = 0) {
  const feeFen = feeOf(category, rewardFen)
  const u = Math.max(0, Number(urgentFen) || 0)
  return {
    rewardFen, urgentFen: u, feeFen,
    payFen: rewardFen + u + feeFen,
    rewardText: fmt(rewardFen), urgentText: fmt(u), feeAmountText: fmt(feeFen), payText: fmt(rewardFen + u + feeFen),
    ruleText: RULE_TEXT[category] || '',
    urgentRuleText: '加急费 50% 均分给接单侠客、50% 归平台',
    feeText: '平台服务费 · ' + (LABEL[category] || '') + ' ' + (RULE_TEXT[category] || '')
  }
}
module.exports = { feeOf, summary, RULE_TEXT, LABEL }
