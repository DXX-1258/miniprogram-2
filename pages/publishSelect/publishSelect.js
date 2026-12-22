const DECREES = [
  {
    id: 'fast',
    no: '壹',
    name: '快令',
    first: '快',
    desc: '急事跑腿 · 即刻召侠',
    img: '/images/btn_kuai.png',
    url: '/pages/publish/publish',
    theme: 'cinnabar'
  },
  {
    id: 'art',
    no: '贰',
    name: '艺令',
    first: '艺',
    desc: '才艺相助 · 各展所长',
    img: '/images/btn_yi.png',
    url: '/pages/publishArt/publishArt',
    theme: 'bamboo'
  },
  {
    id: 'shop',
    no: '叁',
    name: '商令',
    first: '商',
    desc: '商务往来 · 互利共赢',
    img: '/images/btn_shang.png',
    url: '/pages/publishBusiness/publishBusiness',
    theme: 'gold'
  }
]

Page({
  data: {
    decrees: DECREES
  },
  onDecree(e) {
    const url = e.currentTarget.dataset.url
    wx.navigateTo({ url })
  },
  // 兼容旧调用
  goFast() { wx.navigateTo({ url: '/pages/publish/publish' }) },
  goArt() { wx.navigateTo({ url: '/pages/publishArt/publishArt' }) },
  goShop() { wx.navigateTo({ url: '/pages/publishBusiness/publishBusiness' }) }
})
