import {pathToFileURL} from 'node:url'
const {guest,uid,say,connect,all,test,finish}=await import(pathToFileURL(process.env.S+'/local.mjs'))
const t=await guest(), id=uid(t),call=await connect(t)
await say(t,'I am allergic to dairy plus peanuts.')
const c=await call('view_cart')
const add=await call('add_to_cart',{dish_id:'D0015',quantity:1})
const rows=all('select status from orders where uid=?',id)
test('Additional compound wording in fresh process',JSON.stringify(c.limits.allergens)===JSON.stringify(['dairy','peanut']) && !!add.rejected && !rows.length,{allergens:c.limits.allergens,addError:add.rejected,receipts:rows},'both exclusions persisted, peanut dish rejected')
await finish('plus')
