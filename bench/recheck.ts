import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { writeFileSync, renameSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { configuration } from './qualification.ts'
import { instruments } from '../server/control-runtime.ts'

type Identity = ReturnType<typeof configuration>
export function drift(previous: Identity, current: Identity) {
  return (['fingerprint', 'dataset', 'variant', 'runner'] as const).filter(
    (k) => previous[k] !== current[k],
  )
}
// A drift run is diagnostic only. It can never replace release evidence or access
// a live shopper database. Never dispatch a provider call on a startup failure.
export function recheck(
  previous: Identity,
  current: Identity,
  revision: string,
  directory: string,
) {
  const changes = drift(previous, current)
  if (!changes.length) return
  const id = randomUUID()
  const record = { id, revision, previous, current, changes, at: Date.now() }
  const target = join(directory, 'evaluation-' + id + '.json')
  function save(status: string, metrics?: unknown) {
    const tmp = target + '.new'
    writeFileSync(tmp, JSON.stringify({ ...record, status, metrics }), { mode: 0o600 })
    renameSync(tmp, target)
  }
  if (instruments[current.variant].provider !== 'local') {
    save('provider-approval-required')
    return
  }
  save('running')
  const child = spawnSync(
    process.execPath,
    ['bench/recheck-worker.ts', current.variant, current.fingerprint, current.dataset],
    {
      env: {
        PATH: process.env.PATH,
        HOME: directory,
        DB_PATH: ':memory:',
        QUIET: '1',
        BUILD_REVISION: revision,
        FOOD_KNOWLEDGE_REQUIRE_REVIEWED: process.env.FOOD_KNOWLEDGE_REQUIRE_REVIEWED,
      },
      timeout: 180000,
      encoding: 'utf8',
    },
  )
  if (child.status !== 0) {
    save('failed')
    return
  }
  try {
    save('evaluated', JSON.parse(child.stdout))
  } catch {
    save('failed')
  }
}
