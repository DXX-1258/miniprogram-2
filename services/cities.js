// 城市数据与定位。线下任务按城市筛选，线上任务全国可见。
// 发布页、任务大厅、城市选择组件共用。

const CITIES = [
  '北京', '上海', '广州', '深圳', '杭州', '南京', '成都', '武汉',
  '西安', '重庆', '天津', '苏州', '长沙', '郑州', '青岛', '沈阳',
  '大连', '厦门', '福州', '合肥', '济南', '昆明', '无锡', '佛山',
  '东莞', '宁波', '南昌', '常州', '石家庄', '太原', '哈尔滨', '长春',
  '贵阳', '南宁', '珠海', '中山', '惠州', '温州', '嘉兴', '兰州',
  '海口', '桂林', '徐州', '扬州', '呼和浩特', '乌鲁木齐', '银川', '西宁',
  '秦皇岛', '保定', '烟台', '泉州', '洛阳', '芜湖', '宜昌', '镇江',
  '南通', '湛江', '汕头'
]

// 热门城市：置顶一键选择，覆盖大多数用户
const HOT_CITIES = [
  '北京', '上海', '广州', '深圳', '杭州', '成都', '武汉', '西安', '重庆', '南京', '苏州', '长沙'
]

// 各城市中心经纬度（GCJ-02 近似值），用于定位后就近匹配城市，无需地图 key。
const CITY_COORDS = {
  '北京': [39.90, 116.41], '上海': [31.23, 121.47], '广州': [23.13, 113.26],
  '深圳': [22.54, 114.06], '杭州': [30.27, 120.15], '南京': [32.06, 118.80],
  '成都': [30.57, 104.07], '武汉': [30.59, 114.30], '西安': [34.34, 108.94],
  '重庆': [29.56, 106.55], '天津': [39.08, 117.20], '苏州': [31.30, 120.58],
  '长沙': [28.23, 112.94], '郑州': [34.75, 113.62], '青岛': [36.07, 120.38],
  '沈阳': [41.80, 123.43], '大连': [38.91, 121.62], '厦门': [24.48, 118.09],
  '福州': [26.07, 119.30], '合肥': [31.82, 117.23], '济南': [36.65, 117.12],
  '昆明': [25.04, 102.71], '无锡': [31.49, 120.31], '佛山': [23.02, 113.12],
  '东莞': [23.02, 113.75], '宁波': [29.87, 121.55], '南昌': [28.68, 115.86],
  '常州': [31.81, 119.97], '石家庄': [38.04, 114.51], '太原': [37.87, 112.55],
  '哈尔滨': [45.80, 126.53], '长春': [43.82, 125.32], '贵阳': [26.65, 106.63],
  '南宁': [22.82, 108.32], '珠海': [22.27, 113.58], '中山': [22.52, 113.39],
  '惠州': [23.11, 114.42], '温州': [28.00, 120.70], '嘉兴': [30.75, 120.76],
  '兰州': [36.06, 103.83],
  '海口': [20.04, 110.2],
  '桂林': [25.27, 110.29],
  '徐州': [34.26, 117.18],
  '扬州': [32.39, 119.41],
  '呼和浩特': [40.84, 111.75],
  '乌鲁木齐': [43.83, 87.62],
  '银川': [38.49, 106.23],
  '西宁': [36.62, 101.78],
  '秦皇岛': [39.94, 119.6],
  '保定': [38.87, 115.46],
  '烟台': [37.46, 121.45],
  '泉州': [24.87, 118.68],
  '洛阳': [34.62, 112.45],
  '芜湖': [31.33, 118.38],
  '宜昌': [30.7, 111.29],
  '镇江': [32.19, 119.43],
  '南通': [31.98, 120.89],
  '湛江': [21.27, 110.36],
  '汕头': [23.35, 116.68],
}

// 球面距离（公里）：定位后找到最近的城市
function distanceKm(lat1, lng1, lat2, lng2) {
  const r = 6371
  const dLat = (lat2 - lat1) * Math.PI / 180
  const dLng = (lng2 - lng1) * Math.PI / 180
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2
  return 2 * r * Math.asin(Math.sqrt(a))
}

// 根据经纬度返回最近的城市及距离
function nearestCity(lat, lng) {
  let best = null, min = Infinity
  for (const city of CITIES) {
    const c = CITY_COORDS[city]
    if (!c) continue
    const d = distanceKm(lat, lng, c[0], c[1])
    if (d < min) { min = d; best = city }
  }
  return best ? { city: best, distanceKm: Math.round(min) } : null
}

// 搜索城市：支持汉字、全拼与拼音首字母简拼
const PINYIN = {
  '北京': 'beijing bj', '上海': 'shanghai sh', '广州': 'guangzhou gz', '深圳': 'shenzhen sz',
  '杭州': 'hangzhou hz', '南京': 'nanjing nj', '成都': 'chengdu cd', '武汉': 'wuhan wh',
  '西安': 'xian xa', '重庆': 'chongqing cq', '天津': 'tianjin tj', '苏州': 'suzhou sz',
  '长沙': 'changsha cs', '郑州': 'zhengzhou zz', '青岛': 'qingdao qd', '沈阳': 'shenyang sy',
  '大连': 'dalian dl', '厦门': 'xiamen xm', '福州': 'fuzhou fz', '合肥': 'hefei hf',
  '济南': 'jinan jn', '昆明': 'kunming km', '无锡': 'wuxi wx', '佛山': 'foshan fs',
  '东莞': 'dongguan dg', '宁波': 'ningbo nb', '南昌': 'nanchang nc', '常州': 'changzhou cz',
  '石家庄': 'shijiazhuang sjz', '太原': 'taiyuan ty', '哈尔滨': 'haerbin heb harbin',
  '长春': 'changchun cc', '贵阳': 'guiyang gy', '南宁': 'nanning nn', '珠海': 'zhuhai zh',
  '中山': 'zhongshan zs', '惠州': 'huizhou hz', '温州': 'wenzhou wz', '嘉兴': 'jiaxing jx',
  '兰州': 'lanzhou lz',
  '海口': 'haikou hk',
  '桂林': 'guilin gl',
  '徐州': 'xuzhou xz',
  '扬州': 'yangzhou yz',
  '呼和浩特': 'huhehaote hhht',
  '乌鲁木齐': 'wulumuqi wlmq',
  '银川': 'yinchuan yc',
  '西宁': 'xining xn',
  '秦皇岛': 'qinhuangdao qhd',
  '保定': 'baoding bd',
  '烟台': 'yantai yt',
  '泉州': 'quanzhou qz',
  '洛阳': 'luoyang ly',
  '芜湖': 'wuhu',
  '宜昌': 'yichang',
  '镇江': 'zhenjiang zj',
  '南通': 'nantong nt',
  '湛江': 'zhanjiang',
  '汕头': 'shantou st',
}
function searchCities(keyword) {
  const k = (keyword || '').trim().toLowerCase()
  if (!k) return CITIES
  return CITIES.filter(c => c.indexOf(k) >= 0 || (PINYIN[c] || '').indexOf(k) >= 0)
}

module.exports = {
  CITIES, HOT_CITIES, CITY_COORDS,
  nearestCity, searchCities
}
