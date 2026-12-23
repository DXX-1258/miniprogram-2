// 学校库：用于「附近学校」定位推荐和关键词搜索。
// 坐标只要大致准确即可，作用是就近匹配，用户也能直接搜索或手动输入任意校名。

const SCHOOLS = [
  { name: '西安明德理工学院', lat: 34.1069, lng: 108.8769 },
  { name: '西安交通大学', lat: 34.2466, lng: 108.9837 },
  { name: '西北工业大学', lat: 34.2453, lng: 108.9110 },
  { name: '西北大学', lat: 34.1245, lng: 108.8583 },
  { name: '西安电子科技大学', lat: 34.1247, lng: 108.8390 },
  { name: '陕西师范大学', lat: 34.1556, lng: 108.8917 },
  { name: '长安大学', lat: 34.2352, lng: 108.9547 },
  { name: '西安理工大学', lat: 34.2456, lng: 108.9840 },
  { name: '西安建筑科技大学', lat: 34.2311, lng: 108.9705 },
  { name: '西安科技大学', lat: 34.3667, lng: 109.2167 },
  { name: '西安石油大学', lat: 34.1086, lng: 108.6047 },
  { name: '西安工业大学', lat: 34.3794, lng: 108.9470 },
  { name: '西安工程大学', lat: 34.2530, lng: 108.9950 },
  { name: '西安邮电大学', lat: 34.1466, lng: 108.8833 },
  { name: '西安财经大学', lat: 34.1500, lng: 108.8800 },
  { name: '西安外国语大学', lat: 34.1600, lng: 108.8900 },
  { name: '西北政法大学', lat: 34.1550, lng: 108.8850 },
  { name: '西安体育学院', lat: 34.2400, lng: 108.9300 },
  { name: '西安美术学院', lat: 34.2500, lng: 108.9400 },
  { name: '西安音乐学院', lat: 34.2450, lng: 108.9450 },
  { name: '西安医学院', lat: 34.3800, lng: 108.9500 },
  { name: '西安培华学院', lat: 34.1400, lng: 108.8900 },
  { name: '西安翻译学院', lat: 34.0300, lng: 108.9300 },
  { name: '西安欧亚学院', lat: 34.1900, lng: 108.9200 },
  { name: '西安思源学院', lat: 34.2100, lng: 108.9300 },
  { name: '陕西科技大学', lat: 34.3700, lng: 108.9200 },
  { name: '西安航空学院', lat: 34.6600, lng: 109.2300 },
  { name: '咸阳师范学院', lat: 34.3300, lng: 108.7000 }
]

const SCHOOL_NAMES = SCHOOLS.map(s => s.name)

// 常用学校：优先展示，用户所在学校排第一
const HOT_SCHOOLS = [
  '西安明德理工学院',
  '西安交通大学',
  '西北工业大学',
  '西北大学',
  '西安电子科技大学',
  '陕西师范大学',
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

// 就近匹配学校，超过 30 公里认为附近没有可推荐学校
function nearestSchool(lat, lng) {
  let best = ''
  let min = Infinity
  SCHOOLS.forEach(s => {
    const d = distance(lat, lng, s.lat, s.lng)
    if (d < min) { min = d; best = s.name }
  })
  return min <= 30000 ? best : ''
}

module.exports = { SCHOOLS, SCHOOL_NAMES, HOT_SCHOOLS, searchSchools, nearestSchool }
