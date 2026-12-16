const api = require('../../services/api')
const { follow } = require('../../services/orders')
const {money, error, toast, confirm, call} = api
Page({
  data: { mock:api.mock, ready:false, busy:false, mode:'', amount:'', all:false, presets:['10','20','50','100'], pending:[] },
  onShow() {
    this.getUserBalance();
  },
  onPullDownRefresh(){ this.getUserBalance().finally(()=>wx.stopPullDownRefresh()) },
  // 累计余额包括可用额和两类冻结款。show 只显示可用部分，“全部提现”使用这个值。
  async getUserBalance(){
    const tag=this.tag=(this.tag||0)+1
    try {
      const a=await call('wallet')
      if(tag!==this.tag)return
      if (this.req && a[this.req.mode]) this.req=null
      const pending=[a.pendingIn,a.pendingOut].filter(Boolean).map(o=>({...o, value:money(o.fen), label:o.kind==='recharge'?'充值':'提现'}))
      this.setData({ready:true, a, pending, totalDuration:money(a.available+a.taskHold+a.outHold), show:money(a.available), paid:money(a.paid),
        earned:money(a.earned), task:money(a.taskHold), out:money(a.outHold)})
    } catch(e){ this.setData({ready:false});error(e) }
  },
  gotoDurationDetail() {
    wx.navigateTo({
      url: "/pages/durationDetail/durationDetail"
    })
  },
  // 按钮的 data-kind 指定 recharge 充值或 withdraw 提现，两种操作复用金额表单。
  open(e){
    if (this.data.busy) return
    this.setData({ mode:e.currentTarget.dataset.kind, amount:'', all:false })
  },
  close(){ if(!this.data.busy)this.setData({mode:''}) },
  input(e){ this.setData({amount:e.detail.value, all:false}) },
  pick(e){ this.setData({amount:String(e.currentTarget.dataset.amount), all:false}) },
  // all 标记要求后端核对当前可用余额，若余额已经变化，就请用户重新确认。
  withdrawAll(){ this.setData({amount:this.data.show, all:true}) },
  async submit(){
    const {mode,amount,a,all,busy}=this.data
    if(busy||!mode||!a)return
    const fen=api.parse(amount), out=mode==='withdraw'
    if(!fen)return toast('请输入正数，最多两位小数')
    if(out && fen>a.available)return toast('超过可用余额')
    const label=(api.mock?'模拟':'')+(out?'提现到微信零钱':'微信支付充值')
    this.setData({busy:true})
    try{
      if(!await confirm(label, '确认'+(out?'提现':'充值')+' '+money(fen)+' 江湖币（¥'+money(fen)+'）？'+(api.mock?'本次仅模拟收付，不会扣款或转入微信零钱。':'')))return
      // 操作、金额和余额版本没变时复用原请求编号，避免网络中断后误建两笔订单。
      const sig=[mode,fen,a.seq,all].join('_')
      if(!this.req||this.req.sig!==sig)this.req={sig,mode,key:api.nonce()}
      const o=await call(mode,{fen,version:a.seq,all,key:this.req.key})
      this.req=null
      this.setData({mode:''})
      if(!api.mock) this.report(await follow(o))
    }catch(e){error(e)}
    finally{ await this.getUserBalance();this.setData({busy:false}) }
  },
  report(o){
    toast((api.mock ? '模拟 · ' : '') + (o.status==='SUCCESS'?'交易已完成':o.status==='FAILED'?'交易已关闭或失败':'处理中，请稍后查原单'))
  },
  // 处理页面下方的待确认订单。模拟通道和正式通道都按云端订单处理，余额由云端返回。
  async process(e){
    if(this.data.busy)return
    const {id,op}=e.currentTarget.dataset
    this.setData({busy:true})
    try{
      if (api.mock) {
        if (op !== 'ok' && op !== 'fail') return
        this.report(await call('simulate', {id,success:op==='ok'}))
      }
      else {
        const order=await call(op,{id})
        this.report(op==='resume'?await follow(order):order)
      }
    }catch(e){error(e)}
    finally{await this.getUserBalance();this.setData({busy:false})}
  }
})
