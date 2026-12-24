// 附件打开：文档用微信文档预览，视频用全屏播放。
// 数据库里存的是云文件编号，先用临时链接换成本地可用的地址。
function toast(title) {
  wx.showToast({ title, icon: 'none' })
}

function extOf(name) {
  const m = String(name || '').match(/\.([A-Za-z0-9]+)$/)
  return m ? m[1].toLowerCase() : 'pdf'
}

function openLocal(filePath, name) {
  wx.openDocument({
    filePath,
    fileType: extOf(name),
    showMenu: true,
    fail: () => toast('这个文档暂时打不开，可先用微信转发给自己再看')
  })
}

// 文档：云文件编号走 downloadFile，临时链接走 downloadFile(url)
function openDoc(target, name) {
  if (!target) return toast('文件地址已失效，请刷新后重试')
  if (String(target).indexOf('cloud://') === 0) {
    wx.showLoading({ title: '正在打开', mask: true })
    wx.cloud.downloadFile({
      fileID: target,
      success: res => { wx.hideLoading(); openLocal(res.tempFilePath, name) },
      fail: () => { wx.hideLoading(); toast('下载失败，请检查网络后重试') }
    })
  } else {
    wx.showLoading({ title: '正在打开', mask: true })
    wx.downloadFile({
      url: target,
      success: res => { wx.hideLoading(); openLocal(res.tempFilePath, name) },
      fail: () => { wx.hideLoading(); toast('下载失败，请检查网络后重试') }
    })
  }
}

// 视频：换成临时链接后全屏播放
function openVideo(target) {
  if (!target) return toast('视频地址已失效，请刷新后重试')
  if (String(target).indexOf('cloud://') !== 0) {
    return wx.previewMedia({ sources: [{ url: target, type: 'video' }], current: 0 })
  }
  wx.cloud.getTempFileURL({
    fileList: [target],
    success: res => {
      const url = res.fileList && res.fileList[0] && res.fileList[0].tempFileURL
      if (!url) return toast('视频暂时打不开，请稍后重试')
      wx.previewMedia({ sources: [{ url, type: 'video' }], current: 0 })
    },
    fail: () => toast('视频暂时打不开，请稍后重试')
  })
}

module.exports = { openDoc, openVideo }
