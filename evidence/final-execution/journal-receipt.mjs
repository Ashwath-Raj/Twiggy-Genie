import {once} from 'node:events'
import assert from 'node:assert/strict'
import {makeApp} from './server/app.ts'
import {evaluation,authenticate} from './server/auth.ts'
import {seed} from './server/seed.ts'
import {one} from './server/db.ts'
seed()
const app=makeApp().listen(0,'127.0.0.1')
await once(app,'listening')
const base='http://127.0.0.1:'+app.address().port+'/api/'
const token=evaluation({city:'Bengaluru',diet:'veg',budget:850,allergens:['peanut']}).token
const uid=authenticate('Bearer '+token).uid
async function chat(body) {
 const r=await fetch(base+'chat',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)})
 assert.equal(r.status,200)
 const records=(await r.text()).split('\n').filter(s=>s.startsWith('data: ')).map(x=>JSON.parse(x.slice(6)))
 return records.find(x=>x.event==='reply').value
}
try{
 const preview=await chat({text:'Add a masala dosa',request_id:crypto.randomUUID()})
 assert.ok(preview.action_id)
 assert.equal(one('select count(*) n from orders where uid=?',uid).n,0)
 const input={text:'Confirm order',action_id:preview.action_id,request_id:crypto.randomUUID()}
 const first=await chat(input)
 const again=await chat(input)
 assert.equal(again.intent,'request-recovery')
 assert.equal(again.order.order_id,first.order.order_id)
 assert.ok(!again.action_id)
 assert.equal(one('select count(*) n from orders where uid=?',uid).n,1)
 const receipt=JSON.parse(one('select receipt from orders where uid=?',uid).receipt)
 assert.equal(receipt.total,first.order.total)
 assert.equal(receipt.items[0].quantity,1)
 assert.ok(receipt.items.every(d=>d.veg_type==='veg'&&!d.allergens.includes('peanut')))
 const journal=one('select reply from agent_requests where uid=? and id=?',uid,input.request_id)
 assert.ok(!JSON.stringify(journal).includes(preview.action_id))
 console.log(JSON.stringify({receiptsBeforeApproval:0,receiptsAfterReplay:1,quantity:receipt.items[0].quantity,total:receipt.total,recoveredSameReceipt:true,approvalTokenInStoredReply:false}))
}finally{app.closeAllConnections();app.close()}
