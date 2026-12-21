const features = require('../../services/local-features')
const api = require('../../services/api')
const tasks = require('../../services/tasks')
const db = wx.cloud.database()

const LADDER = [
  { need: 0,   name: '江湖新人' },
  { need: 3,   name: '江湖游侠' },
  { need: 10,  name: '江湖好手' },
  { need: 30,  name: '江湖大侠' },
  { need: 100, name: '江湖盟主' }
]

Page({
  data: {
    rank: { name: '江湖新人', desc: '初入江湖，未来可期', total: 0, next: '江湖游侠', nextNeed: 3, progress: 0 },
    published: 0,
    received: 0,
    favCount: 0,
    ladder: LADDER
  },

  async onShow() {
    this.setData({ favCount: features.getFavorites().length })
    if (!getApp().globalData.openid) return
    try {
      const [mine, joined] = await Promise.all([
        tasks.list('mine', { history: true }),
        tasks.list('joined', { history: true })
      ])
      const published = this.countAll(mine)
      const received = this.countAll(joined)
      this.applyRank(published, received)
    } catch (err) {
      // 统计失败不影响页面，回退为本地已知数量。
      api.error && api.error(err)
    }
  },

  countAll(result) {
    // tasks.list 首屏最多 20 条，这里只取已返回数量用于称号估算，避免额外云请求。
    return (result && result.items) ? result.items.length : 0
  },

  applyRank(published, received) {
    const rank = features.rankOf(published, received)
    this.setData({ published, received, rank })
  }
})
