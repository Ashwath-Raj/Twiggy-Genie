import { closeBenchArchive, configureBenchArchive } from '../bench/archive.ts'
import { existsSync, readFileSync } from 'node:fs'
import { indexReport } from '../bench/evaluate.ts'
import { seed } from './seed.ts'
import { makeApp } from './app.ts'
import { pruneEpisodes } from './episodes.ts'
import { pruneRecommendationFeedback } from './recommendation-feedback.ts'
import { pruneMemory } from './memory.ts'
import { tick } from './commerce.ts'
import { log, run, db } from './db.ts'
seed()
configureBenchArchive(process.env.DB_PATH || 'var/twiggy.sqlite')
const snapshot = 'evidence/official.json'
if (existsSync(snapshot)) indexReport(JSON.parse(readFileSync(snapshot, 'utf8')))
const server = makeApp().listen(
  Number(process.env.PORT) || 3000,
  process.env.HOST || '0.0.0.0',
  () => log('ready', { port: process.env.PORT || 3000 }),
)
setInterval(tick, 1000).unref()
const prune = () => {
  pruneMemory()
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
    server.closeAllConnections()
    try {
      await closeBenchArchive()
    } finally {
      db.close()
      process.exit(0)
    }
  })
