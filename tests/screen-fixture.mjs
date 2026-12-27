// Feed through node --input-type=module on an isolated, already seeded test server.
// The caller masks stdout. No real accounts or application credentials are used.
import { evaluation, authenticate } from './server/auth.ts'
import { hash, run } from './server/db.ts'
import { parseMenu, saveMenuDraft } from './server/discovery/menu-drafts.ts'
import {
  claimAgentRequest,
  createRequestTasks,
  recordAgentRecoveryPolicy,
  interruptAgentRequest,
} from './server/runtime/agent-requests.ts'
import { createTaskGraph } from './server/runtime/agent-supervisor.ts'
const { token } = evaluation({ city: 'Bengaluru', diet: 'veg', allergens: ['peanut'], budget: 950 })
const { uid, session } = authenticate('Bearer ' + token)
run('INSERT INTO platform_operators VALUES(?)', uid)
run("INSERT INTO restaurant_operators VALUES(?,'R001')", uid)
// Saved transcription for review. No OCR accuracy or supplier claim is made.
const textRow = 'Mysore Masala Dosa INR 130'
saveMenuDraft(uid, parseMenu(textRow, { checksum: hash(textRow), language: 'eng', confidence: 85 }))
const text = 'Find dosa phir pehla wala add karo'
const id = '1ba1d1e4-5416-4093-93fc-d545ab14c6c6'
claimAgentRequest(uid, session, id, text)
createRequestTasks(uid, id, createTaskGraph(text).tasks)
recordAgentRecoveryPolicy(uid, id)
interruptAgentRequest(uid, id)
process.stdout.write(token)
