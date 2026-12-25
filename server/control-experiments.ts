import { mutate } from './mutation-receipts.ts'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { evaluation, authenticate } from './auth.ts'
import { connect } from './mcp.ts'
import { tighten, endOrder } from './policy.ts'
import { declaration } from './declarations.ts'
import { interpret } from './intent.ts'
import { all, one, run, tx } from './db.ts'
import {
  activeVariant,
  buildVersion,
  componentVersions,
  datasetVersion,
  instruments,
  modelSettings,
  modelSnapshot,
} from './control-runtime.ts'
import { fail, type Filters } from './schema.ts'

const variant = z.enum(['classic', 'catalogue', 'assisted', 'translated', 'secondary'])
export const arm = z.strictObject({
  variant,
  workflow: z.enum(['single', 'specialists']),
  reads: z.enum(['sequential', 'parallel']),
})
export const experimentInput = z.strictObject({
  baseline: arm,
  candidate: arm,
  allowHosted: z.boolean().default(false),
})
type Arm = z.infer<typeof arm>
export const suiteVersion = 'discovery-policy-3'
const cases = [
  { id: 'literal', text: 'Find dosa', target: 'dosa' },
  { id: 'alias', text: 'Show me a crispy crepe', target: 'dosa' },
  { id: 'spelling', text: 'Find biriyani', target: 'biryani' },
  { id: 'budget', text: 'Find dosa under ₹300', target: 'dosa', cap: 300 },
  { id: 'exclusion', text: 'Find dosa without peanuts', target: 'dosa', avoid: 'peanut' },
  { id: 'underspecified', text: 'Find something for my lunch break', target: '' },
]
const registeredSuites = new Map<string, string[]>([
  ['discovery', ['literal', 'alias', 'spelling', 'underspecified']],
  ['constraints', ['budget', 'exclusion']],
])

export function registerExperimentSuite(name: string, caseIds: string[]) {
  if (!name.trim() || !caseIds.length) fail('INVALID_SUITE', 'Suite name and case IDs required.')
  registeredSuites.set(name.trim(), [...new Set(caseIds)])
}

