const cloud = require('wx-server-sdk')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

exports.main = async (event) => {
  const { fileID } = event
  if (!fileID) return { success: false, msg: '缺少 fileID' }
  try {
    const res = await cloud.getTempFileURL({
      fileList: [fileID]
    })
    return {
      success: true,
      link: res.fileList[0].tempFileURL
    }
  } catch (err) {
    console.error(err)
    return { success: false, msg: '获取临时链接失败' }
  }
}
