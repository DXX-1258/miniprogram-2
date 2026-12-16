const app = getApp();
const db = wx.cloud.database()
const cloud = wx.cloud;

Page({
  data: {
    targetOpenid: "",
    myOpenid: "",
    targetUser: {},
    myAvatar: "",
    msgList: [],
    inputContent: "",
    scrollTop: 0
  },

  onLoad(options) {
    this.setData({
      targetOpenid: options.targetOpenid,
      myOpenid: app.globalData.openid
    })
    this.loadUserInfo()
    this.loadMsg()
    this.watchMsg()
  },

  onShow() {
    this.loadUserInfo()
  },

  // 工具：统一转成可展示链接
  async getAvatarUrl(rawAvatar) {
    // 本地默认图直接返回，不调用云函数
    if (!rawAvatar || rawAvatar.startsWith("/images/")) {
      return rawAvatar || "/images/个人中心.png";
    }
    // cloud:// 开头，去拿临时链接
    if (rawAvatar.startsWith("cloud://")) {
      try {
        const res = await cloud.callFunction({
          name: "getTempFileLink",
          data: { fileID: rawAvatar }
        })
        if (res.result.success) {
          return res.result.link;
        } else {
          return "/images/个人中心.png";
        }
      } catch (err) {
        console.error("获取临时头像链接失败", err);
        return "/images/个人中心.png";
      }
    }
    return rawAvatar;
  },

  async loadUserInfo() {
    const my = this.data.myOpenid
    const target = this.data.targetOpenid
    try {
      const myRes = await cloud.callFunction({
        name: "getUserInfoById",
        data: { openid: my }
      })
      const targetRes = await cloud.callFunction({
        name: "getUserInfoById",
        data: { openid: target }
      })

      if (myRes.result.success && myRes.result.data) {
        const rawMyAvatar = myRes.result.data.avatar || ""
        const myShowAvatar = await this.getAvatarUrl(rawMyAvatar)
        this.setData({ myAvatar: myShowAvatar })
      }

      if (targetRes.result.success && targetRes.result.data) {
        const targetUser = targetRes.result.data
        const rawTargetAvatar = targetUser.avatar || ""
        targetUser.avatar = await this.getAvatarUrl(rawTargetAvatar)
        this.setData({ targetUser })
        wx.setNavigationBarTitle({
          title: targetUser.name || "陌生人"
        })
      }
    } catch (err) {
      console.error("获取用户信息失败", err)
    }
  },

  watchMsg() {
    const my = this.data.myOpenid
    const target = this.data.targetOpenid
    this.msgWatch = db.collection("chat_msg")
      .where({
        sendOpenid: db.command.in([my, target]),
        receiveOpenid: db.command.in([my, target])
      })
      .watch({
        onChange: (snapshot) => {
          this.loadMsg()
        },
        onError: err => {
          console.error("消息监听失败：", err)
          wx.showToast({ title: "消息监听异常", icon: "none" })
        }
      })
  },

  async loadMsg() {
    const my = this.data.myOpenid
    const target = this.data.targetOpenid
    const res = await db.collection("chat_msg")
      .where({
        sendOpenid: db.command.in([my, target]),
        receiveOpenid: db.command.in([my, target])
      })
      .orderBy("createTime", "asc")
      .get()

    // 这里要注意：你现在 chat_msg 里没有存发送者头像，只有 sendOpenid
    // 方案：如果你消息气泡要显示发送者头像，需要根据 sendOpenid 再查用户、再转临时链接
    // 如果你 wxml 气泡头像直接用 myAvatar / targetUser.avatar，就不用处理 msgList，直接保留下面这一行
    this.setData({
      msgList: res.data,
      scrollTop: 999999
    })
  },

  inputMsg(e) {
    this.setData({ inputContent: e.detail.value })
  },

  async sendMsg() {
    const content = this.data.inputContent.trim()
    if (!content) {
      wx.showToast({ title: "不能发送空消息", icon: "none" })
      return
    }
    const my = this.data.myOpenid
    const target = this.data.targetOpenid
    await db.collection("chat_msg").add({
      data: {
        sendOpenid: my,
        receiveOpenid: target,
        content,
        createTime: db.serverDate()
      }
    })
    const sessionRes = await db.collection("chat_session")
      .where({
        userList: db.command.all([my, target])
      }).get()
    if (sessionRes.data.length > 0) {
      await db.collection("chat_session").doc(sessionRes.data[0]._id).update({
        data: {
          lastContent: content,
          updateTime: db.serverDate()
        }
      })
    } else {
      await db.collection("chat_session").add({
        data: {
          userList: [my, target],
          lastContent: content,
          updateTime: db.serverDate()
        }
      })
    }
    this.setData({ inputContent: "" })
    this.loadUserInfo()
  },

  onUnload() {
    if (this.msgWatch) {
      this.msgWatch.close()
    }
  }
})
