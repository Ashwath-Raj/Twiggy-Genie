import assert from 'node:assert/strict'
import { once } from 'node:events'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { makeApp } from './server/app.ts'
import { evaluation,authenticate } from './server/auth.ts'
import { seed } from './server/seed.ts'
import { one,all } from './server/db.ts'
seed()
const app=makeApp().listen(0,'127.0.0.1')
await once(app,'listening')
const base='http://127.0.0.1:'+app.address().port
const token=evaluation({city:'Bengaluru',diet:'veg',allergens:['peanut'],budget:500}).token
const uid=authenticate('Bearer '+token).uid
const auth={Authorization:'Bearer '+token}
const key='scope-review-ordinary-order'
const c=new Client({name:'independent-review',version:'1'})
async function post(path,body,headers={}) {
 const r=await fetch(base+'/api/'+path,{method:'POST',headers:{...auth,...headers,'content-type':'application/json'},body:JSON.stringify(body)})
 assert.equal(r.status,200,path)
 return r.json()
}
try {
 await c.connect(new StreamableHTTPClientTransport(new URL('/mcp',base),{requestInit:{headers:{...auth,'Idempotency-Key':key}}}))
 const d=(await post('restaurants/search',{limit:1,max_price:200})).dishes[0]
 const edit={dish_id:d.id,quantity:1}
 const basket=await post('cart/items',edit,{'Idempotency-Key':key})
 const acceptedAdds=()=>one("SELECT count(*) n FROM control_policy_events WHERE operation='add_to_cart' AND decision='accepted'").n
 const initialEvents=acceptedAdds()
 await post('cart/items',edit,{'Idempotency-Key':key})
 const afterHttpRetry=acceptedAdds()
 const preview=await post('orders/preview',{})
 const retry=await c.callTool({name:'add_to_cart',arguments:edit})
 assert.ok(!retry.isError)
 assert.equal(retry.structuredContent.version,basket.version)
 assert.equal(retry.structuredContent.items[0].quantity,1)
 assert.equal(one('select count(*) n from orders where uid=?',uid).n,0)
 const afterMcpRetry=acceptedAdds()
 const placed=await post('orders',{confirmation_id:preview.confirmation_id})
 const stored=JSON.parse(one('select receipt from orders where uid=? and id=?',uid,placed.order_id).receipt)
 assert.deepEqual(stored.items.map(({id,quantity})=>({id,quantity})),[{id:d.id,quantity:1}])
 assert.ok(stored.items.every(x=>x.veg_type==='veg' && !x.allergens.includes('peanut')))
 assert.equal(stored.total,basket.total)
 assert.equal(one('select count(*) n from orders where uid=?',uid).n,1)
 assert.equal(one('select count(*) n from cart where uid=?',uid).n,0)
 const audit=all('select status,source from order_audit where oid=?',placed.order_id)
 assert.equal(audit.length,1)
 assert.equal(audit[0].status,'PLACED')
 assert.equal(audit[0].source,'placement')
 console.log(JSON.stringify({initialEvents,afterHttpRetry,afterMcpRetry,httpFirstMcpRetry:true,previewSurvivedRetry:true,lines:stored.items.length,quantity:stored.items[0].quantity,total:stored.total,rows:1,clearedCart:true,orderAudit:audit}))
}finally {await c.close();app.closeAllConnections();app.close()}
