const app = getApp();
const api = require('../../services/api');

Page({
  // 页面数据（原有 + 新增）
  data: {
    saving: false,
    loadingGender: false,
    roleList: ['发布者', '领取者'], // 原有：身份选项
    roleIndex: 1, // 原有：默认选中“领取者”
    // 新增：编辑相关数据
    editModalShow: false, // 编辑弹窗显隐
    userInfo: { // 用户信息
      avatar: "/images/个人中心.png", // 默认头像（替换为你实际的默认图路径）
      name: "",
      gender: "",
      phone: "",
      studentId: ""
    },
    genderList: ["未知", "男", "女"], // 性别选项
    genderIndex: 0 // 性别选择器默认索引
  },

  // 页面加载（原有逻辑 + 新增读取用户信息）
  onLoad(options) {
    // 原有：初始化身份选择器
    const currentRole = app.globalData.userRole;
    this.setData({
      roleIndex: currentRole === 'publisher' ? 0 : 1
    });
    this.getUserInfo();
    this.cachedGenderIndex = this.data.genderIndex;
    this.direct = options.showEdit === '1';
    if (this.direct) this.showEditModal();
    return this.loadGender();
  },

  // 原登录函数只缓存基本资料。按账号读回接单时使用的性别。
  async loadGender() {
    const openid = app.globalData.openid;
    if (!openid) return;
    this.setData({ loadingGender: true });
    try {
      const { gender } = await api.call('getProfile');
      if (openid !== app.globalData.openid) return;
      this.savedGender = gender;
      this.setData({
        genderIndex: Math.max(0, this.data.genderList.indexOf(gender)),
        'userInfo.gender': gender
      });
    } catch (e) {
      // 读取性别失败时，原来的姓名、头像等本机资料仍然可以编辑。
      api.toast('性别读取失败，请重新打开设置');
    } finally {
      this.setData({ loadingGender: false });
    }
  },

  // 原有：切换身份（完全不变）
  changeRole(e) {
    const selectIndex = e.detail.value;
    const newRole = selectIndex === '0' ? 'publisher' : 'taker';
    app.globalData.userRole = newRole;
    wx.setStorageSync('userRole', newRole);
    this.setData({ roleIndex: selectIndex });
    wx.showToast({ title: '身份切换成功', icon: 'success' });
  },

  // 原有：返回上一级（完全不变）
  goBack() {
    wx.navigateBack({ delta: 1 });
  },

  // ===================== 新增：编辑个人信息相关方法 =====================
  // 读取缓存中的用户信息
  getUserInfo() {
    const userInfo = wx.getStorageSync("userInfo") || {};
    this.setData({
      userInfo: {
        avatar: userInfo.avatar || "/images/个人中心.png",
        name: userInfo.name || "",
        phone: userInfo.phone || "",
        studentId: userInfo.studentId || "",
        gender: this.savedGender === undefined ? (userInfo.gender || "") : this.savedGender
      }
    });
    // 设置性别选择器默认值
    const genderIndex = Math.max(0, this.data.genderList.indexOf(this.data.userInfo.gender));
    this.setData({ genderIndex });
  },

  // 统一跳到新的资料完善页（微信头像昵称授权 + 手机号 + 性别）
  showEditModal() {
    wx.navigateTo({ url: '/pages/profileEdit/profileEdit' });
  },

  // 隐藏编辑弹窗
  hideEditModal() {
    if (this.data.saving) return;
    this.getUserInfo();
    if (this.direct) return this.goBack();
    this.setData({ editModalShow: false });
  },

  // 选择头像
  chooseAvatar() {
    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: ["album", "camera"],
      success: (res) => {
        const tempFilePath = res.tempFiles[0].tempFilePath;
        this.setData({
          "userInfo.avatar": tempFilePath
        });
      }
    });
  },

  // 姓名输入
  onNameInput(e) {
    this.setData({
      "userInfo.name": e.detail.value
    });
  },

  // 性别选择
  onGenderChange(e) {
    const index = Number(e.detail.value);
    this.setData({
      genderIndex: index,
      "userInfo.gender": index === 0 ? "" : this.data.genderList[index]
    });
  },

  // 手机号输入
  onPhoneInput(e) {
    this.setData({
      "userInfo.phone": e.detail.value
    });
  },

  // 学号输入
  onStudentIdInput(e) {
    this.setData({
      "userInfo.studentId": e.detail.value
    });
  },

  // 保存用户信息
  async saveUserInfo() {
    if (this.data.saving || this.data.loadingGender) return;
    const { userInfo } = this.data;
    // 手机号格式校验
    if (userInfo.phone && !/^1[3-9]\d{9}$/.test(userInfo.phone)) {
      wx.showToast({ title: "手机号格式错误", icon: "none" });
      return;
    }

    // 只同步性别，保留其他资料的缓存方式以及登录所需的 openid。
    const openid = app.globalData.openid;
    if (!openid) return api.toast('请先登录');
    const gender = this.data.genderIndex ? userInfo.gender : '';
    this.setData({ saving: true });
    try {
      if (this.savedGender === undefined && this.cachedGenderIndex !== this.data.genderIndex) {
        return api.toast('请重新打开资料页后再保存性别');
      }
      if (this.savedGender !== undefined && gender !== this.savedGender) {
        await api.call('saveProfile', { gender, clear: !gender });
      }
      if (openid !== app.globalData.openid) return;
      const info = { ...wx.getStorageSync('userInfo'), ...userInfo, openid, gender };
      if (this.savedGender !== undefined) this.savedGender = gender;
      wx.setStorageSync('userInfo', info);
      app.globalData.userInfo = info;
      wx.showToast({ title: "保存成功" });
    } catch (e) {
      api.error(e);
      return;
    } finally {
      this.setData({ saving: false });
    }
    this.hideEditModal();
  }
});