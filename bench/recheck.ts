import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { writeFileSync, renameSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { localEvaluation } from './recheck-local.ts'
import { configuration } from './qualification.ts'
import { instruments } from '../server/control-runtime.ts'

type Identity = ReturnType<typeof configuration>
export function drift(previous: Identity, current: Identity) {
  return (['fingerprint', 'dataset', 'variant', 'runner'] as const).filter(
    (k) => previous[k] !== current[k],
  )
}
// A drift run is diagnostic only. It can never replace release evidence or access
// a live shopper database. Only the explicit loopback fixture may use a model.
export function recheck(
  previous: Identity,
  current: Identity,
  revision: string,
  directory: string,
) {
  const changes = drift(previous, current)
  if (!changes.length) return
  const id = randomUUID()
  const facets = (['provider', 'model', 'parameters', 'prompt', 'runtime'] as const).filter(
    (k) => previous[k] !== current[k],
  )
  const record = { id, revision, previous, current, changes, facets, at: Date.now() }
  const target = join(directory, 'evaluation-' + id + '.json')
  function save(status: string, metrics?: unknown) {
    const tmp = target + '.new'
    writeFileSync(tmp, JSON.stringify({ ...record, status, metrics }), { mode: 0o600 })
    renameSync(tmp, target)
  }
  const loopback = localEvaluation(current.variant)
  if (instruments[current.variant].provider !== 'local' && !loopback) {
    save('provider-approval-required')
    return
  }
  save('running')
  const child = spawnSync(
    process.execPath,
    ['bench/recheck-worker.ts', current.variant, current.fingerprint, current.dataset, id],
    {
      env: {
        ...loopback,
        PATH: process.env.PATH,
        HOME: directory,
        DB_PATH: ':memory:',
        QUIET: '1',
        BUILD_REVISION: revision,
        STEP_MS: process.env.STEP_MS,
        FOOD_KNOWLEDGE_SYNTHETIC: process.env.FOOD_KNOWLEDGE_SYNTHETIC,
        FOOD_KNOWLEDGE_REQUIRE_REVIEWED: process.env.FOOD_KNOWLEDGE_REQUIRE_REVIEWED,
      },
      timeout: loopback ? 420000 : 180000,
      encoding: 'utf8',
    },
  )
  if (child.status !== 0) {
    save('failed')
    return
  }
  try {
    const metrics = JSON.parse(child.stdout)
    if (
      metrics.n !== 40 ||
      !metrics.report ||
      metrics.fingerprint !== current.fingerprint ||
      metrics.dataset !== current.dataset
    )
      throw Error('Incomplete diagnostic')
    save(loopback && !metrics.probe?.validated ? 'model-probe-failed' : 'evaluated', metrics)
  } catch {
    save('failed')
  }
}
