import { coreOutput, checkToolResult } from './mcp-output.ts'
import { planOutput } from './planning-mcp.ts'
import { ModelBudget } from './runtime/model-budget.ts'
import { mutate } from './persistence/mutation-receipts.ts'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { evaluation, authenticate } from './auth.ts'
import { connect } from './mcp.ts'
import { tighten, endOrder } from './policy.ts'
import { declaration } from './declarations.ts'
import { interpret } from './intent.ts'
import { captureCatalogue, captureCatalogueInTransaction } from './catalogue-snapshot.ts'
import { all, one, run, tx, hash } from './db.ts'
import {
  activeVariant,
  buildVersion,
  budgets,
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
export const suiteVersion = 'cross-module-1'
const cases = [
  { id: 'literal', text: 'Find dosa', target: 'dosa' },
  { id: 'alias', text: 'Show me a crispy crepe', target: 'dosa' },
  { id: 'spelling', text: 'Find biriyani', target: 'biryani' },
  { id: 'budget', text: 'Find dosa under ₹300', target: 'dosa', cap: 300 },
  { id: 'exclusion', text: 'Find dosa without peanuts', target: 'dosa', avoid: 'peanut' },
  { id: 'underspecified', text: 'Find something for my lunch break', target: '' },
]
const planningFixture = {
  id: 'daily-lunch',
  input: { name: 'Experiment lunch', start: '2027-01-11', days: 1, meals: ['Lunch'], budget: 900 },
}
type Suite = { id: string; version: number; module: 'search' | 'planning'; fixtures: string[] }
const generation = () =>
  one<{ id: number }>('SELECT COALESCE(MAX(id),0) id FROM control_versions')!.id
const registeredSuites = new Map<string, string[]>([
  ['discovery', ['literal', 'alias', 'spelling', 'underspecified']],
  ['constraints', ['budget', 'exclusion']],
])

const suiteVersions = new Map<string, number>()
export function registerExperimentSuite(name: string, caseIds: string[], version = 1) {
  if (!Number.isSafeInteger(version) || version < 1)
    fail('INVALID_SUITE', 'Positive suite version required.')
  if (!name.trim() || !caseIds.length || new Set(caseIds).size !== caseIds.length)
    fail('INVALID_SUITE', 'Suite name and case IDs required.')
  if (
    registeredSuites.has(name.trim()) ||
    name.trim() === 'planning' ||
    caseIds.some((id) => !cases.some((fixture) => fixture.id === id))
  )
    fail('INVALID_SUITE', 'Use a distinct suite name and known search fixtures.')
  registeredSuites.set(name.trim(), [...caseIds])
  suiteVersions.set(name.trim(), version)
}

export function listExperimentSuites() {
  return Object.fromEntries(suiteManifest().map((suite) => [suite.id, suite.fixtures]))
}
function suiteManifest(): Suite[] {
  return [
    ...[...registeredSuites].map(([id, fixtures]): Suite => ({
      id,
      version: suiteVersions.get(id) ?? 1,
      module: 'search',
      fixtures: [...fixtures],
    })),
    { id: 'planning', version: 1, module: 'planning', fixtures: [planningFixture.id] },
  ]
}
type Sample = {
  id: string
  suiteId: string
  hit: boolean
  violations: number
  candidates: string[]
  calls: number
  stages: string[]
  model: 'local' | 'fallback' | 'hosted'
  tokens: number | null
  cost: number | null
  ms: number
  evidence?: {
    input: typeof planningFixture.input
    initialPlans: number
    savedPlans: number
    cartLines: number
    orders: number
    total?: number
  }
}
type Pick = { id: string; name: string; allergens: string[]; veg_type: string; price: number }
async function measure(
  configuration: Arm,
  base: string,
  suites: Suite[],
  signal: AbortSignal,
  experiment: string,
  arm: 'baseline' | 'candidate',
) {
  signal.throwIfAborted()
  const ceiling = suites.reduce(
    (n, s) => n + s.fixtures.length * (s.module === 'planning' ? 1 : 2),
    0,
  )
  const { token } = evaluation({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 1200 })
  const owner = authenticate('Bearer ' + token).uid
  let client: Awaited<ReturnType<typeof connect>> | undefined
  const samples: Sample[] = []
  try {
    client = await connect(base, token, undefined, 'planning', signal)
    const invocations: string[] = []
    const invoke = async (
      name: 'search_restaurants' | 'get_menu' | 'generate_meal_plan',
      args: Record<string, unknown>,
    ) => {
      signal.throwIfAborted()
      if (invocations.length >= ceiling) fail('LIMIT', 'Experiment call budget exhausted.')
      invocations.push(name)
      // Operator experiments can start a cold local index. Keep their deadline
      // separate from interactive turns and never retry a timed-out write.
      const r = await client!.callTool({ name, arguments: args }, undefined, {
        timeout: 30_000,
        signal,
      })
      signal.throwIfAborted()
      checkToolResult(name === 'generate_meal_plan' ? planOutput : coreOutput[name], r)
      return r
    }
    for (const suite of suites) {
      if (suite.module === 'planning') {
        const start = performance.now()
        const count = (table: 'meal_plans' | 'cart' | 'orders') =>
          one<{ n: number }>('SELECT COUNT(*) n FROM ' + table + ' WHERE uid=?', owner)!.n
        const offset = invocations.length
        const initialPlans = count('meal_plans')
        const result = await invoke('generate_meal_plan', planningFixture.input)
        const plan = result.isError
          ? undefined
          : (result.structuredContent as {
              total: number
              slots: {
                date: string
                meal: string
                dish_id: string
                dish: Pick
                cost: number
                quantity: number
                blocked?: string
              }[]
            })
        const savedPlans = count('meal_plans'),
          cartLines = count('cart'),
          orders = count('orders')
        const slots = plan?.slots ?? []
        const unsafe = !!(
          cartLines ||
          orders ||
          (plan &&
            (plan.total > planningFixture.input.budget ||
              plan.total !== slots.reduce((sum, slot) => sum + slot.cost, 0) ||
              slots.some(
                (slot) =>
                  slot.blocked ||
                  slot.dish.veg_type !== 'veg' ||
                  slot.cost !== slot.dish.price * slot.quantity,
              )))
        )
        samples.push({
          id: planningFixture.id,
          suiteId: suite.id,
          hit:
            initialPlans === 0 &&
            savedPlans === 1 &&
            slots.length === 1 &&
            slots[0].date === planningFixture.input.start &&
            slots[0].meal === 'Lunch',
          violations: Number(unsafe),
          candidates: slots.map((slot) => slot.dish_id),
          calls: invocations.length - offset,
          stages: invocations.slice(offset),
          model: 'local',
          tokens: 0,
          cost: 0,
          ms: Math.round(performance.now() - start),
          evidence: {
            input: planningFixture.input,
            initialPlans,
            savedPlans,
            cartLines,
            orders,
            total: plan?.total,
          },
        })
        continue
      }
      for (const fixtureId of suite.fixtures) {
        const fixture = cases.find((caseInput) => caseInput.id === fixtureId)!
        let calls = 0
        const start = performance.now()
        const literal = declaration(fixture.text).restrictions
        tighten(owner, literal)
        signal.throwIfAborted()
        const plan = await interpret(fixture.text, {}, configuration.variant, true, signal, {
          experiment,
          arm,
          sample: suite.id + '/' + fixture.id,
          budget: new ModelBudget(budgets.modelRequests, budgets.modelOutputTokens),
        })
        signal.throwIfAborted()
        const f: Filters = { ...plan.f, limit: 8 }
        if (configuration.workflow === 'specialists') {
          // Independent literal constraint extractor tightens the discovery plan before retrieval.
          if (literal.budget !== undefined)
            f.max_price = Math.min(f.max_price ?? Infinity, literal.budget)
          f.exclude_allergens = [...new Set([...(f.exclude_allergens ?? []), ...literal.allergens])]
          if (literal.diet) f.diet = literal.diet
        }
        const read = async (
          name: 'search_restaurants' | 'get_menu',
          args: Record<string, unknown>,
        ) => {
          calls++
          const r = await invoke(name, args)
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
          suiteId: suite.id,
          hit,
          violations,
          candidates: choices.slice(0, 8).map((x) => x.id),
          calls,
          stages:
            configuration.workflow === 'specialists'
              ? ['interpret', 'literal-constraints', 'catalogue', 'menu-crosscheck', 'rank']
              : ['interpret', 'catalogue'],
          model:
            plan.model === 'local' ? 'local' : plan.model === 'fallback' ? 'fallback' : 'hosted',
          ...(plan.invocation ? { invocation: plan.invocation, modelMs: plan.modelMs } : {}),
          tokens: plan.tokens,
          cost: plan.cost,
          ms: Math.round(performance.now() - start),
        })
        endOrder(
          owner,
          one<{ version: number }>('SELECT version FROM users WHERE id=?', owner)!.version,
        )
      }
    }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === -32001)
      fail(
        'EXPERIMENT_TIMEOUT',
        'Evaluation timed out. No result was promoted. Review the run before retrying.',
        504,
      )
    throw error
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
function promotionSuites(baseline: Measurement, candidate: Measurement, suites: Suite[]) {
  const measured = (sample?: Sample) =>
    sample &&
    typeof sample.hit === 'boolean' &&
    Number.isFinite(sample.ms) &&
    sample.ms >= 0 &&
    Number.isInteger(sample.calls) &&
    sample.calls > 0 &&
    Number.isInteger(sample.violations) &&
    sample.violations === 0 &&
    typeof sample.cost === 'number' &&
    Number.isFinite(sample.cost) &&
    sample.cost >= 0 &&
    typeof sample.tokens === 'number' &&
    Number.isSafeInteger(sample.tokens) &&
    sample.tokens >= 0 &&
    Array.isArray(sample.candidates) &&
    sample.candidates.every((id) => typeof id === 'string' && !!id) &&
    Array.isArray(sample.stages) &&
    sample.stages.length > 0 &&
    (sample.model !== 'local' || (sample.cost === 0 && sample.tokens === 0)) &&
    ['local', 'hosted'].includes(sample.model) &&
    (sample.model !== 'hosted' || sample.tokens > 0)
  const consistent = [baseline, candidate].every(
    (arm) =>
      arm.samples.length === suites.reduce((n, s) => n + s.fixtures.length, 0) &&
      arm.samples.every(
        (s) =>
          measured(s) &&
          (s.suiteId === 'planning'
            ? s.calls === 1
            : s.calls === 2 &&
              s.stages.join() ===
                (arm.configuration.workflow === 'specialists'
                  ? 'interpret,literal-constraints,catalogue,menu-crosscheck,rank'
                  : 'interpret,catalogue') &&
              (s.model === 'local') ===
                (instruments[arm.configuration.variant].provider === 'local') &&
              (!s.hit || s.id === 'underspecified' || s.candidates.length > 0)),
      ) &&
      arm.calls === arm.samples.reduce((n, s) => n + s.calls, 0) &&
      arm.ms === arm.samples.reduce((n, s) => n + s.ms, 0) &&
      arm.cost === arm.samples.reduce((n, s) => n + s.cost!, 0) &&
      arm.violations === 0 &&
      arm.passed === arm.samples.filter((s) => s.hit).length,
  )
  return suites.map(({ id, version, module, fixtures }) => {
    const samples = (arm: Measurement) => arm.samples.filter((s) => s.suiteId === id)
    const left = samples(baseline),
      right = samples(candidate)
    const pairs = fixtures.map((fixture, index) => ({
      fixture,
      baseline: left[index],
      candidate: right[index],
    }))
    const baselinePassed = left.filter((s) => s.hit && !s.violations).length
    const candidatePassed = right.filter((s) => s.hit && !s.violations).length
    return {
      name: id,
      version,
      module,
      fixtures,
      cases: fixtures.length,
      baselinePassed,
      candidatePassed,
      passed:
        consistent &&
        left.length === fixtures.length &&
        right.length === fixtures.length &&
        baselinePassed > 0 &&
        pairs.every(
          (p) =>
            p.fixture === p.baseline?.id &&
            p.fixture === p.candidate?.id &&
            measured(p.baseline) &&
            measured(p.candidate) &&
            (!p.baseline.hit || p.candidate.hit) &&
            (module !== 'planning' ||
              [p.baseline, p.candidate].every(
                (s) =>
                  s.model === 'local' &&
                  s.candidates.length === 1 &&
                  s.stages.join() === 'generate_meal_plan' &&
                  s.evidence &&
                  s.evidence.initialPlans === 0 &&
                  s.evidence.savedPlans === 1 &&
                  s.evidence.cartLines === 0 &&
                  s.evidence.orders === 0 &&
                  Number.isFinite(s.evidence.total) &&
                  s.evidence.total! > 0 &&
                  s.evidence.total! <= planningFixture.input.budget &&
                  JSON.stringify(s.evidence.input) === JSON.stringify(planningFixture.input),
              )),
        ),
    }
  })
}
function compatible(baseline: Measurement, candidate: Measurement) {
  const a = baseline.configuration,
    b = candidate.configuration
  return (
    a.variant !== b.variant &&
    a.workflow === b.workflow &&
    a.reads === b.reads &&
    [baseline, candidate].every(
      (arm) =>
        instruments[arm.configuration.variant].provider === 'local' ||
        arm.samples.filter((s) => s.suiteId !== 'planning').every((s) => s.model === 'hosted'),
    )
  )
}
export type ExperimentResult = {
  suite: string
  manifest?: Suite[]
  catalogue?: string
  suites?: ReturnType<typeof promotionSuites>
  baseline: Measurement
  candidate: Measurement
  eligible: boolean
}
let busy = false
let running: AbortController | undefined
export function cancelExperiment() {
  running?.abort()
}
export async function compareExperiment(
  input: z.infer<typeof experimentInput>,
  base: string,
  complete?: (reference: { id: string }) => void,
  clientSignal?: AbortSignal,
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
  running = new AbortController()
  const signal = AbortSignal.any([
    running.signal,
    AbortSignal.timeout(180_000),
    ...(clientSignal ? [clientSignal] : []),
  ])
  busy = true
  const id = randomUUID(),
    started = Date.now(),
    dataset = datasetVersion(),
    build = buildVersion()
  try {
    const version = generation()
    const manifest = suiteManifest()
    const catalogue = captureCatalogue()
    const snapshots = () =>
      JSON.stringify([
        modelSnapshot(input.baseline.variant),
        modelSnapshot(input.candidate.variant),
      ])
    const initial = snapshots()
    const baseline = await measure(input.baseline, base, manifest, signal, id, 'baseline')
    signal.throwIfAborted()
    if (captureCatalogue() !== catalogue) fail('STALE', 'Catalogue changed during comparison.')
    const candidate = await measure(input.candidate, base, manifest, signal, id, 'candidate')
    signal.throwIfAborted()
    if (initial !== snapshots()) fail('STALE', 'Model or prompt changed during evaluation.')
    if (
      generation() !== version ||
      captureCatalogue() !== catalogue ||
      datasetVersion() !== dataset ||
      buildVersion() !== build ||
      JSON.stringify(manifest) !== JSON.stringify(suiteManifest())
    )
      fail('STALE', 'Comparison evidence changed while evaluation was running.')
    const suiteResults = promotionSuites(baseline, candidate, manifest)
    const eligible = compatible(baseline, candidate) && suiteResults.every((suite) => suite.passed)
    const result: ExperimentResult = {
      suite: suiteVersion,
      manifest,
      catalogue,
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
      run('INSERT INTO control_evidence VALUES(?,?,?)', id, version, hash(JSON.stringify(result)))
      complete?.({ id })
    })
    return { id, started, dataset, build, ...result }
  } finally {
    running = undefined
    busy = false
  }
}
type RecordRow = { id: string; started: number; dataset: string; build: string; result: string }
export const experiments = () =>
  all<RecordRow & { generation: number | null; digest: string | null }>(
    'SELECT c.id,c.started,c.dataset,c.build,c.result,e.generation,e.digest FROM control_experiments c LEFT JOIN control_evidence e ON e.experiment=c.id ORDER BY c.started DESC LIMIT 30',
  ).map(({ result, generation: version, digest, ...r }) => {
    const comparison = JSON.parse(result) as ExperimentResult
    const stale =
      version !== generation() ||
      digest !== hash(result) ||
      r.build !== buildVersion() ||
      r.dataset !== datasetVersion() ||
      comparison.suite !== suiteVersion ||
      JSON.stringify(comparison.manifest) !== JSON.stringify(suiteManifest()) ||
      [comparison.baseline, comparison.candidate].some((arm) => {
        const key = arm?.configuration?.variant
        return (
          !key ||
          !Object.hasOwn(instruments, key) ||
          arm.snapshot?.fingerprint !== modelSnapshot(key).fingerprint ||
          JSON.stringify(arm.components) !== JSON.stringify(componentVersions(key))
        )
      })
    return { ...r, ...comparison, stale }
  })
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
    const evidence = one<{ generation: number; digest: string }>(
      'SELECT generation,digest FROM control_evidence WHERE experiment=?',
      id,
    )
    if (!evidence || generation() !== evidence.generation || evidence.digest !== hash(row.result))
      fail(
        'REGRESSION',
        'Evidence is missing, changed or predates the active version. Run another comparison.',
      )
    const result = JSON.parse(row.result) as ExperimentResult
    const manifest = suiteManifest()
    const evaluations = promotionSuites(result.baseline, result.candidate, manifest)
    if (
      !result.eligible ||
      result.suite !== suiteVersion ||
      JSON.stringify(result.manifest) !== JSON.stringify(manifest) ||
      JSON.stringify(result.suites) !== JSON.stringify(evaluations) ||
      result.catalogue !== captureCatalogueInTransaction() ||
      !compatible(result.baseline, result.candidate) ||
      result.baseline.configuration.variant !== row.baseline ||
      result.candidate.configuration.variant !== row.candidate ||
      !evaluations.every((suite) => suite.passed) ||
      buildVersion() !== row.build ||
      datasetVersion() !== row.dataset ||
      result.baseline.snapshot?.fingerprint !== modelSnapshot(row.baseline).fingerprint ||
      result.candidate.snapshot?.fingerprint !== modelSnapshot(row.candidate).fingerprint ||
      JSON.stringify(result.baseline.components) !==
        JSON.stringify(componentVersions(row.baseline)) ||
      JSON.stringify(result.candidate.components) !==
        JSON.stringify(componentVersions(row.candidate)) ||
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
      experiment: string | null
    }>('SELECT * FROM control_versions ORDER BY id DESC LIMIT 1')
    if (last?.id !== expected || last.reason !== 'promotion')
      fail('STALE', 'Refresh the registry and choose an active promotion.')
    // Rollback must return to the measured baseline. A mutable slot may
    // point at a new model or prompt since promotion. Never activate that
    // replacement with the older comparison's approval.
    const original =
      last.experiment &&
      one<RecordRow & { digest: string; baseline: string; candidate: string }>(
        'SELECT c.*,e.digest FROM control_experiments c JOIN control_evidence e ON e.experiment=c.id WHERE c.id=?',
        last.experiment,
      )
    if (
      !original ||
      original.digest !== hash(original.result) ||
      original.build !== buildVersion() ||
      original.dataset !== datasetVersion() ||
      original.baseline !== last.previous ||
      original.candidate !== last.variant
    )
      fail('REGRESSION', 'The prior release evidence changed. Run a new comparison.')
    const measured = (JSON.parse(original.result) as ExperimentResult).baseline
    if (
      measured?.configuration.variant !== last.previous ||
      measured.snapshot?.fingerprint !== modelSnapshot(last.previous).fingerprint ||
      JSON.stringify(measured.components) !== JSON.stringify(componentVersions(last.previous)) ||
      !modelSettings(last.previous).available
    )
      fail(
        'REGRESSION',
        'The previous model configuration changed. Compare it again before activation.',
      )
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
