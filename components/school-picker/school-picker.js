// 学校选择弹层：定位就近学校 / 搜索学校库 / 手动输入任意校名
const { SCHOOL_NAMES, HOT_SCHOOLS, searchSchools, nearestSchool } = require('../../services/schools')

Component({
  properties: {
    show: { type: Boolean, value: false },
    value: { type: String, value: '' }   // 当前已选学校
  },

  data: {
    hot: HOT_SCHOOLS,
    all: SCHOOL_NAMES,
    keyword: '',
    result: SCHOOL_NAMES,
    locating: false,
    locatingSchool: ''
  },

  observers: {
    'show': function (show) {
      if (show) {
        this.setData({ keyword: '', result: SCHOOL_NAMES, locatingSchool: '' })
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
      this.setData({ keyword, result: searchSchools(keyword) })
    },

    clearSearch() {
      this.setData({ keyword: '', result: SCHOOL_NAMES })
    },

    // 定位：拿经纬度后在内置学校坐标表里就近匹配，不需要地图 key
    locate() {
      if (this.data.locating) return
      this.setData({ locating: true })
      wx.getLocation({
        type: 'gcj02',
        success: (res) => {
          const near = nearestSchool(res.latitude, res.longitude)
          if (near) {
            this.setData({ locatingSchool: near, locating: false })
          } else {
            this.setData({ locating: false })
            wx.showToast({ title: '附近没有收录的学校，请搜索或手动输入', icon: 'none' })
          }
        },
        fail: () => {
          this.setData({ locating: false })
          wx.showModal({
            title: '需要定位权限',
            content: '允许获取位置后会自动匹配附近学校，也可以直接搜索或手动输入。',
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
      const school = this.data.locatingSchool
      if (school) this.pick(school)
    },

    onPick(e) {
      this.pick(e.currentTarget.dataset.name)
    },

    // 手动输入：搜索词不在库里时，直接用它当学校名
    useCustom() {
      const k = String(this.data.keyword || '').trim()
      if (!k) return
      if (k.length > 20) {
        wx.showToast({ title: '学校名请控制在 20 字内', icon: 'none' })
        return
      }
      this.pick(k)
    },

    clear() {
      this.pick('')
    },

    pick(school) {
      this.triggerEvent('select', { school: school || '' })
      this.triggerEvent('close')
    }
  }
})
