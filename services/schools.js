// 学校库：用于「附近学校」定位推荐、关键词搜索，以及按学校自动识别所在城市。
// 坐标是各校区的大致中心点（GCJ02），只用于就近推荐；用户也能搜索或手动输入任意校名。
const { CITIES, nearestCity } = require('./cities')

const SCHOOLS = [
  // 长安区科教园区一带
  { name: '西安明德理工学院', lat: 34.0454, lng: 108.78583 },
  { name: '西北工业大学长安校区', lat: 34.0340, lng: 108.7660 },
  { name: '西安建筑科技大学草堂校区', lat: 34.0130, lng: 108.7420 },
  { name: '西安翻译学院', lat: 34.0140, lng: 108.9440 },
  // 长安区大学城
  { name: '陕西师范大学', lat: 34.1560, lng: 108.8920 },
  { name: '西安电子科技大学', lat: 34.1215, lng: 108.8360 },
  { name: '西北大学', lat: 34.1230, lng: 108.8580 },
  { name: '西安邮电大学', lat: 34.1460, lng: 108.8830 },
  { name: '西安财经大学', lat: 34.1520, lng: 108.8790 },
  { name: '西安外国语大学', lat: 34.1600, lng: 108.8880 },
  { name: '西北政法大学', lat: 34.1540, lng: 108.8840 },
  { name: '西安培华学院', lat: 34.1420, lng: 108.8760 },
  { name: '西安欧亚学院', lat: 34.2050, lng: 108.9280 },
  { name: '西安思源学院', lat: 34.2080, lng: 108.9390 },
  // 城六区
  { name: '西安交通大学', lat: 34.2480, lng: 108.9830 },
  { name: '西北工业大学', lat: 34.2450, lng: 108.9110 },
  { name: '长安大学', lat: 34.2350, lng: 108.9550 },
  { name: '西安理工大学', lat: 34.2450, lng: 108.9840 },
  { name: '西安建筑科技大学', lat: 34.2310, lng: 108.9700 },
  { name: '西安工程大学', lat: 34.2530, lng: 108.9950 },
  { name: '西安体育学院', lat: 34.2400, lng: 108.9300 },
  { name: '西安美术学院', lat: 34.2500, lng: 108.9400 },
  { name: '西安音乐学院', lat: 34.2450, lng: 108.9450 },
  // 外围区县
  { name: '西安科技大学', lat: 34.3670, lng: 109.2170 },
  { name: '西安工业大学', lat: 34.3790, lng: 108.9470 },
  { name: '西安医学院', lat: 34.3800, lng: 108.9500 },
  { name: '陕西科技大学', lat: 34.3700, lng: 108.9200 },
  { name: '西安石油大学', lat: 34.1090, lng: 108.6050 },
  { name: '西安航空学院', lat: 34.6600, lng: 109.2300 },
  { name: '咸阳师范学院', lat: 34.3300, lng: 108.7000 }
]

// 每所学校按坐标自动匹配所在城市（CITIES 内最近的城市），供选学校时联动城市字段
SCHOOLS.forEach(s => {
  const near = nearestCity(s.lat, s.lng)
  s.city = near ? near.city : ''
})

const SCHOOL_NAMES = SCHOOLS.map(s => s.name)

// 按校名查所在城市：库内学校精确匹配，自定义校名则按校名里的城市关键词识别
function cityOfSchool(name) {
  const k = String(name || '').trim()
  if (!k) return ''
  const hit = SCHOOLS.find(s => s.name === k)
  if (hit) return hit.city
  for (const c of CITIES) {
    if (k.indexOf(c) !== -1) return c
  }
  return ''
}

// 我的学校：默认置顶，发任务时基本一键选中
const MY_SCHOOL = '西安明德理工学院'

// 常用学校：优先展示
const HOT_SCHOOLS = [
  MY_SCHOOL,
  '西北工业大学长安校区',
  '陕西师范大学',
  '西安电子科技大学',
  '西北大学',
  '西安翻译学院',
  '西安培华学院',
  '西安欧亚学院'
]

function searchSchools(keyword) {
  const k = String(keyword || '').trim().toLowerCase()
  if (!k) return SCHOOL_NAMES
  return SCHOOL_NAMES.filter(name => name.toLowerCase().indexOf(k) !== -1)
}

// 两点间球面距离（米）
function distance(lat1, lng1, lat2, lng2) {
  const R = 6371000
  const rad = d => (d * Math.PI) / 180
  const dLat = rad(lat2 - lat1)
  const dLng = rad(lng2 - lng1)
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2)
  return 2 * R * Math.asin(Math.sqrt(a))
}

// 附近最近的几个学校，带距离。
// 不再只返回一个：定位本身有误差（楼层、基站定位），把距离摆出来让用户自己判断更靠谱。
function nearbySchools(lat, lng, limit) {
  const max = limit || 3
  return SCHOOLS
    .map(s => ({ name: s.name, meters: Math.round(distance(lat, lng, s.lat, s.lng)) }))
    .sort((a, b) => a.meters - b.meters)
    .slice(0, max)
    .map(s => ({
      name: s.name,
      meters: s.meters,
      distanceText: s.meters < 1000 ? s.meters + ' 米' : (s.meters / 1000).toFixed(1) + ' 公里'
    }))
}

function nearestSchool(lat, lng) {
  const list = nearbySchools(lat, lng, 1)
  return list.length && list[0].meters <= 3000 ? list[0].name : ''
}

// 位置选择的联动规则（三个发布页共用）：
// 选学校 → 自动带上学校所在城市（覆盖原城市）；选城市 → 清掉不属于该城市的学校。
// 这样城市与学校永远对应，也不会出现「长沙 · 西安明德理工学院」。
function applyPick(current, detail) {
  const d = detail || {}
  const patch = {}
  let tip = ''
  if (d.type === 'city') {
    patch.city = d.value || ''
    const school = current.school || ''
    const schoolCity = cityOfSchool(school)
    if (school && schoolCity && schoolCity !== patch.city) {
      patch.school = ''
      tip = '已切换城市，学校已清空'
    }
  } else if (d.type === 'school') {
    patch.school = d.value || ''
    const autoCity = cityOfSchool(patch.school)
    if (autoCity) {
      if (current.city && current.city !== autoCity) tip = '已自动匹配学校所在城市：' + autoCity
      patch.city = autoCity
    } else if (!current.city) {
      tip = '未识别学校所在城市，请再选城市'
    }
  }
  const city = 'city' in patch ? patch.city : (current.city || '')
  const school = 'school' in patch ? patch.school : (current.school || '')
  patch.placeText = [city, school].filter(Boolean).join(' · ')
  return { patch, tip }
}

// 单独清空某一项：清城市时若还留着学校，城市自动补回学校所在城市
function applyClear(current, type) {
  let city = current.city || ''
  let school = current.school || ''
  if (type === 'city') {
    city = ''
    if (school) {
      const autoCity = cityOfSchool(school)
      if (autoCity) city = autoCity
    }
  } else if (type === 'school') {
    school = ''
  }
  return { city, school, placeText: [city, school].filter(Boolean).join(' · ') }
}

module.exports = {
  SCHOOLS, SCHOOL_NAMES, HOT_SCHOOLS, MY_SCHOOL, cityOfSchool,
  searchSchools, nearbySchools, nearestSchool, applyPick, applyClear
}
