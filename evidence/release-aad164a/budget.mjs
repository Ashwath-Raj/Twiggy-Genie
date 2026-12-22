import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
const db = new DatabaseSync('/data/twiggy.sqlite',{readOnly:true})
const base='http://127.0.0.1:3000/api/'
for (const filled of [false,true]) {
 const post=async(path,body,token)=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)})
 const {token}=await (await post('eval/token',{city:'Bengaluru',budget:5000,diet:'nonveg',allergens:[]})).json()
 const {uid}=db.prepare('select max(id) as uid from users').get()
 if(filled) assert.equal((await post('cart/items',{dish_id:'D0014',quantity:1},token)).status,200)
 const cart=()=>db.prepare('select did,qty from cart where uid=?').all(uid)
 const before=cart()
 for(const text of ['Keep this order under ₹450','Keep the entire order under ₹300']){
  const r=await post('chat',{text},token);assert.equal(r.status,200);await r.text()
  assert.deepEqual(cart(),before)
  assert.equal(db.prepare('select count(*) n from orders where uid=?').get(uid).n,0)
 }
 assert.equal(JSON.parse(db.prepare('select body from order_policy where uid=?').get(uid).body).budget,300)
 console.log('BUDGET_CART_PASS',filled,JSON.stringify(cart()))
}
