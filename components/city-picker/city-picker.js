const { CITIES, HOT_CITIES, nearestCity, searchCities } = require('../../services/cities')

Component({
  properties: {
    show: { type: Boolean, value: false },
    value: { type: String, value: '' },       // 当前选中的城市
    clearable: { type: Boolean, value: false }, // 为 true 时显示「全国/不限」选项（用于筛选场景）
    clearLabel: { type: String, value: '全国' }
  },

  data: {
    hot: HOT_CITIES,
    all: CITIES,
    keyword: '',
    result: CITIES,
    locating: false,
    locatingCity: ''
  },

  observers: {
    'show': function (show) {
      if (show) {
        this.setData({ keyword: '', result: CITIES, locatingCity: '' })
      }
    }
  },

  methods: {
    close() {
      this.triggerEvent('close')
    },
    noop() {},

    onSearch(e) {
      const keyword = e.detail.value
      this.setData({ keyword, result: searchCities(keyword) })
    },

    clearSearch() {
      this.setData({ keyword: '', result: CITIES })
    },

    // 定位当前城市：拿经纬度后用内置坐标表就近匹配，无需地图 key
    locate() {
      if (this.data.locating) return
      this.setData({ locating: true })
      wx.getLocation({
        type: 'gcj02',
        success: (res) => {
          const near = nearestCity(res.latitude, res.longitude)
          if (near) {
            this.setData({ locatingCity: near.city, locating: false })
          } else {
            this.setData({ locating: false })
            wx.showToast({ title: '定位失败，请手动选择', icon: 'none' })
          }
        },
        fail: () => {
          this.setData({ locating: false })
          wx.showModal({
            title: '需要定位权限',
            content: '请在小程序设置中允许获取位置，或直接从下方选择城市。',
            confirmText: '去设置',
            cancelText: '手动选择',
            success: (r) => {
              if (r.confirm) wx.openSetting({})
            }
          })
        }
      })
    },

    useLocated() {
      const city = this.data.locatingCity
      if (city) this.pick(city)
    },

    onPick(e) {
      this.pick(e.currentTarget.dataset.city)
    },

    pick(city) {
      this.triggerEvent('select', { city: city || '' })
      this.triggerEvent('close')
    },

    clear() {
      this.pick('')
    }
  }
})
