// 获取全局应用实例
const app = getApp();
const db = wx.cloud.database();

Page({
  data: {
    phone: ''
  },

  inputPhone(e) {
    this.setData({
      phone: e.detail.value
    });
  },

  //手机号登录
  async login() {
    const { phone } = this.data;
    if (!phone || phone.length !== 11) {
      wx.showToast({
        title: '请输入正确的11位手机号',
        icon: 'none',
        duration: 2000
      });
      return;
    }
    try {
      const loginRes = await wx.cloud.callFunction({ name: 'getOpenid' });
      const openid = loginRes.result.openid;

      const userQuery = await db.collection("users").where({ _openid: openid }).get();
      if (userQuery.data.length > 0) {
        await db.collection("users").doc(userQuery.data[0]._id).update({
          data: {
            phone: phone,
            name: `用户${phone.slice(-4)}`
          }
        })
      } else {
        await db.collection("users").add({
          data: {
            phone: phone,
            name: `用户${phone.slice(-4)}`,
            avatar: '/images/个人中心.png',
            createTime: db.serverDate()
          }
        })
      }
      const userInfo = {
        phone: phone,
        openid: openid,
        name: `用户${phone.slice(-4)}`,
        avatar: '/images/个人中心.png'
      };
      app.globalData.openid = openid;
      app.globalData.userInfo = userInfo;
      wx.setStorageSync('userInfo', userInfo);

      wx.switchTab({ url: '/pages/index/index' });
    } catch (err) {
      wx.showToast({ title: "登录失败：" + err.errMsg, icon: "none" })
    }
  },

  //微信授权登录【修复完成】
  async wechatLogin() {
    try {
      const loginRes = await wx.cloud.callFunction({ name: 'getOpenid' });
      const openid = loginRes.result.openid;

      const userQuery = await db.collection("users").where({ _openid: openid }).get();
      let userInfo;

      if (userQuery.data.length > 0) {
        const u = userQuery.data[0];
        userInfo = {
          openid: u._openid,
          phone: u.phone || "",
          name: u.name,
          avatar: u.avatar
        }
      } else {
        await db.collection("users").add({
          data: {
            phone: "",
            name: "微信用户",
            avatar: '/images/个人中心.png',
            createTime: db.serverDate()
          }
        })
        userInfo = {
          openid,
          phone: "",
          name: "微信用户",
          avatar: '/images/个人中心.png'
        }
      }
      //关键赋值，发布任务、领取任务全部依赖这个
      app.globalData.openid = openid;
      app.globalData.userInfo = userInfo;
      wx.setStorageSync('userInfo', userInfo);

      //拿到openid以后才跳主页
      wx.switchTab({
        url: '/pages/index/index',
        success: () => {
          wx.showToast({ title: '微信登录成功', icon: 'success' })
        }
      })
    } catch (err) {
      wx.showToast({ title: "登录失败" + err.errMsg, icon: 'none' })
    }
  }
})