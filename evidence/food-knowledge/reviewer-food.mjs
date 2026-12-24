import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {makeApp} from './server/app.ts'
import {evaluation,register,authenticate} from './server/auth.ts'
import {seed} from './server/seed.ts'
import {one,run} from './server/db.ts'
seed()
const server=makeApp().listen(0,'127.0.0.1')
await once(server,'listening')
const url='http://127.0.0.1:'+server.address().port+'/api/'
const fixture=JSON.parse(readFileSync('tests/fixtures/food-knowledge/synthetic-v1.json','utf8'))
const profile={city:'Bengaluru',diet:'veg',budget:2000,allergens:['peanut','soy']}
async function operator() {
 const {token}=await register({email:randomUUID()+'@example.test',password:randomUUID(),profile})
 run('INSERT INTO platform_operators VALUES(?)',authenticate('Bearer '+token).uid)
 return token
}
async function api(token,path,body,expected=200) {
 const r=await fetch(url+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:body?JSON.stringify(body):undefined})
 const v=await r.json();assert.equal(r.status,expected,path+' '+r.status);return v
}
try {
 const submitter=await operator(),reviewer=await operator(),shopper=evaluation(profile).token
 const uid=authenticate('Bearer '+shopper).uid, item={dish_id:'D0001',quantity:1}
 const publish=async(data)=>{const p=await api(submitter,'food-knowledge/imports?dryRun=0',data);const v=await api(reviewer,'food-knowledge/imports/'+p.id+'/review',{decision:'verify',rationale:'Independent synthetic evidence comparison.'});assert.equal(v.status,'verified');return p.id}
 await api(shopper,'cart/items',item,409)
 const v1=await publish(fixture)
 await api(shopper,'cart/items',item,409)
 const complete=structuredClone(fixture)
 complete.version='reviewer-soy-complete';complete.recipes[0].supersedes=v1
 complete.ingredients[0].allergens.push({allergen:'soy',status:'absent',source:'fixture-recipe'})
 complete.recipes[0].crossContact.push({allergen:'soy',status:'documented_controls',source:'fixture-kitchen'})
 const v2=await publish(complete)
 await api(shopper,'cart/items',item)
 const preview=await api(shopper,'orders/preview',{})
 const order=await api(shopper,'orders',{confirmation_id:preview.confirmation_id})
 const receipt=()=>one('select receipt from orders where id=? and uid=?',order.order_id,uid).receipt
 const before=receipt(); const persisted=JSON.parse(before)
 assert.equal(persisted.items[0].foodEvidence.version,complete.version)
 await api(shopper,'cart/items',item)
 const stale=await api(shopper,'orders/preview',{})
 const corrected=structuredClone(complete);corrected.version='reviewer-soy-possible';corrected.recipes[0].supersedes=v2
 corrected.recipes[0].crossContact[1].status='possible'
 await publish(corrected)
 const blocked=(await api(shopper,'cart')).blocked;assert.match(blocked,/possible soy cross-contact/i)
 await api(shopper,'orders',{confirmation_id:stale.confirmation_id},409)
 assert.equal(one('select count(*) n from orders where uid=?',uid).n,1)
 assert.equal(receipt(),before)
 await api(shopper,'discovery/graph/D0001',undefined,409)
 const graph=await api(evaluation({...profile,allergens:[]}).token,'discovery/graph/D0001')
 assert.ok(graph.edges.some(e=>e.provenance?.version===corrected.version))
 console.log(JSON.stringify({strictMenuOnlyBlocked:true,missingSoyEvidenceBlocked:true,evidenceVersionInReceipt:persisted.items[0].foodEvidence.version,positiveOrderTotal:persisted.total,correctedSoyBlocked:true,stalePreviewRejected:true,actualOrders:1,previousReceiptUnchanged:true,constrainedGraphBlocked:true,eligibleGraphReturnedRevisedProvenance:true}))
} finally {server.closeAllConnections();server.close()}
