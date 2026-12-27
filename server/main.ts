import './runtime/startup.ts'
import { interruptModelInvocations } from './runtime/model-records.ts'
import { cancelExperiment } from './control-experiments.ts'
import { abortActiveWorkflows, drainActiveWorkflows } from './agent.ts'
import { pruneMutationReceipts } from './persistence/mutation-receipts.ts'
import { pruneAgentRequests, recoverInterruptedAgentRequests } from './runtime/agent-requests.ts'
import { deliverDueReminders } from './planning/reminder-inbox.ts'
import { closeBenchArchive, configureBenchArchive } from '../bench/archive.ts'
import { existsSync, readFileSync } from 'node:fs'
import { indexReport } from '../bench/evaluate.ts'
import { recoverUnfinishedSimulation } from './simulation.ts'
import { seed } from './seed.ts'
import { makeApp } from './app.ts'
import { pruneEpisodes } from './preferences/episodes.ts'
import { pruneRecommendationFeedback } from './preferences/recommendation-feedback.ts'
import { pruneMemory } from './memory.ts'
import { tick } from './commerce.ts'
import { refreshCatalogueIndex } from './retrieval-hybrid.ts'
import { configureCatalogueIndex, foodIndex } from './retrieval-index.ts'
import { log, run, db } from './db.ts'
seed()
// Changing the environment alone must never turn a release image into an
// unqualified server. CI and source Compose use an explicit evaluation command.
const evaluating = process.env.NODE_ENV === 'test' && process.argv[2] === '--local-evaluation'
if (existsSync('/app/source-revision') && process.env.NODE_ENV !== 'production' && !evaluating)
  throw Error('Release production configuration required')
if (process.env.NODE_ENV === 'production') {
  const { configuration, verifyRelease, verifyImage } = await import('../bench/qualification.ts')
  const record = JSON.parse(readFileSync('/app/preflight.json', 'utf8'))
  verifyImage(record, readFileSync('/app/build-instance', 'utf8'), process.env.TWIGGY_RELEASE_IMAGE)
  const { releaseContract, verifyContract } = await import('./runtime/release-contract.ts')
  verifyContract(record.contract, releaseContract(db))
  const expected = configuration(),
    revision = process.env.BUILD_REVISION ?? ''
  if (readFileSync('/app/source-revision', 'utf8') !== revision)
    throw Error('Release source revision required')
  if (record.revision === revision && record.configuration) {
    const { recheck } = await import('../bench/recheck.ts')
    const { dirname } = await import('node:path')
    recheck(record.configuration, expected, revision, dirname(process.env.DB_PATH!))
  }
  verifyRelease(record, revision, expected)
}
interruptModelInvocations()
run(
  "UPDATE control_flows SET status='interrupted',ended=?,reason='PROCESS_INTERRUPTED' WHERE ended IS NULL",
  Date.now(),
)
recoverInterruptedAgentRequests()
void recoverUnfinishedSimulation()
const sqlitePath = process.env.DB_PATH || 'var/twiggy.sqlite'
configureBenchArchive(sqlitePath)
configureCatalogueIndex(sqlitePath)
void refreshCatalogueIndex().catch(() => log('catalogue indexing deferred'))
const snapshot = 'evidence/official.json'
if (existsSync(snapshot)) indexReport(JSON.parse(readFileSync(snapshot, 'utf8')))
const server = makeApp().listen(
  Number(process.env.PORT) || 3000,
  process.env.HOST || '0.0.0.0',
  () => log('ready', { port: process.env.PORT || 3000 }),
)
setInterval(tick, 1000).unref()
const reminders = () => {
  try {
    deliverDueReminders()
  } catch {
    log('reminder delivery deferred')
  }
}
reminders()
setInterval(reminders, 3000).unref()
const prune = () => {
  pruneMemory()
  pruneAgentRequests()
  pruneMutationReceipts()
  pruneEpisodes()
  pruneRecommendationFeedback()
}
prune()
setInterval(prune, 60 * 60 * 1000).unref()
setInterval(() => {
  for (const table of ['sessions', 'confirmations', 'invitations', 'proposals'])
    run('DELETE FROM ' + table + ' WHERE expires<=?', Date.now())
  run('DELETE FROM users WHERE email IS NULL AND created<?', Date.now() - 86400000)
}, 60000).unref()
let shuttingDown = false
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, async () => {
    if (shuttingDown) return
    shuttingDown = true
    server.close()
    cancelExperiment()
    abortActiveWorkflows()
    server.closeAllConnections()
    await drainActiveWorkflows()
    try {
      await Promise.allSettled([closeBenchArchive(), foodIndex.close()])
    } finally {
      db.close()
      process.exit(0)
    }
  })
