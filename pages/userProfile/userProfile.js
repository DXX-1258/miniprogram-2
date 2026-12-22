const app = getApp()
const user = require('../../services/user')

const DEFAULT_AVATAR = '/images/个人中心.png'

Page({
  data: {
    openid: '', self: false,
    profile: null, reviews: [], more: false, loading: true,
    stars: [], scoreText: ''
  },

  onLoad(options) {
    this.setData({
      openid: options.openid || (app.globalData.openid || ''),
      self: options.self === '1'
    })
    this.load()
  },

  onPullDownRefresh() { this.load(() => wx.stopPullDownRefresh()) },

  async load(done) {
    if (!this.data.openid) {
      this.setData({ loading: false })
      if (done) done()
      return
    }
    try {
      const res = await user.call('getTrust', { openid: this.data.openid, skip: 0 })
      const profile = res.profile || null
      if (profile) profile.first = String(profile.name || '侠').charAt(0)
      const score = profile && profile.trustScore
      this.setData({
        profile,
        reviews: (res.reviews || []).map(r => {
          const name = (r.reviewer && r.reviewer.name) || '江湖同道'
          return {
            ...r,
            starsArr: Array.from({ length: r.stars || 0 }, (_, i) => i + 1),
            emptyStarsArr: Array.from({ length: Math.max(0, 5 - (r.stars || 0)) }, (_, i) => i + 1),
            reviewer: { ...r.reviewer, first: String(name).charAt(0) }
          }
        }),
        more: !!res.more,
        scoreText: score === null || score === undefined ? '暂无评价' : String(score),
        loading: false
      })
      wx.setNavigationBarTitle({ title: this.data.self ? '我的信誉' : ((profile && profile.name) || '江湖名片') })
    } catch (e) {
      user.notifyError(e)
      this.setData({ loading: false })
    }
    if (done) done()
  },

  goReview() { wx.navigateTo({ url: '/pages/review/review' }) },
  goProfileEdit() { wx.navigateTo({ url: '/pages/profileEdit/profileEdit' }) },
  goVerify() { wx.navigateTo({ url: '/pages/verify/verify' }) }
})
