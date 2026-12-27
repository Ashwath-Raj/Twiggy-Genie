import { all, one } from '../server/db.ts'
import { metrics, type Case } from './evaluate.ts'

export function compareRunMetrics(runId: string, baselineId: string) {
  const run = one<{ dataset: string }>('SELECT dataset FROM runs WHERE id=?', runId)
  const baseline = one<{ dataset: string }>('SELECT dataset FROM runs WHERE id=?', baselineId)
  if (!run || !baseline || run.dataset !== baseline.dataset)
    return { paired: 0, reason: 'Choose two runs from the same catalogue version.', deltas: [] }
  const rows = all<{ current: string; baseline: string }>(
    `SELECT c.record AS current,b.record AS baseline
    FROM cases c JOIN cases b ON b.id=c.id AND b.run=?
    WHERE c.run=? AND json_extract(c.record,'$.input')=json_extract(b.record,'$.input')
    ORDER BY c.id`,
    baselineId,
    runId,
  )
  if (!rows.length)
    return { paired: 0, reason: 'These runs share no matched scenarios.', deltas: [] }
  const currentCases = rows.map((r) => JSON.parse(r.current) as Case)
  const baselineCases = rows.map((r) => JSON.parse(r.baseline) as Case)
  const current = metrics(currentCases)
  const previous = metrics(baselineCases)
  const fields = [
    ['Scenario success rate', current.successRate, previous.successRate, '%'],
    ['Constraint and authorization violations', current.violations, previous.violations, 'cases'],
    ['p95 latency', current.p95Ms, previous.p95Ms, 'ms'],
    ['Estimated cost per scenario', current.costPerTask, previous.costPerTask, 'USD'],
    ['Tool calls per scenario', current.averageCalls, previous.averageCalls, 'calls'],
  ] as const
  const deltas: {
    label: string
    unit: string
    current: number | null
    previous: number | null
    change: number | null
  }[] = fields.map(([label, after, before, unit]) => ({
    label,
    unit,
    previous: before === null ? null : unit === '%' ? Math.round(before * 1000) / 10 : before,
    current: after === null ? null : unit === '%' ? Math.round(after * 1000) / 10 : after,
    change:
      before === null || after === null
        ? null
        : Number(((after - before) * (unit === '%' ? 100 : 1)).toFixed(4)),
  }))
  for (const score of current.retrieval ?? []) {
    const baseline = previous.retrieval?.find((r) => r.k === score.k)
    if (!baseline || score.count !== baseline.count) continue
    for (const field of ['precision', 'recall', 'mrr', 'ndcg'] as const) {
      const a = score[field],
        b = baseline[field]
      deltas.push({
        label: 'Retrieval ' + field + '@' + score.k,
        unit: '%',
        current: a === null ? null : a * 100,
        previous: b === null ? null : b * 100,
        change: a === null || b === null ? null : Number(((a - b) * 100).toFixed(4)),
      })
    }
  }
  return {
    paired: rows.length,
    reason: '',
    deltas: deltas.map((d) => ({
      ...d,
      regression: d.change === null ? null : d.unit === '%' ? d.change < 0 : d.change > 0,
    })),
  }
}