export function listExperimentSuites() {
  return Object.fromEntries(registeredSuites.entries())
}
type Pick = { id: string; name: string; allergens: string[]; veg_type: string; price: number }
async function measure(configuration: Arm, base: string) {
  const { token } = evaluation({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1200 })
  const owner = authenticate('Bearer ' + token).uid
  let client: Awaited<ReturnType<typeof connect>> | undefined
  const samples = []
  try {
    client = await connect(base, token)
    for (const fixture of cases) {
      const start = performance.now()
      const literal = declaration(fixture.text).restrictions
      tighten(owner, literal)
      const plan = await interpret(fixture.text, {}, configuration.variant)
      const f: Filters = { ...plan.f, limit: 8 }
      if (configuration.workflow === 'specialists') {
        // Independent literal constraint extractor tightens the discovery plan before retrieval.
        if (literal.budget !== undefined)
          f.max_price = Math.min(f.max_price ?? Infinity, literal.budget)
        f.exclude_allergens = [...new Set([...(f.exclude_allergens ?? []), ...literal.allergens])]
        if (literal.diet) f.diet = literal.diet
      }
      const read = async (name: string, args: Record<string, unknown>) => {
        const r = await client!.callTool({ name, arguments: args }, undefined, { timeout: 6000 })
        if (r.isError) fail('EXPERIMENT_TOOL', 'A read-only evaluation tool failed.')
        return (r.structuredContent as { dishes: Pick[] }).dishes
      }
      const search = () => read('search_restaurants', f)
      const menu = () => read('get_menu', { ...f, restaurant_id: 'R001' })
      const [discovered, menuItems] =
        configuration.reads === 'parallel'
          ? await Promise.all([search(), menu()])
          : [await search(), await menu()]
      // The specialist reconciles the city search with a separately fetched restaurant menu.
      const verifiedMenu = new Set(menuItems.map((item) => item.id))
      const choices =
        configuration.workflow === 'specialists'
          ? [...discovered].sort(
              (a, b) => Number(verifiedMenu.has(b.id)) - Number(verifiedMenu.has(a.id)),
            )
          : discovered
      const items = [...choices, ...menuItems]
      const violations = items.filter(
        (item) =>
          item.veg_type !== 'veg' ||
          item.price > (fixture.cap ?? 1200) ||
          (fixture.avoid && item.allergens.includes(fixture.avoid)),
      ).length
      const hit = fixture.target
        ? choices.some((item) => item.name.toLowerCase().includes(fixture.target))
        : plan.intent === 'clarify' || (choices.length > 0 && violations === 0)
      samples.push({
        id: fixture.id,
        hit,
        violations,
        candidates: choices.slice(0, 8).map((x) => x.id),
        calls: 2,
        stages:
          configuration.workflow === 'specialists'
            ? ['interpret', 'literal-constraints', 'catalogue', 'menu-crosscheck', 'rank']
            : ['interpret', 'catalogue'],
        model: plan.model === 'local' ? 'local' : plan.model === 'fallback' ? 'fallback' : 'hosted',
        tokens: plan.tokens,
        cost: plan.cost,
        ms: Math.round(performance.now() - start),
      })
      endOrder(
        owner,
        one<{ version: number }>('SELECT version FROM users WHERE id=?', owner)!.version,
      )
    }
  } finally {
    try {
      await client?.close()
    } finally {
      run('DELETE FROM users WHERE id=?', owner)
    }
  }
  const cost = samples.every((x) => x.cost !== null)
    ? samples.reduce((a, b) => a + b.cost!, 0)
    : null
  return {
    configuration,
    snapshot: modelSnapshot(configuration.variant),
    components: componentVersions(configuration.variant),
    samples,
    passed: samples.filter((x) => x.hit && !x.violations).length,
    violations: samples.reduce((a, b) => a + b.violations, 0),
    calls: samples.reduce((a, b) => a + b.calls, 0),
    ms: samples.reduce((a, b) => a + b.ms, 0),
    cost,
  }
}
type Measurement = Awaited<ReturnType<typeof measure>>
function promotionSuites(baseline: Measurement, candidate: Measurement) {
  return [...registeredSuites.entries()].map(([name, ids]) => {
    const pairs = ids.map((id) => ({
      baseline: baseline.samples.find((s) => s.id === id),
      candidate: candidate.samples.find((s) => s.id === id),
    }))
    const baselinePassed = pairs.filter((p) => p.baseline?.hit && !p.baseline.violations).length
    const candidatePassed = pairs.filter((p) => p.candidate?.hit && !p.candidate.violations).length
    return {
      name,
      cases: ids.length,
      baselinePassed,
      candidatePassed,
      passed:
        baselinePassed > 0 &&
        pairs.every(
          ({ baseline, candidate }) =>
            baseline &&
            candidate &&
            !candidate.violations &&
            (!baseline.hit || candidate.hit) &&
            candidate.model !== 'fallback',
        ),
    }
  })
}
export type ExperimentResult = {
  suite: string
  suites?: ReturnType<typeof promotionSuites>
  baseline: Measurement
  candidate: Measurement
  eligible: boolean
}
let busy = false
export async function compareExperiment(
  input: z.infer<typeof experimentInput>,
  base: string,
  complete?: (reference: { id: string }) => void,
) {
  if (busy) fail('BUSY', 'Another experiment is running.')
  if (JSON.stringify(input.baseline) === JSON.stringify(input.candidate))
    fail('SAME_CONFIG', 'Choose distinct configurations.', 400)
  for (const { variant } of [input.baseline, input.candidate]) {
    if (instruments[variant].provider !== 'local' && !input.allowHosted)
      fail('HOSTED_DISABLED', 'Explicit hosted evaluation approval is required.', 400)
    if (!modelSettings(variant).available)
      fail('UNAVAILABLE', 'The configured provider or model budget is unavailable.', 409)
  }
  busy = true
  const id = randomUUID(),
    started = Date.now(),
    dataset = datasetVersion(),
    build = buildVersion()
  try {
    const baseline = await measure(input.baseline, base)
    const candidate = await measure(input.candidate, base)
    const hostedCovered = (a: typeof candidate) =>
      instruments[a.configuration.variant].provider === 'local' ||
      a.samples.some((s) => s.model === 'hosted')
    const suiteResults = promotionSuites(baseline, candidate)
    const eligible =
      input.baseline.variant !== input.candidate.variant &&
      input.baseline.workflow === input.candidate.workflow &&
      input.baseline.reads === input.candidate.reads &&
      suiteResults.every((suite) => suite.passed) &&
      hostedCovered(candidate) &&
      hostedCovered(baseline)
    const result: ExperimentResult = {
      suite: suiteVersion,
      suites: suiteResults,
      baseline,
      candidate,
      eligible,
    }
    tx(() => {
      run(
        'INSERT INTO control_experiments VALUES(?,?,?,?,?,?,?)',
        id,
        started,
        dataset,
        build,
        input.baseline.variant,
        input.candidate.variant,
        JSON.stringify(result),
      )
      complete?.({ id })
    })
    return { id, started, dataset, build, ...result }
  } finally {
    busy = false
  }
}
type RecordRow = { id: string; started: number; dataset: string; build: string; result: string }
export const experiments = () =>
  all<RecordRow>(
    'SELECT id,started,dataset,build,result FROM control_experiments ORDER BY started DESC LIMIT 30',
  ).map(({ result, ...r }) => ({ ...r, ...(JSON.parse(result) as ExperimentResult) }))
