// 位置选择弹层：左边「城市 / 学校」两个大类，右边是该类的选项。
// 点选项只勾选不关闭，城市和学校各选一个后点底部「完成」才回发布页。
const { CITIES, HOT_CITIES, nearestCity } = require('../../services/cities')
const schoolsSvc = require('../../services/schools')
const { SCHOOL_NAMES, HOT_SCHOOLS, MY_SCHOOL, searchSchools, nearbySchools } = schoolsSvc

// 按校名识别所在城市；优先用学校库，旧版缓存没有该函数时按城市名关键词兜底
function cityOf(name) {
  if (typeof schoolsSvc.cityOfSchool === 'function') return schoolsSvc.cityOfSchool(name)
  const k = String(name || '').trim()
  if (!k) return ''
  for (const c of CITIES) {
    if (k.indexOf(c) !== -1) return c
  }
  return ''
}

Component({
  properties: {
    show: { type: Boolean, value: false },
    // 打开时停在哪个大类：city / school
    tab: { type: String, value: 'city' },
    city: { type: String, value: '' },
    school: { type: String, value: '' }
  },

  data: {
    active: 'city',
    hotCities: HOT_CITIES,
    allCities: CITIES,
    cityKeyword: '',
    cityResult: CITIES,
    // 定位结果存 { name, km }，wxml 里必须取字段，直接渲染对象会显示成 [object Object]
    locatedCity: null,
    mySchool: MY_SCHOOL,
    hotSchools: HOT_SCHOOLS,
    allSchools: SCHOOL_NAMES,
    schoolKeyword: '',
    schoolResult: SCHOOL_NAMES,
    locatedSchools: [],
    // 定位结果离得太远时给一句提醒（手机给的是模糊位置时很常见）
    locWarn: '',
    locating: false
  },

  observers: {
    'show': function (show) {
      if (!show) return
      // 每次打开都重置状态，避免上次的搜索词和定位结果残留
      this.setData({
        active: this.data.tab === 'school' ? 'school' : 'city',
        cityKeyword: '', cityResult: CITIES, locatedCity: null,
        schoolKeyword: '', schoolResult: SCHOOL_NAMES, locatedSchools: [], locWarn: '',
        locating: false
      })
    }
  },

  methods: {
    close() { this.triggerEvent('close') },
    noop() {},

    switchTab(e) {
      const tab = e.currentTarget.dataset.tab
      if (tab && tab !== this.data.active) this.setData({ active: tab })
    },

    /* 搜索 */
    onCitySearch(e) {
      const keyword = (e.detail.value || '').trim()
      this.setData({
        cityKeyword: e.detail.value,
        cityResult: keyword ? CITIES.filter(c => c.indexOf(keyword) !== -1) : CITIES
      })
    },
    clearCitySearch() { this.setData({ cityKeyword: '', cityResult: CITIES }) },

    onSchoolSearch(e) {
      this.setData({ schoolKeyword: e.detail.value, schoolResult: searchSchools(e.detail.value) })
    },
    clearSchoolSearch() { this.setData({ schoolKeyword: '', schoolResult: SCHOOL_NAMES }) },

    /* 定位 */
    locateCity() {
      if (this.data.locating) return
      this.setData({ locating: true })
      wx.getLocation({
        type: 'gcj02',
        success: (res) => {
          const near = nearestCity(res.latitude, res.longitude)
          this.setData({
            locating: false,
            locatedCity: near ? { name: near.city, km: Number(near.distanceKm) || 0 } : null
          })
          if (!near) wx.showToast({ title: '定位失败，请手动选择', icon: 'none' })
        },
        fail: () => {
          this.setData({ locating: false })
          this.askSetting('允许获取位置后会自动匹配附近的城市，也可以直接从列表里选。')
        }
      })
    },

    // 学校：一次给出最近 3 所并带距离，定位有误差也能自己判断
    locateSchool() {
      if (this.data.locating) return
      this.setData({ locating: true })
      wx.getLocation({
        type: 'gcj02',
        success: (res) => {
          const list = nearbySchools(res.latitude, res.longitude, 3)
          // 最近的一所都超过 3 公里，多半是手机给的是模糊位置，提醒用户手动选
          const far = list.length && list[0].meters > 3000
          this.setData({
            locating: false,
            locatedSchools: list,
            locWarn: far ? '定位可能不准：最近的是' + list[0].name + '，离你 ' + list[0].distanceText : ''
          })
          if (!list.length) wx.showToast({ title: '附近没有收录的学校，请搜索或手动输入', icon: 'none' })
        },
        fail: () => {
          this.setData({ locating: false })
          this.askSetting('允许获取位置后会自动匹配附近学校，也可以直接搜索。')
        }
      })
    },

    askSetting(content) {
      wx.showModal({
        title: '需要定位权限',
        content,
        confirmText: '去设置',
        cancelText: '手动选择',
        success: (r) => { if (r.confirm) wx.openSetting({}) }
      })
    },

    /* 选中 */
    onPickCity(e) { this.pick('city', e.currentTarget.dataset.value) },
    onPickSchool(e) { this.pick('school', e.currentTarget.dataset.value) },
    useLocatedCity() {
      if (!this.data.locatedCity) return
      this.pick('city', this.data.locatedCity.name)
    },
    // 定位偏了的时候，一键用自己学校
    useMySchool() { this.pick('school', this.data.mySchool) },

    // 清空已选的城市或学校：只清那一项，弹层不关，方便接着重新选
    // 清城市时若还留着学校，城市自动补回学校所在城市
    clearValue(e) {
      const type = e.currentTarget.dataset.type
      if (type !== 'city' && type !== 'school') return
      let city = this.properties.city || ''
      let school = this.properties.school || ''
      if (type === 'city') {
        city = ''
        if (school) city = cityOf(school) || ''
      } else {
        school = ''
      }
      this.triggerEvent('clear', { type, city, school })
    },

    // 搜索词不在库里时直接当校名用
    useCustomSchool() {
      const k = String(this.data.schoolKeyword || '').trim()
      if (!k) return
      if (k.length > 20) {
        wx.showToast({ title: '学校名请控制在 20 字内', icon: 'none' })
        return
      }
      this.pick('school', k)
    },

    // 点选项只是勾上，弹层不关；城市和学校可以各选一个，点底部「完成」才回发布页。
    // 联动直接算好随事件回传：选学校自动带出所在城市；改城市与已选学校不符则清空学校。
    pick(type, value) {
      const v = value || ''
      let city = this.properties.city || ''
      let school = this.properties.school || ''
      let tip = ''
      if (type === 'city') {
        city = v
        const schoolCity = cityOf(school)
        if (school && schoolCity && schoolCity !== city) {
          school = ''
          tip = '已切换城市，学校已清空'
        }
      } else if (type === 'school') {
        school = v
        const autoCity = cityOf(school)
        if (autoCity) {
          if (city && city !== autoCity) tip = '已自动匹配学校所在城市：' + autoCity
          city = autoCity
        } else {
          // 自定义校名识别不到城市时清空原城市，杜绝「西安 · 清华大学」这类错配
          city = ''
          tip = '未识别学校所在城市，请再选城市'
        }
      }
      this.triggerEvent('pick', { type, value: v, city, school, tip })
    }
  }
})
