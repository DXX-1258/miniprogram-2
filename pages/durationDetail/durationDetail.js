const api=require('../../services/api')
Page({
  data:{durationDetails:[], tab:'ledger', local:api.local, more:false},
  onShow() {
    this.loadDurationDetails();
  },
  onPullDownRefresh() {
    this.loadDurationDetails().finally(() => {
      wx.stopPullDownRefresh();
    })
  },
  // ledger 显示每次记账的可用余额变化，orders 显示充值和提现订单的金额与状态。
  switchTab(e){this.setData({tab:e.currentTarget.dataset.tab,durationDetails:[]});this.loadDurationDetails()},
  next(){this.loadDurationDetails(true)},
  async loadDurationDetails(next=false){
    // 忽略已经切走的标签页返回的数据，避免订单列表覆盖余额流水。
    const tag=this.tag=(this.tag||0)+1
    const {durationDetails,tab}=this.data
    try{
      const data=await api.call(tab,{skip:next?durationDetails.length:0})
      if(tag!==this.tag)return
      const list=data.map(r=>{
        const time=api.date(r.now)
        if(tab==='orders'){
          const label={PENDING:'处理中',FAILED:'失败或已关闭',SUCCESS:'成功'}[r.status]
          return {id:r.id,title:(r.kind==='withdraw'?'提现':'充值')+' · '+label,value:api.money(r.fen),time,ref:r.id}
        }
        // 任务验收时扣的是冻结款，可用额变化可能为零，实际支出金额见标题。
        return {id:r.id,title:r.title,time,value:(r.delta>0?'+':'')+api.money(r.delta),
          info:'可用 '+api.money(r.after)+'  /  冻结 '+api.money(r.taskHold+r.outHold),ref:r.ref}
      })
      this.setData({durationDetails:next?durationDetails.concat(list):list,more:data.length===20})
    }catch(e){api.error(e)}
  }
})
