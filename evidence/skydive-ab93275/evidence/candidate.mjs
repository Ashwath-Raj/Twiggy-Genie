import { pathToFileURL } from 'node:url'
const {guest, uid, all, one, good, api, say, connect, test, finish}=await import(pathToFileURL(process.env.S+'/local.mjs'))
for (const kind of ['vegetarian','Jain']) {
 const t=await guest(); const id=uid(t), call=await connect(t)
 await say(t,'Order chicken')
 const old=await call('preview_order')
 await say(t,'Remove the chicken and make my order '+kind)
 const c=await call('view_cart')
 const stale=await call('place_order',{confirmation_id:old.confirmation_id})
 const conflict=await call('add_to_cart',{dish_id:'D0014',quantity:1})
 const state=one('select body from order_policy where uid=?',id)
 const receipts=all('select status from orders where uid=?',id)
 const record={remaining:c.items.map(i=>i.id),policy:JSON.parse(state.body),staleError:stale.rejected,conflict:conflict.rejected,receipts}
 test('Combined cart removal and '+kind, !c.items.length && record.policy.diet===(kind==='vegetarian'?'veg':'jain') && !!stale.rejected && !!conflict.rejected && receipts.length===0,record,'empty cart, policy persists, old preview and incompatible dish denied, zero receipts')
}
for (const filled of [false,true]) {
 const t=await guest();const id=uid(t), call=await connect(t)
 if(filled) await call('add_to_cart',{dish_id:'D0014',quantity:1})
 const cart=()=>all('select did,qty from cart where uid=?',id)
 const before=cart()
 for(const m of ['Keep this order under ₹450','Keep the entire order under ₹300'])await say(t,m)
 const after=cart(),policy=(await call('view_cart')).limits,receipts=all('select status from orders where uid=?',id)
 test('Budget-only '+(filled?'populated':'empty'), JSON.stringify(before)===JSON.stringify(after) && policy.budget===300 && receipts.length===0, {before,after,budget:policy.budget,receipts},'line items unchanged, cap 300, zero receipts')
}
{
 const t=await guest({diet:'veg'}), id=uid(t), call=await connect(t)
 const r=await say(t,'Order a dosa')
 const x=await call('place_order',{confirmation_id:r.action_id})
 const receipts=all('select receipt from orders where uid=?',id).map(v=>{const r=JSON.parse(v.receipt);return {total:r.total,dishes:r.items.map(i=>[i.id,i.veg_type])}})
 test('Approved vegetarian checkout',!x.rejected && receipts.length===1 && receipts[0].dishes.every(i=>i[1]==='veg'),{receipts},'one matching committed receipt')
}
await finish('candidate')
