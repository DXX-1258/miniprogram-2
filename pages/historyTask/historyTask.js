const app = getApp()
const db = wx.cloud.database()
Page({
  data:{
    historyList:[],
    publishHistory:[],
    receiveHistory:[],
    currentTab: "publish"
  },
  onShow(){
    this.loadHistoryTask()
  },
  async loadHistoryTask(){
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