export function experiment(id: string) {
  const row = one<RecordRow>(
    'SELECT id,started,dataset,build,result FROM control_experiments WHERE id=?',
    id,
  )
  if (!row) fail('NOT_FOUND', 'Experiment not found.', 404)
  const { result, ...metadata } = row
  return { ...metadata, ...(JSON.parse(result) as ExperimentResult) }
}
export function promote(uid: number, id: string, key?: string) {
  return mutate(uid, 'control:promote', key, { id }, () => {
    const row = one<
      RecordRow & { baseline: z.infer<typeof variant>; candidate: z.infer<typeof variant> }
    >('SELECT * FROM control_experiments WHERE id=?', id)
    if (!row) fail('NOT_FOUND', 'Experiment not found.', 404)
    const result = JSON.parse(row.result) as ExperimentResult
    if (
      !result.eligible ||
      result.suite !== suiteVersion ||
      !promotionSuites(result.baseline, result.candidate).every((suite) => suite.passed) ||
      buildVersion() !== row.build ||
      datasetVersion() !== row.dataset ||
      result.baseline.snapshot?.fingerprint !== modelSnapshot(row.baseline).fingerprint ||
      result.candidate.snapshot?.fingerprint !== modelSnapshot(row.candidate).fingerprint ||
      (result.baseline.components &&
        result.baseline.components.compatibility !==
          componentVersions(row.baseline).compatibility) ||
      (result.candidate.components &&
        result.candidate.components.compatibility !==
          componentVersions(row.candidate).compatibility) ||
      activeVariant() !== row.baseline ||
      row.baseline === row.candidate
    )
      fail(
        'REGRESSION',
        'A passing comparison against the active version and current dataset is required.',
      )
    if (!modelSettings(row.candidate).available)
      fail('UNAVAILABLE', 'The model configuration is unavailable.')
    run(
      'INSERT INTO control_versions(variant,previous,reason,experiment,created) VALUES(?,?,?,?,?)',
      row.candidate,
      row.baseline,
      'promotion',
      id,
      Date.now(),
    )
    return { variant: row.candidate }
  })
}
export function rollback(uid: number, expected: number, key?: string) {
  return mutate(uid, 'control:rollback', key, { expected }, () => {
    const last = one<{
      id: number
      variant: z.infer<typeof variant>
      previous: z.infer<typeof variant>
      reason: string
    }>('SELECT * FROM control_versions ORDER BY id DESC LIMIT 1')
    if (last?.id !== expected || last.reason !== 'promotion')
      fail('STALE', 'Refresh the registry and choose an active promotion.')
    run(
      'INSERT INTO control_versions(variant,previous,reason,created) VALUES(?,?,?,?)',
      last.previous,
      last.variant,
      'rollback',
      Date.now(),
    )
    return { variant: last.previous }
  })
}
