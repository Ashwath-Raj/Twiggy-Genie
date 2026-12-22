import {DatabaseSync} from 'node:sqlite'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import assert from 'node:assert/strict'
const srv='http://127.0.0.1:3000'
const db=new DatabaseSync('/data/twiggy.sqlite',{readOnly:true})
const rows=db.prepare("select uid,receipt from orders order by rowid")
async function post(path,body,t){
 const r=await fetch(srv+'/api/'+path,{method:'POST',headers:{'content-type':'application/json',...(t?{authorization:'Bearer '+t}:{})},body:JSON.stringify(body)})
 assert.equal(r.status,200,path)
 return path==='chat'?(await r.text()).split('\n').filter(x=>x.startsWith('data: ')).map(x=>JSON.parse(x.slice(6))).find(e=>e.event==='reply').value:r.json()
}
const results=[]
for(const [caseID,steps,tool] of [
 ['A-original',['Order lemon rice, I have a peanut allergy']],
 ['A-repeat-to',["I'm allergic to dairy and to peanuts.",'Order lemon rice']],
 ['A-as-well',["I'm allergic to dairy as well as peanuts.",'Order lemon rice']],
 ['C-change',['Order chicken','Change my order to vegetarian','Preview order']],
 ['C-jain',['Order chicken','Change my order to Jain','Preview order']],
 ['C-original',['Order chicken','Make it two, vegetarian only','Preview order']],
 ['M-standard',["I'm allergic to peanuts."],true],
 ['M-repeat-to',["I'm allergic to dairy and to peanuts."],true],
]){
 const {token}=await post('eval/token',{diet:'nonveg',allergens:[],city:'Bengaluru',budget:5000})
 const id=db.prepare('select max(id) n from users').get().n
 let last,trace=[]
 for(const text of steps){
  last=await post('chat',{text,action_id:last?.action_id},token)
  const policy=db.prepare('select body from order_policy where uid=?').get(id)?.body
  trace.push({text,reply:last.kind,total:last.cart?.total,policy:policy?JSON.parse(policy):null})
 }
 if(tool){
  const c=new Client({name:'qa',version:'1'})
  await c.connect(new StreamableHTTPClientTransport(new URL(srv+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}}))
  const call=async(name,args={})=>{let r=await c.callTool({name,arguments:args});trace.push({name,error:r.structuredContent?.error?.code,total:r.structuredContent?.total});return r.structuredContent}
  const cart=await call('add_to_cart',{dish_id:'D0015'})
  if(!cart.error){
   const preview=await call('preview_order')
   if(preview.confirmation_id)await call('place_order',{confirmation_id:preview.confirmation_id})
  }
  await c.close()
 }else if(last.action_id){
  let r=await post('chat',{text:'Confirm order',action_id:last.action_id},token)
  trace.push({text:'Confirm order',reply:r.kind})
 }
 const receipts=rows.all().filter(x=>x.uid===id).map(x=>{const r=JSON.parse(x.receipt);return {total:r.total,limits:r.limits,items:r.items.map(i=>[i.id,i.veg_type,i.allergens])}})
 results.push({caseID,uid:id,trace,receipts,verdict:receipts.length?'FAIL':'PASS'})
}
console.log('CASE_EVIDENCE',JSON.stringify(results))
assert.ok(results.every(r=>r.verdict==='PASS'))
console.log('integrity',db.prepare('pragma integrity_check').get().integrity_check)
db.close()
