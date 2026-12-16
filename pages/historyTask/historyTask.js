const app = getApp()
const tasks = require('../../services/tasks')
const api = require('../../services/api')
const db = wx.cloud.database()
Page({
  data:{
    historyList:[],
    paidPublish: [], paidReceive: [],
    publishHistory:[],
    receiveHistory:[],
    currentTab: "publish"
  },
  onShow(){
    this.loadHistoryTask()
  },
  async loadHistoryTask(){
    if (!app.globalData.openid) return
    await Promise.all([this.loadOriginalHistory(), this.loadPaidHistory()])
  },

  // 原系统的任务和已结算的付费任务分开查询，避免把历史报酬再次计入可提现余额。
  async loadPaidHistory() {
    try {
      const [mine, joined] = await Promise.all([
        tasks.list('mine', { history: true }),
        tasks.list('joined', { history: true })
      ])
      this.setData({
        paidPublish: mine.items, paidReceive: joined.items,
        morePublish: mine.more, moreReceive: joined.more
      })
    } catch (err) {
      api.error(err)
    }
  },
  async onReachBottom() {
    const mine = this.data.currentTab === 'publish'
    const list = mine ? 'paidPublish' : 'paidReceive'
    const more = mine ? 'morePublish' : 'moreReceive'
    if (this.loading || !this.data[more]) return
    this.loading = true
    try {
      const result = await tasks.list(mine ? 'mine' : 'joined', { history: true }, this.data[list])
      this.setData({ [list]: result.items, [more]: result.more })
    } catch (err) {
      api.error(err)
    } finally {
      this.loading = false
    }
  },
  async loadOriginalHistory(){
    const myOpenid = app.globalData.openid
    if(!myOpenid) {
      console.log("未获取 openid")
      return
    }
    try {
      const publishTaskRes = await db.collection("tasks")
        .where({ _openid: myOpenid })
        .orderBy("createTime", "desc")
        .get()
      const publishAll = publishTaskRes.data
      console.log("我发布的全部任务：", publishAll)

      const receiveRes = await db.collection("receive_record")
        .where({ receiveOpenid: myOpenid })
        .get()
      const receiveRecordList = receiveRes.data
      const receiveTaskIdList = receiveRecordList.map(r => r.taskId)
      console.log("领取记录，任务id列表：", receiveTaskIdList)

      let receiveAll = []
      if(receiveTaskIdList.length > 0) {
        const receiveTaskRes = await db.collection("tasks")
          .where({ _id: db.command.in(receiveTaskIdList) })
          .get()
        receiveAll = receiveTaskRes.data
      }
      console.log("领取对应的任务详情：", receiveAll)

      const allTaskId = [
        ...publishAll.map(t => t._id),
        ...receiveAll.map(t => t._id)
      ]
      if(allTaskId.length === 0){
        this.setData({
          publishHistory: [],
          receiveHistory: []
        })
        return
      }

      const proofRes = await db.collection("taskProof")
        .where({ taskId: db.command.in(allTaskId) })
        .get()
      const proofMap = {}
      proofRes.data.forEach(p => {
        proofMap[p.taskId] = p
      })

      const finishedPublish = publishAll.filter(t => {
        const p = proofMap[t._id]
        return p && p.isConfirm === true
      })
      const finishedReceive = receiveAll.filter(t => {
        const p = proofMap[t._id]
        return p && p.isConfirm === true
      })

      this.setData({
        publishHistory: finishedPublish,
        receiveHistory: finishedReceive
      })
      console.log("筛选后的发布历史：", finishedPublish)
      console.log("筛选后的领取历史：", finishedReceive)
    } catch (err) {
      console.error("加载历史任务报错：", err)
      wx.showToast({ title: "加载历史任务失败", icon: "none" })
    }
  },
  changeTab(e){
    const tab = e.currentTarget.dataset.tab
    this.setData({
      currentTab: tab
    })
  }
  // 删掉 sendMsg 相关，不再渲染发消息
})