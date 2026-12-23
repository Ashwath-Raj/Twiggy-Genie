import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import type { Item } from '../server/catalogue.ts'
process.env.DB_PATH=':memory:'
process.env.QUIET='1'
const {makeApp}=await import('../server/app.ts')
const {seed}=await import('../server/seed.ts')
const {all,run}=await import('../server/db.ts')
seed()
const server=makeApp().listen(0,'127.0.0.1')
await once(server,'listening')
const base='http://127.0.0.1:'+(server.address() as AddressInfo).port
after(()=>{server.closeAllConnections();server.close()})
async function post(path:string,body:unknown,token='') {
  return fetch(base+'/api/'+path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body)})
}
const token=(await (await post('eval/token',{city:'Bengaluru',diet:'nonveg',allergens:[],budget:2000})).json()).token
async function lookup(query:string,filters={}) {
  const response=await post('discovery/search',{query,filters},token)
  assert.equal(response.status,200);return response.json()
}
test('hybrid discovery ranks a multilingual query and live policy-eligible candidates',async()=>{
  assert.equal((await post('discovery/search',{query:'dosa'})).status,401)
  const results=await lookup('தோசை')
  assert.equal(results.backend,'postgresql-pgvector')
  assert.ok(/dosa/i.test(results.hits[0].family))
  assert.ok(results.hits[0].signals.fusion>0 && results.hits[0].signals.semanticRank>0)
  assert.equal(new Set(results.hits.map((r:{family:string})=>r.family)).size,results.hits.length)
  const constrained=await lookup('rice cakes',{diet:'veg',exclude_allergens:['peanut'],max_price:180})
  for(const {dish} of constrained.hits as {dish:Item}[]) {
    assert.ok(dish.veg_type==='veg' && dish.available && dish.price<=180 && !dish.allergens.includes('peanut') && dish.city==='Bengaluru')
  }
  const unknown=await lookup('dosa but allergic to sesame')
  assert.deepEqual(unknown.hits,[])
  const first=results.hits[0].dish.id
  const graph=await (await fetch(base+'/api/discovery/graph/'+first,{headers:{authorization:'Bearer '+token}})).json()
  assert.ok(graph.edges.some((edge:{relation:string})=>edge.relation==='SERVES'))
  assert.ok(graph.edges.some((edge:{to:string;from:string})=>edge.from==='தோசை' && edge.to==='dosa'))
  run('UPDATE dishes SET available=0 WHERE id=?',first)
  assert.ok(!(await lookup('தோசை')).hits.some((r:{dish:Item})=>r.dish.id===first))
  run('UPDATE dishes SET available=1 WHERE id=?',first)
  const same=await(await post('restaurants/search',{query:'தோசை'},token)).json()
  assert.ok(same.dishes[0].name.includes('Dosa'))
})
async function image(mode:string,bytes:Buffer) {
  return fetch(base+'/api/discovery/image/'+mode,{method:'POST',headers:{'content-type':'image/png',authorization:'Bearer '+token},body:new Uint8Array(bytes)})
}
test('actual English OCR reads menu pixels and matches available dishes',async()=>{
  const sample=await readFile('data/discovery/sample-menu.png')
  const response=await image('menu',sample)
  assert.equal(response.status,200)
  const match=await response.json()
  assert.match(match.text,/Masala Dosa/i)
  assert.ok(match.hits.some((v:{family:string})=>v.family==='Masala Dosa'))
  assert.equal((await image('photo',Buffer.from('invalid image'))).status,400)
})
test('real CLIP retrieves a cropped and resized reference photo without cart mutation',async()=>{
  const sample=await sharp('web/public/food1.webp').extract({left:768,top:0,width:384,height:256}).resize(250,150).png().toBuffer()
  const response=await image('photo',sample)
  assert.equal(response.status,200)
  const match=await response.json()
  assert.equal(match.hits[0].family,'Masala Dosa')
  assert.ok(match.hits[0].score>0.65)
  assert.deepEqual(all('SELECT * FROM cart'),[])
})
test('the explorer gates access, isolates user text and searches PostgreSQL full text and vectors',async()=>{
  const {authenticate}=await import('../server/auth.ts')
  const {uid}=authenticate('Bearer '+token)
  const payload={collection:'terms',query:'paneer'}
  assert.equal((await post('discovery/explore',payload,token)).status,403)
  run('INSERT INTO platform_operators(uid) VALUES(?)',uid)
  const terms=await(await post('discovery/explore',payload,token)).json()
  assert.ok(terms.hits.some((r:{id:string;semanticRank:number})=>r.id==='paneer' && r.semanticRank>0))
  assert.equal(terms.filters.city,'Bengaluru')
  assert.ok(terms.version.length>10)
  const other=(await (await post('eval/token',{city:'Mumbai',diet:'veg',allergens:[],budget:1000})).json()).token
  const otherUid=authenticate('Bearer '+other).uid
  run('INSERT INTO dialogue(uid,state) VALUES(?,?)',otherUid,JSON.stringify({turns:[{input:'private dialogue',reply:{text:'private response'}}]}))
  assert.deepEqual((await(await post('discovery/explore',{collection:'context',query:'private dialogue'},token)).json()).hits,[])
  assert.equal((await post('discovery/explore',payload,other)).status,403)
})
