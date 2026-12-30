const app = getApp();

const DEFAULT_AVATAR = "/images/个人中心.png";
const TIME_GAP = 5 * 60 * 1000;      // 两条消息间隔超过 5 分钟才显示一次时间
const POLL_INTERVAL = 4000;          // 轮询间隔（毫秒）

Page({
  data: {
    taskId: "",
    targetOpenid: "",
    myOpenid: "",
    targetUser: { name: "微信用户", avatar: DEFAULT_AVATAR },
    targetTrust: null,
    targetVerified: false,
    myAvatar: DEFAULT_AVATAR,
    msgList: [],
    inputContent: "",
    scrollIntoView: "",
    sending: false,
    loading: true
  },

  onLoad(options) {
    // 调试用：打印页面收到的全部参数，参数没传进来时一眼就能看出来
    console.log("[chatDetail] onLoad options =", JSON.stringify(options));

    // 兼容：openid 优先取全局，取不到再读本地缓存
    const userInfo = app.globalData.userInfo || wx.getStorageSync("userInfo") || {};
    const myOpenid = app.globalData.openid || userInfo.openid || "";
    const targetOpenid = options.targetOpenid || "";

    if (!myOpenid) {
      this.setData({ loading: false });
      wx.showToast({ title: "请先登录", icon: "none" });
      return;
    }
    if (!targetOpenid) {
      // 别一直卡在"加载中"，直接把问题说清楚
      this.setData({ loading: false });
      wx.showModal({
        title: "缺少聊天对象",
        content: "页面没有收到 targetOpenid 参数。如果是用编译模式测试，检查「启动参数」是不是写成了 targetOpenid=xxx",
        showCancel: false
      });
      return;
    }

    console.log("[chatDetail] 我的openid =", myOpenid, "对方openid =", targetOpenid, "taskId =", options.taskId);
    if (targetOpenid === myOpenid) {
      console.warn("[chatDetail] 双方 openid 相同，当前是单账号自聊");
    }

    this.avatarCache = {};
    this.imageUrlMap = {};
    this.rawList = [];
    this.lastTs = 0;

    this.setData({
      taskId: options.taskId || "",
      targetOpenid,
      myOpenid
    });

    this.loadUserInfo();
    this.loadMsg(true);
    this.startPolling();
  },

  onShow() {
    if (!this.data.myOpenid) return;
    this.loadUserInfo();
    this.startPolling();
    this.scrollToBottom();
  },

  onHide() {
    this.stopPolling();
  },

  onUnload() {
    this.stopPolling();
  },

  /* ------------------------- 统一调用云函数 ------------------------- */

  // 所有消息读写都走云函数：客户端拿不到 OPENID，伪造不了发送者
  async callChat(action, data) {
    const res = await wx.cloud.callFunction({
      name: "chat",
      data: Object.assign({ action }, data || {})
    });
    const r = res.result || {};
    if (!r.success) throw new Error(r.msg || "操作失败");
    return r;
  },

  /* ------------------------- 用户信息 ------------------------- */

  async getAvatarUrl(rawAvatar) {
    if (!rawAvatar) return DEFAULT_AVATAR;
    if (this.avatarCache && this.avatarCache[rawAvatar]) {
      return this.avatarCache[rawAvatar];
    }
    if (!rawAvatar.startsWith("cloud://")) {
      this.avatarCache[rawAvatar] = rawAvatar;
      return rawAvatar;
    }
    try {
      const res = await wx.cloud.callFunction({
        name: "getTempFileLink",
        data: { fileID: rawAvatar }
      });
      const link = res.result && res.result.success ? res.result.link : DEFAULT_AVATAR;
      this.avatarCache[rawAvatar] = link;
      return link;
    } catch (err) {
      console.error("获取临时头像链接失败", err);
      return DEFAULT_AVATAR;
    }
  },

  async loadUserInfo() {
    const my = this.data.myOpenid;
    const target = this.data.targetOpenid;
    if (!my || !target) return;

    try {
      const [myRes, targetRes] = await Promise.all([
        wx.cloud.callFunction({ name: "getUserInfoById", data: { openid: my } }),
        wx.cloud.callFunction({ name: "getUserInfoById", data: { openid: target } })
      ]);

      if (myRes.result && myRes.result.success && myRes.result.data) {
        const myAvatar = await this.getAvatarUrl(myRes.result.data.avatar || "");
        this.setData({ myAvatar });
      }

      if (targetRes.result && targetRes.result.success && targetRes.result.data) {
        const targetUser = targetRes.result.data;
        targetUser.avatar = await this.getAvatarUrl(targetUser.avatar || "");
        const trust = Number(targetUser.trustScore);
        this.setData({
          targetUser,
          targetTrust: Number.isFinite(trust) && trust >= 0 ? trust : null,
          targetVerified: targetUser.verifyStatus === "APPROVED"
        });
        wx.setNavigationBarTitle({ title: targetUser.name || "微信用户" });
      }

      if (this.rawList.length) {
        this.setData({ msgList: this.decorate(this.rawList) });
      }
    } catch (err) {
      console.error("获取用户信息失败", err);
    }
  },

  /* ------------------------- 消息读取 ------------------------- */

  // firstLoad = true 时拉全量历史；否则只拉增量（since 之后的新消息）
  async loadMsg(firstLoad) {
    if (!this.data.myOpenid || !this.data.targetOpenid) return;

    try {
      const since = firstLoad ? 0 : Math.max(0, (this.lastTs || 0) - 1000);
      const res = await this.callChat("list", {
        targetOpenid: this.data.targetOpenid,
        taskId: this.data.taskId,
        since
      });

      const incoming = res.data || [];
      this.mergeMsg(incoming);

      // 图片要先换成临时链接才能显示，否则别人的图会被云存储权限挡住
      await this.fillImageUrls(this.rawList);

      this.setData({
        msgList: this.decorate(this.rawList),
        loading: false
      });

      if (firstLoad || incoming.length) this.scrollToBottom();

      // 进页面 / 收到新消息时，把未读清零
      if (firstLoad || incoming.length) {
        this.callChat("read", {
          targetOpenid: this.data.targetOpenid,
          taskId: this.data.taskId
        }).catch(() => {});
      }
    } catch (err) {
      console.error("加载消息失败", err);
      this.setData({ loading: false });
      if (firstLoad) wx.showToast({ title: err.message || "加载消息失败", icon: "none" });
    }
  },

  // 按 _id 去重合并，增量拉取时不会出现重复消息
  mergeMsg(incoming) {
    const map = new Map();
    this.rawList.forEach(m => map.set(m._id, m));
    incoming.forEach(m => map.set(m._id, m));

    const arr = Array.from(map.values()).sort((a, b) => this.toTs(a.createTime) - this.toTs(b.createTime));
    this.rawList = arr;

    const last = arr[arr.length - 1];
    this.lastTs = last ? this.toTs(last.createTime) : this.lastTs;
  },

  // 把还没有临时链接（或链接快过期）的图片批量换一遍
  async fillImageUrls(list) {
    if (!list || !list.length) return;
    if (!this.imageUrlMap) this.imageUrlMap = {};

    const now = Date.now();
    const need = [];
    list.forEach(m => {
      const isImage = m.type === "image" || m.msgType === "image";
      if (!isImage || !m.content) return;
      if (!String(m.content).startsWith("cloud://")) return;
      const cached = this.imageUrlMap[m.content];
      if (!cached || cached.expire < now) need.push(m.content);
    });

    if (!need.length) return;

    const uniq = Array.from(new Set(need)).slice(-30);
    try {
      const res = await this.callChat("tempUrls", { fileList: uniq });
      (res.data || []).forEach(item => {
        if (item && item.fileID && item.tempFileURL) {
          // 临时链接默认 2 小时有效，这里按 90 分钟算，提前换一次
          this.imageUrlMap[item.fileID] = {
            url: item.tempFileURL,
            expire: Date.now() + 90 * 60 * 1000
          };
        }
      });
    } catch (err) {
      console.error("获取图片链接失败", err);
    }
  },

  decorate(list) {
    const my = this.data.myOpenid;
    const targetUser = this.data.targetUser || {};
    const now = Date.now();
    let lastTs = 0;

    return (list || []).map((msg, idx) => {
      const item = Object.assign({}, msg);

      const ts = this.toTs(item.createTime);
      const isNotice = item.type === "notice" || item.msgType === "notice";
      const isImage = item.type === "image" || item.msgType === "image";
      const isCard = item.type === "taskCard";
      const isBargain = item.type === "bargainCard";
      const isSelf = item.sendOpenid === my;

      const showTime = !lastTs || (ts && ts - lastTs > TIME_GAP);
      if (ts) lastTs = ts;

      item.idx = idx;
      item.isNotice = isNotice;
      item.isCard = isCard;
      item.isBargain = isBargain;
      item.isImage = isImage && !isNotice;
      item.isSelf = isSelf && !isNotice && !isCard && !isBargain;
      // 任务完成卡片：content 是 JSON，解析失败就不显示，不至于整屏报错
      if (isCard) {
        try {
          const c = JSON.parse(item.content || "{}");
          item.card = {
            taskId: c.taskId || item.taskId || "",
            title: c.title || "任务已完成",
            money: c.money || "0.00",
            ownerName: c.ownerName || "雇主",
            memberName: c.memberName || "侠客",
            isOwner: !!c.ownerUid && c.ownerUid === my,
            timeText: this.formatTime(Number(c.now) || ts, now)
          };
        } catch (e) {
          item.card = null;
        }
      }
      // 议价卡片：content 是 JSON，按状态显示「发起议价 / 已同意 / 已婉拒」
      if (isBargain) {
        try {
          const c = JSON.parse(item.content || "{}");
          const accepted = c.status === "ACCEPTED";
          const rejected = c.status === "REJECTED";
          item.bargain = {
            taskId: c.taskId || item.taskId || "",
            bargainId: c.bargainId || "",
            title: c.title || "任务议价",
            from: c.from || "0.00",
            to: c.to || "0.00",
            diff: c.diff || "0.00",
            note: c.note || "",
            reason: c.reason || "",
            status: c.status || "PENDING",
            heading: accepted ? "议价已同意" : rejected ? "议价已婉拒" : "侠客发起议价",
            seal: accepted ? "议" : rejected ? "拒" : "价",
            line: accepted ? "已补冻差额，验收时按新价结算" :
              rejected ? (c.reason ? "原因：" + c.reason : "雇主暂不接受调整") :
                "期望报酬 " + c.to + " 江湖币（原 " + c.from + "，+ " + c.diff + "）",
            ownerName: c.ownerName || "雇主",
            memberName: c.memberName || "侠客",
            isOwner: !!c.ownerUid && c.ownerUid === my,
            timeText: this.formatTime(Number(c.now) || ts, now)
          };
        } catch (e) {
          item.bargain = null;
        }
      }
      // 图片消息：优先用临时链接渲染，没换到就先留空（显示灰色占位）
      item.imageUrl = item.isImage && this.imageUrlMap ? (this.imageUrlMap[item.content] || {}).url || "" : "";
      item.showTime = showTime;
      item.timeText = showTime ? this.formatTime(ts, now) : "";
      item.avatar = isSelf ? this.data.myAvatar : (targetUser.avatar || DEFAULT_AVATAR);
      return item;
    });
  },

  toTs(value) {
    if (!value) return 0;
    if (value instanceof Date) return value.getTime();
    if (typeof value === "number") return value;
    const t = new Date(value).getTime();
    return isNaN(t) ? 0 : t;
  },

  formatTime(ts, nowTs) {
    if (!ts) return "";
    const d = new Date(ts);
    const now = new Date(nowTs || Date.now());
    const pad = n => (n < 10 ? "0" + n : "" + n);
    const hm = pad(d.getHours()) + ":" + pad(d.getMinutes());

    if (d.toDateString() === now.toDateString()) return hm;

    const yesterday = new Date(now.getTime() - 86400000);
    if (d.toDateString() === yesterday.toDateString()) return "昨天 " + hm;

    if (d.getFullYear() === now.getFullYear()) {
      return d.getMonth() + 1 + "月" + d.getDate() + "日 " + hm;
    }
    return d.getFullYear() + "年" + (d.getMonth() + 1) + "月" + d.getDate() + "日 " + hm;
  },

  /* ------------------------- 轮询 ------------------------- */
  // 数据库权限收紧后客户端不能再 watch，改成定时拉增量。
  // 只取 lastTs 之后的消息，请求量很小。

  startPolling() {
    if (this.pollTimer || !this.data.myOpenid) return;
    this.pollTimer = setInterval(() => {
      this.loadMsg(false);
    }, POLL_INTERVAL);
  },

  stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  },

  /* ------------------------- 发送消息 ------------------------- */

  inputMsg(e) {
    this.setData({ inputContent: e.detail.value });
  },

  async sendMsg() {
    const content = (this.data.inputContent || "").trim();
    if (!content) {
      wx.showToast({ title: "不能发送空消息", icon: "none" });
      return;
    }
    if (this.data.sending) return;

    this.setData({ sending: true });

    try {
      await this.callChat("send", {
        targetOpenid: this.data.targetOpenid,
        taskId: this.data.taskId,
        content
      });

      this.setData({ inputContent: "" });
      await this.loadMsg(false);
    } catch (err) {
      console.error("发送失败", err);
      wx.showToast({ title: err.message || "发送失败，请重试", icon: "none" });
    } finally {
      this.setData({ sending: false });
    }
  },

  /* ------------------------- 图片消息 ------------------------- */

  // 点「+」：微信自带的选图面板，里面同时有"拍照"和"从相册选择"
  chooseImage() {
    if (this.data.sending) return;

    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: ["album", "camera"],
      sizeType: ["compressed"],
      camera: "back",
      success: res => {
        const file = (res.tempFiles || [])[0];
        if (!file) return;
        if (file.size && file.size > 10 * 1024 * 1024) {
          wx.showToast({ title: "图片不能超过 10MB", icon: "none" });
          return;
        }
        this.uploadAndSendImage(file.tempFilePath);
      },
      fail: err => {
        // 用户主动取消不算错误，不打日志
        if (err && err.errMsg && err.errMsg.indexOf("cancel") > -1) return;
        console.error("选择图片失败", err);
      }
    });
  },

  async uploadAndSendImage(filePath) {
    if (this.data.sending) return;
    this.setData({ sending: true });
    wx.showLoading({ title: "发送中...", mask: true });

    try {
      const ext = (filePath.split(".").pop() || "jpg").toLowerCase();
      const cloudPath = `chat/${this.data.myOpenid}_${Date.now()}.${ext}`;

      const upRes = await wx.cloud.uploadFile({ cloudPath, filePath });
      if (!upRes.fileID) throw new Error("图片上传失败");

      await this.callChat("send", {
        targetOpenid: this.data.targetOpenid,
        taskId: this.data.taskId,
        content: upRes.fileID,
        msgType: "image"
      });

      wx.hideLoading();
      await this.loadMsg(false);
    } catch (err) {
      wx.hideLoading();
      console.error("发送图片失败", err);
      wx.showToast({ title: err.message || "图片发送失败", icon: "none" });
    } finally {
      this.setData({ sending: false });
    }
  },

  // 点任务完成/议价卡片进详情：雇主进管理页（议价直达处理区），接单人进任务详情
  goTaskCard(e) {
    const id = e.currentTarget.dataset.taskid
    if (!id) return
    const isOwner = !!e.currentTarget.dataset.owner
    const bid = e.currentTarget.dataset.bargainid || ""
    const url = isOwner
      ? "/pages/taskPublishedList/taskPublishedList?taskId=" + id + (bid ? "&bargainId=" + encodeURIComponent(bid) : "")
      : "/pages/taskDetail/taskDetail?taskId=" + id
    wx.navigateTo({ url })
  },

  // 点图片全屏预览（直接预览已经换好的临时链接）
  goPeerProfile() {
    if (!this.data.targetOpenid) return
    wx.navigateTo({ url: '/pages/userProfile/userProfile?openid=' + encodeURIComponent(this.data.targetOpenid) })
  },

  previewImage(e) {
    const url = e.currentTarget.dataset.src;
    if (!url) {
      wx.showToast({ title: "图片还在加载，稍等一下", icon: "none" });
      return;
    }
    wx.previewImage({
      current: url,
      urls: [url],
      fail: () => wx.showToast({ title: "图片加载失败", icon: "none" })
    });
  },

  /* ------------------------- 滚动 ------------------------- */

  scrollToBottom() {
    const len = this.data.msgList.length;
    if (!len) return;
    this.setData({ scrollIntoView: "msg-" + (len - 1) });
  }
});
