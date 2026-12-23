import './roles.ts'
import { db, one, run } from './db.ts'
import { rid } from './schema.ts'
const [verb, email, scope, ...extra] = process.argv.slice(2)
if (!['grant', 'revoke'].includes(verb) || !email || !scope || extra.length)
  throw Error('Usage: node server/grant-role.ts grant|revoke EMAIL platform|R001')
const account = one<{ id: number }>('SELECT id FROM users WHERE email=?', email.toLowerCase())
if (!account) throw Error('Register this email on this instance first.')
if (scope === 'platform') {
  if (verb === 'grant') run('INSERT OR IGNORE INTO platform_operators VALUES(?)', account.id)
  else run('DELETE FROM platform_operators WHERE uid=?', account.id)
} else {
  rid.parse(scope)
  if (!one('SELECT 1 FROM restaurants WHERE id=?', scope)) throw Error('Unknown restaurant')
  if (verb === 'grant')
    run('INSERT OR IGNORE INTO restaurant_operators VALUES(?,?)', account.id, scope)
  else run('DELETE FROM restaurant_operators WHERE uid=? AND rid=?', account.id, scope)
}
console.log(verb + ' completed for ' + scope)
db.close()
