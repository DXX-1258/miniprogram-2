// 微信支付 v3 直连适配器。仅服务端持有密钥，所有响应和通知验签。
const https = require('https')
const crypto = require('crypto')
const {check}=require('./core')
const nonce=()=>crypto.randomBytes(16).toString('hex')
const ts=()=>String(Math.floor(Date.now()/1000))
const sign=(privateKey,content)=>crypto.sign('RSA-SHA256',Buffer.from(content),privateKey).toString('base64')
// 从云函数环境读取商户凭据。商户私钥和 APIv3 密钥只能保留在服务端。
function credentials(env=process.env){
  const {JH_APPID:app,JH_MCHID:mch,JH_CERT_SERIAL:serial,JH_WX_KEY_ID:keyId,JH_NOTIFY_URL:notify,
    JH_API_V3_KEY:secret,JH_PRIVATE_PEM_B64:priv,JH_PUBLIC_PEM_B64:pub}=env
  check(app && mch && serial && keyId && /^https:\/\//.test(notify) && priv && pub && secret && Buffer.byteLength(secret)===32,
    '真实付款尚未配置，未发起收付')
  const privateKey=crypto.createPrivateKey(Buffer.from(priv,'base64'))
  const publicKey=crypto.createPublicKey(Buffer.from(pub,'base64'))
  return {app,mch,serial,keyId,notify,secret,privateKey,publicKey}
}
// 用微信支付公钥校验时间戳、随机串和响应原文组成的签名，验签之前保留原始报文。
function verify(c,headers,raw) {
  const h={}
  for(const [k,v] of Object.entries(headers))h[k.toLowerCase()]=v
  const time=h['wechatpay-timestamp'], rand=h['wechatpay-nonce'], sig=h['wechatpay-signature']
  if(!time || !rand || !sig || Math.abs(Number(time)-Number(ts()))>300 || !/^\d+$/.test(time) ||
      h['wechatpay-serial']!==c.keyId || !crypto.verify('RSA-SHA256',Buffer.from(time+'\n'+rand+'\n'+raw+'\n'),c.publicKey,Buffer.from(sig,'base64'))){
    throw new Error('Signature rejected')
  }
}
// 回调先验签，再用 APIv3 密钥解密 resource。网关需要保留请求头和原始 body。
function notification(c,e) {
  const raw=e.isBase64Encoded ? Buffer.from(e.body,'base64').toString('utf8') : e.body
  if(typeof raw!=='string')throw new Error('Raw body required')
  verify(c,e.headers,raw)
  const {resource:r}=JSON.parse(raw)
  if(!r||r.algorithm!=='AEAD_AES_256_GCM')throw new Error('Unknown notification')
  const encrypted=Buffer.from(r.ciphertext,'base64')
  const dec=crypto.createDecipheriv('aes-256-gcm',Buffer.from(c.secret),Buffer.from(r.nonce))
  dec.setAuthTag(encrypted.subarray(-16))
  dec.setAAD(Buffer.from(r.associated_data||''))
  const obj=JSON.parse(Buffer.concat([dec.update(encrypted.subarray(0,-16)),dec.final()]).toString('utf8'))
  // 回调只触发主动查单，不直接按通知内容入账。
  return obj.out_trade_no || obj.out_bill_no
}
// 商户私钥对实际发送的请求签名。请求超时只代表结果未知，后续仍需用原单号查单。
function http(c,method,path,data){
  const body=data ? JSON.stringify(data) : ''
  const rand=nonce(), time=ts()
  const sig=sign(c.privateKey,[method,path,time,rand,body,''].join('\n'))
  const authorization='WECHATPAY2-SHA256-RSA2048 mchid="'+c.mch+'",nonce_str="'+rand+'",timestamp="'+time+'",serial_no="'+c.serial+'",signature="'+sig+'"'
  return new Promise((resolve,reject)=>{
    const req=https.request({hostname:'api.mch.weixin.qq.com',path,method,headers:{
      'Authorization':authorization,'Wechatpay-Serial':c.keyId,'Accept':'application/json',
      'Content-Type':'application/json','User-Agent':'Jianghu/1.0','Content-Length':Buffer.byteLength(body)
    }},res=>{
      let raw=''
      res.setEncoding('utf8')
      res.on('error',reject)
      res.on('data',s=>{raw+=s})
      res.on('end',()=>{
        try{
          verify(c,res.headers,raw)
          const j=raw?JSON.parse(raw):{}
          if(res.statusCode<200||res.statusCode>=300){
            const e=new Error('Channel request failed')
            e.channelCode=j.code
            throw e
          }
          resolve(j)
        }catch(e){reject(e)}
      })
    })
    req.setTimeout(7000,()=>req.destroy(new Error('timeout')))
    req.on('error',reject)
    req.end(body)
  })
}
function provider(c,env=process.env,request=http) {
  const transfer='/v3/fund-app/mch-transfer/transfer-bills'
  const trading='/v3/pay/transactions/out-trade-no/'
  // JH_APPROVED 是部署时的内部开关。两类资金的使用场景获批并配置妥当后才能开启。
  function validate(kind,fen) {
    check(env.JH_APPROVED==='MIXED_BALANCE' && env.JH_SCENE && env.JH_SCENE_REPORT,
      '未开通两类资金收付，未发起交易')
    const report=JSON.parse(env.JH_SCENE_REPORT)
    check(Array.isArray(report)&&report.length && report.every(i=>i.info_type&&i.info_content),'转账场景报备未配置')
    if(kind==='withdraw') {
      const min=Number(env.JH_MIN_FEN),max=Number(env.JH_MAX_FEN)
      check(Number.isSafeInteger(min)&&min>0&&Number.isSafeInteger(max)&&max>=min&&fen>=min&&fen<=max,
        '金额超出已开通的提现限额，未冻结')
      check(fen<200000,'该笔转账需要实名核验，本版本未接入，未冻结')
    }
    return report
  }
  // 把预支付编号签成小程序 wx.requestPayment 需要的参数，私钥不会传给小程序。
  function args(prepay){
    const timeStamp=ts(), nonceStr=nonce(), pack='prepay_id='+prepay
    const paySign=sign(c.privateKey,[c.app,timeStamp,nonceStr,pack,''].join('\n'))
    return {timeStamp,nonceStr,package:pack,signType:'RSA',paySign}
  }
  // 充值由用户向商户付款，提现由商户向订单所属用户转账。两条路径使用各自的微信接口。
  async function place(o){
    const report=validate(o.kind,o.fen)
    if(o.kind==='recharge'){
      const r=await request(c,'POST','/v3/pay/transactions/jsapi',{
        appid:c.app,mchid:c.mch,description:'江湖令 · 江湖币充值',out_trade_no:o.id,
        notify_url:c.notify,amount:{total:o.fen,currency:'CNY'},payer:{openid:o.owner}
      })
      check(r.prepay_id,'预支付参数待确认，请查询原单')
      return {prepay:r.prepay_id}
    }
    const r=await request(c,'POST',transfer,{
      appid:c.app,out_bill_no:o.id,transfer_scene_id:env.JH_SCENE,openid:o.owner,transfer_amount:o.fen,
      transfer_remark:'江湖令余额提现',notify_url:c.notify,
      transfer_scene_report_infos:report
    })
    check(r.out_bill_no===o.id,'请查原单核实转账')
    return {receipt:r.package_info||'', channelRef:r.transfer_bill_no||''}
  }
  // 查单时对照自己的订单验证商户、应用、人员和金额，再把微信状态转换为内部订单状态。
  async function lookup(o){
    const incoming=o.kind==='recharge'
    const url=incoming ? trading+o.id+'?mchid='+c.mch : transfer+'/out-bill-no/'+o.id
    const r=await request(c,'GET',url)
    if(incoming){
      check(r.appid===c.app && r.mchid===c.mch && r.out_trade_no===o.id,'支付订单标识不符')
      if(r.trade_state==='SUCCESS'){
        check(r.payer && r.payer.openid===o.owner && r.amount && r.amount.total===o.fen &&
          r.amount.currency==='CNY' && r.transaction_id,'支付金额或身份不符，暂不入账')
        return {status:'SUCCESS',ref:r.transaction_id}
      }
      if(['CLOSED','REVOKED','PAYERROR'].includes(r.trade_state))return {status:'FAILED'}
      return {status:'PENDING',state:r.trade_state}
    }
    check(r.mch_id===c.mch && r.appid===c.app && r.out_bill_no===o.id && r.openid===o.owner &&
      r.transfer_amount===o.fen && r.transfer_bill_no && (!o.channelRef||r.transfer_bill_no===o.channelRef),
      '提现订单信息不符，请核账')
    const status=r.state==='SUCCESS'?'SUCCESS':['FAIL','CANCELLED'].includes(r.state)?'FAILED':'PENDING'
    return {status,state:r.state,ref:r.transfer_bill_no}
  }
  return {place,validate,lookup,args,mch:c.mch,
    close:o=>request(c,'POST',trading+o.id+'/close',{mchid:c.mch})}
}
module.exports={credentials,provider,verify,notification}
