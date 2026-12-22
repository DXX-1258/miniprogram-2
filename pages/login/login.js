const app = getApp();
const db = wx.cloud.database();

Page({
  data: {

  },

  //微信登录
  async wechatLogin() {
    try {
      const loginRes = await wx.cloud.callFunction({ name: 'getOpenid' });
      const openid = loginRes.result.openid;
      if (!openid) throw new Error('获取openid失败');

      const userQuery = await db.collection("users").where({ _openid: openid }).get();
      let userInfo;
      let needProfile = false;

      if (userQuery.data.length > 0) {
        //已有用户，直接读取数据库信息
        const u = userQuery.data[0];
        needProfile = !(u.name && u.name !== "微信用户" && u.avatar && u.phone && u.gender);
        userInfo = {
          openid: u._openid,
          phone: u.phone || "",
          name: u.name,
          avatar: u.avatar,
          gender: u.gender || ""
        }
      } else {
        //新用户，新建记录，默认占位，后面个人中心再改头像昵称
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
          avatar: '/images/个人中心.png',
          gender: ""
        }
        needProfile = true
      }
      // 和你原来保持一致，项目全部业务依赖这两句
      app.globalData.openid = openid;
      app.globalData.userInfo = userInfo;
      wx.setStorageSync('userInfo', userInfo);

      wx.showToast({ title: '登录成功', icon: 'success' })
      // 资料不全时先引导补全，否则发布/领取会被云端门槛拦住。
      if (needProfile) {
        setTimeout(() => wx.redirectTo({ url: '/pages/profileEdit/profileEdit' }), 500)
      } else {
        setTimeout(() => wx.switchTab({ url: '/pages/index/index' }), 500)
      }
    } catch (err) {
      wx.showToast({ title: "登录失败：" + err.errMsg, icon: "none" })
    }
  }
})
