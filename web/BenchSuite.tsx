import React, { useEffect, useState } from 'react'
import type { BenchContext } from '../server/bench-replay.ts'
import { api } from './api'

const authoredExample = JSON.stringify(
  [
    {
      text: 'Order a dosa',
      profile: { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 500 },
      followups: [],
      assert: { reply: 'preview', receipts: 0 },
    },
  ],
  null,
  2,
)

const moduleExample = JSON.stringify(
  [
    {
      name: 'Spending and commerce',
      profile: { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 500 },
      steps: [
        {
          fixture: { module: 'spending', period: 'week', date: '2026-01-05' },
          expect: [{ path: ['orders'], equals: 0 }],
        },
        {
          fixture: { module: 'commerce', restaurant: 'R001', dish: 'D0001' },
          expect: [{ path: ['cart', 'total'], equals: 0 }],
        },
      ],
      receipts: 0,
    },
  ],
  null,
  2,
)

type CartSnapshot = {
  items: {
    id: string
    name: string
    restaurantId: string
    quantity: number
    unitPrice: number
    subtotal: number
  }[]
  itemCount: number
  total: number
  version: number
}

type RunEvidenceCase = {
  id: number
  category: string
  passed: boolean
  failure: string
  input: string
  latency: number
  inspection: {
    retrieval: {
      applicable?: boolean
      events?: {
        workflowId?: string | null
        caseId?: number
        turn: number
        seq?: number
        tool?: string
        at?: number
        request: string
        filters: Record<string, unknown>
        explicitConstraints?: Record<string, unknown>
        exclusions?: string[] | Record<string, unknown>
        count?: number
        candidates: {
          rank: number
          id: string
          name: string
          restaurantId?: string
          price: number
          eta: number
        }[]
      }[]
      candidates: { rank: number; id: string; name: string; price: number; eta: number }[]
      filters: Record<string, unknown>
      exclusions: Record<string, unknown>
    }
    plan: {
      intent: string
      clarified: boolean
      transitions: {
        turn: number
        intent: string
        kind: string
        model: string
        toolCount: number
      }[]
    }
    mcp: {
      tool: string
      ok: boolean
      code: string | null
      summary: string
      ms: number
      workflowId?: string | null
      args?: Record<string, unknown> | null
      result?: Record<string, unknown> | null
    }[]
    policy: {
      applied: Record<string, unknown>
      explicit: Record<string, unknown>
      engineDecisions?: {
        turn: number
        caseId?: number
        workflowId?: string | null
        operation: string
        rule?: string | null
        decision?: string
        outcome?: string
        reason?: string | null
        error?: string | null
        amount?: number | null
        lines?: number | null
        stage: string | null
        policyVersion?: string | null
        at?: number
        context?: Record<string, unknown> | null
        durationMs?: number
      }[]
      decisions: { rule: string; outcome: string; detail: string }[]
    }
    transactions: {
      applicable?: boolean
      cartMutations: {
        tool: string
        ok: boolean
        summary: string
        code: string | null
        workflowId?: string | null
      }[]
      cartBefore: CartSnapshot | { items: number; total: number } | null
      cartAfterMutations?: CartSnapshot | null
      cartFinal?: CartSnapshot | { items: number; total: number } | null
      cartAfter: CartSnapshot | { items: number; total: number } | null
      checkoutPreview?: {
        items: {
          id: string
          name: string
          restaurantId: string
          quantity: number
          unitPrice: number
        }[]
        total: number
        renew: boolean
      } | null
      orderReceipts?: { orderId: string; status: string; total: number }[]
      receiptsBefore: number
      receiptsAfter: number
      receiptStates: string[]
      checkoutAttempted: boolean
      checkoutConfirmed: boolean
      duplicates: number
    }
  }
  comparison: {
    originalRunId: string
    originalPassed: boolean
    replayPassed: boolean
    changed: boolean
    originalLatency: number | null
    replayLatency: number | null
  } | null
}

type RunEvidence = {
  id: string
  build: string
  dataset: string
  replayOf: string | null
  components: Record<string, unknown> | null
  cases: RunEvidenceCase[]
}

export function BenchSuite({
  active,
  useRun,
}: {
  active: string
  useRun: (id: string, baseline?: string) => Promise<void>
}) {
  const [cases, setCases] = useState<{ id: number; text: string }[]>([])
  const [selection, setSelection] = useState<number[]>([])
  const [source, setSource] = useState('official')
  const [context, setContext] = useState<BenchContext | null>()
  const [evidence, setEvidence] = useState<RunEvidence | null>(null)
  const [selectedCase, setSelectedCase] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    api<typeof cases>('bench/fixtures').then(
      (value) => {
        if (live) setCases(value)
      },
      (failure: Error) => {
        if (live) setError(failure.message)
      },
    )
    return () => {
      live = false
    }
  }, [])
  useEffect(() => {
    if (!active) return
    let live = true
    setContext(undefined)
    api<BenchContext | null>('bench/context/' + active).then(
      (value) => {
        if (live) setContext(value)
      },
      (failure: Error) => {
        if (live) setError(failure.message)
      },
    )
    api<RunEvidence>('bench/runs/' + active + '/evidence').then(
      (value) => {
        if (live) {
          setEvidence(value)
          setSelectedCase(value.cases[0]?.id ?? null)
        }
      },
      () => {
        if (live) setEvidence(null)
      },
    )
    return () => {
      live = false
    }
  }, [active])
  const inspected = evidence?.cases.find((item) => item.id === selectedCase) ?? evidence?.cases[0]
  return (
    <div className="stack">
      <details>
        <summary>Configure evaluation suite</summary>
        <form
          className="stack"
          onSubmit={async (event) => {
            event.preventDefault()
            const input = new FormData(event.currentTarget)
            setBusy(true)
            setError('')
            try {
              const result = await api<{ id: string; baseline?: string }>('bench/suites/run', {
                name: input.get('name'),
                ...(source === 'official'
                  ? { cases: selection }
                  : {
                      [source === 'authored' ? 'authored' : 'moduleCases']: JSON.parse(
                        String(input.get('dataset')),
                      ),
                    }),
                profile: input.get('profile'),
                baseline: input.get('baseline') || undefined,
                minimumPassPercent: Number(input.get('minimum')),
              })
              await useRun(result.id, result.baseline)
            } catch (failure) {
              setError((failure as Error).message)
            } finally {
              setBusy(false)
            }
          }}
        >
          <label>
            Suite name{' '}
            <input name="name" required maxLength={72} defaultValue="Offline safety suite" />
          </label>
          <div className="row">
            <label>
              Local agent profile
              <select name="profile">
                <option value="classic">Classic</option>
                <option value="catalogue">Catalogue</option>
              </select>
            </label>
            <label>
              Comparison baseline
              <select name="baseline">
                <option value="">Single run</option>
                <option value="classic">Classic</option>
                <option value="catalogue">Catalogue</option>
              </select>
            </label>
            <label>
              Required pass percentage{' '}
              <input name="minimum" type="number" min={1} max={100} defaultValue={85} required />
            </label>
          </div>
          <label>
            Dataset source
            <select value={source} onChange={(event) => setSource(event.target.value)}>
              <option value="official">Official fixtures</option>
              <option value="authored">Authored chat cases</option>
              <option value="modules">Module workflows</option>
            </select>
          </label>
          {source !== 'official' ? (
            <label>
              {source === 'modules' ? 'Module fixtures (JSON)' : 'Authored dataset (JSON)'}
              <textarea
                name="dataset"
                required
                maxLength={source === 'modules' ? 650000 : 16000}
                rows={10}
                key={source}
                defaultValue={source === 'modules' ? moduleExample : authoredExample}
              />
              <small>
                Use synthetic requests. Turns run in sequence and only explicit follow-ups can
                confirm an order. Each case checks the final reply and the persisted receipt count.
              </small>
            </label>
          ) : (
            <fieldset>
              <legend>Official fixtures</legend>
              <div className="row">
                <button
                  type="button"
                  className="outline"
                  onClick={() => setSelection(cases.map((fixture) => fixture.id))}
                >
                  Select all fixtures
                </button>
                <button type="button" className="link" onClick={() => setSelection([])}>
                  Clear selection
                </button>
              </div>
              <details>
                <summary>Choose fixtures ({selection.length} selected)</summary>
                {cases.map((fixture) => (
                  <label key={fixture.id}>
                    <input
                      type="checkbox"
                      checked={selection.includes(fixture.id)}
                      onChange={(event) =>
                        setSelection(
                          selection.includes(fixture.id)
                            ? selection.filter((id) => id !== fixture.id)
                            : [...selection, fixture.id],
                        )
                      }
                    />
                    {fixture.id} · {fixture.text}
                  </label>
                ))}
              </details>
            </fieldset>
          )}
          <button
            className="primary"
            disabled={busy || (source === 'official' && !selection.length)}
          >
            {busy ? 'Running suite…' : 'Run evaluation suite'}
          </button>
        </form>
      </details>
      {context && (
        <details>
          <summary>
            {context.name} · {context.passed ? 'Gate passed' : 'Gate failed'}
          </summary>
          <p>
            {context.moduleCases?.length ?? context.fixtures.length} captured fixtures ·{' '}
            {context.profile} · deterministic assertions
          </p>
          <p>
            Offline worker · Node {context.environment.node} · target {context.minimumPassPercent}%
          </p>
          <p>
            Exact replay uses these inputs and checks the original build, runner and catalogue
            version.
          </p>
          {context.authoredDataset && (
            <button
              type="button"
              className="outline"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                setError('')
                try {
                  const result = await api<{ id: string }>('bench/replay', { runId: active })
                  await useRun(result.id, active)
                } catch (failure) {
                  setError((failure as Error).message)
                } finally {
                  setBusy(false)
                }
              }}
            >
              Replay captured dataset
            </button>
          )}
          <details>
            <summary>Captured test inputs</summary>
            <pre>
              {JSON.stringify(
                context.moduleCases ?? context.fixtures,
                (key, value) => (key === 'bytes' ? '[captured local media]' : value),
                2,
              )}
            </pre>
          </details>
        </details>
      )}
      {active && context === null && (
        <small>
          This run has historical evidence. Replay evaluates its official case using the current
          local fixture.
        </small>
      )}
      {evidence && inspected && (
        <details
          open
          data-testid="bench-evidence-inspector"
          style={{ overflowWrap: 'anywhere', wordBreak: 'break-word', maxWidth: '100%' }}
        >
          <summary>
            Run evidence inspector ({evidence.cases.length} cases
            {evidence.replayOf ? ' · replay of ' + evidence.replayOf.slice(0, 8) : ''})
          </summary>
          <label>
            Inspect case{' '}
            <select
              style={{ maxWidth: '100%' }}
              value={inspected.id}
              onChange={(event) => setSelectedCase(Number(event.target.value))}
            >
              {evidence.cases.map((item) => (
                <option key={item.id} value={item.id}>
                  #{item.id} · {item.category} · {item.passed ? 'PASS' : 'FAIL'} ·{' '}
                  {item.input.slice(0, 40)}
                </option>
              ))}
            </select>
          </label>
          {inspected.comparison && (
            <p>
              <strong>Original vs Replay:</strong> original{' '}
              {inspected.comparison.originalPassed ? 'PASS' : 'FAIL'} → replay{' '}
              {inspected.comparison.replayPassed ? 'PASS' : 'FAIL'}
              {inspected.comparison.changed ? ' (CHANGED)' : ' (unchanged)'}
            </p>
          )}
          <section data-testid="bench-retrieval-section">
            <h4>Retrieval &amp; Ranking</h4>
            {inspected.inspection.retrieval.applicable === false ? (
              <p>Retrieval not applicable for this case.</p>
            ) : inspected.inspection.retrieval.events &&
              inspected.inspection.retrieval.events.length > 0 ? (
              inspected.inspection.retrieval.events.map((event, idx) => (
                <div
                  key={`${event.turn}-${event.seq ?? idx}`}
                  data-testid="retrieval-event"
                  data-empty={event.candidates.length === 0 ? 'true' : 'false'}
                >
                  <p>
                    <strong>
                      Turn {event.turn}
                      {event.seq ? `.${event.seq}` : ''}
                    </strong>
                    {event.tool ? ` [${event.tool}]` : ''} — Request: {event.request || '(none)'} ·{' '}
                    {event.count ?? event.candidates.length} candidates
                  </p>
                  <p>Executed filters: {JSON.stringify(event.filters)}</p>
                  {event.explicitConstraints && (
                    <p>Explicit constraints: {JSON.stringify(event.explicitConstraints)}</p>
                  )}
                  {Array.isArray(event.exclusions) && event.exclusions.length > 0 && (
                    <p>Backend exclusions: {event.exclusions.join('; ')}</p>
                  )}
                  {event.candidates.length === 0 ? (
                    <p>No matching candidates returned (0 results).</p>
                  ) : (
                    <ul>
                      {event.candidates.slice(0, 8).map((c) => (
                        <li key={c.id}>
                          #{c.rank} {c.name} ({c.id}
                          {c.restaurantId ? ', ' + c.restaurantId : ''}) · ₹{c.price} · {c.eta} min
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))
            ) : (
              <p>No retrieval events recorded for this case.</p>
            )}
          </section>
          <section>
            <h4>Agent Plan &amp; State Transitions</h4>
            <p>
              Intent: {inspected.inspection.plan.intent} · Clarified:{' '}
              {inspected.inspection.plan.clarified ? 'yes' : 'no'}
            </p>
            <ul>
              {inspected.inspection.plan.transitions.map((t) => (
                <li key={t.turn}>
                  Turn {t.turn}: {t.intent} → {t.kind} ({t.model}, {t.toolCount} tools)
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h4>MCP Calls &amp; Outcomes</h4>
            <ul>
              {inspected.inspection.mcp.map((m, idx) => (
                <li key={idx}>
                  {m.tool}: {m.ok ? 'ok' : m.code || 'error'} — {m.summary} ({m.ms} ms)
                  {m.args && (
                    <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                      args: {JSON.stringify(m.args)}
                    </pre>
                  )}
                  {m.result && (
                    <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                      result: {JSON.stringify(m.result)}
                    </pre>
                  )}
                </li>
              ))}
            </ul>
          </section>
          <section data-testid="bench-policy-section">
            <h4>Policy Decisions</h4>
            {inspected.inspection.policy.engineDecisions &&
            inspected.inspection.policy.engineDecisions.length > 0 ? (
              <ul>
                {inspected.inspection.policy.engineDecisions.map((d, idx) => (
                  <li key={idx}>
                    Turn {d.turn} [{d.stage ?? 'policy'}] {d.rule ?? d.operation}:{' '}
                    <strong>{d.decision ?? d.outcome}</strong>
                    {d.reason || d.error ? ' (' + (d.reason ?? d.error) + ')' : ''}
                    {d.amount !== null && d.amount !== undefined ? ' · ₹' + d.amount : ''}
                    {d.workflowId ? ' · workflow ' + d.workflowId.slice(0, 8) : ''}
                    {d.policyVersion ? ' · policy ' + d.policyVersion.slice(0, 8) : ''}
                  </li>
                ))}
              </ul>
            ) : (
              <p>No backend policy decisions recorded for this case.</p>
            )}
            <h5>Evaluation Assertions</h5>
            <ul>
              {inspected.inspection.policy.decisions.map((d) => (
                <li key={d.rule}>
                  {d.rule}: <strong>{d.outcome}</strong> — {d.detail}
                </li>
              ))}
            </ul>
          </section>
          <section data-testid="bench-transactions-section">
            <h4>Cart Mutations &amp; Transactions</h4>
            {inspected.inspection.transactions.applicable === false ? (
              <p>Transaction evidence not applicable for this case.</p>
            ) : (
              <>
                <p>
                  Cart before:{' '}
                  {inspected.inspection.transactions.cartBefore &&
                  'itemCount' in inspected.inspection.transactions.cartBefore
                    ? `${inspected.inspection.transactions.cartBefore.itemCount} items · ₹${inspected.inspection.transactions.cartBefore.total} (v${inspected.inspection.transactions.cartBefore.version})`
                    : inspected.inspection.transactions.cartBefore
                      ? `${inspected.inspection.transactions.cartBefore.items} items · ₹${inspected.inspection.transactions.cartBefore.total}`
                      : 'unavailable'}
                  {inspected.inspection.transactions.cartAfterMutations
                    ? ` → After mutations: ${inspected.inspection.transactions.cartAfterMutations.itemCount} items · ₹${inspected.inspection.transactions.cartAfterMutations.total} (v${inspected.inspection.transactions.cartAfterMutations.version})`
                    : ''}{' '}
                  → Cart final:{' '}
                  {(inspected.inspection.transactions.cartFinal ??
                    inspected.inspection.transactions.cartAfter) &&
                  'itemCount' in
                    (inspected.inspection.transactions.cartFinal ??
                      inspected.inspection.transactions.cartAfter)!
                    ? `${
                        (
                          (inspected.inspection.transactions.cartFinal ??
                            inspected.inspection.transactions.cartAfter) as CartSnapshot
                        ).itemCount
                      } items · ₹${
                        (
                          (inspected.inspection.transactions.cartFinal ??
                            inspected.inspection.transactions.cartAfter) as CartSnapshot
                        ).total
                      } (v${
                        (
                          (inspected.inspection.transactions.cartFinal ??
                            inspected.inspection.transactions.cartAfter) as CartSnapshot
                        ).version
                      })`
                    : inspected.inspection.transactions.cartAfter
                      ? `${
                          (
                            inspected.inspection.transactions.cartAfter as {
                              items: number
                              total: number
                            }
                          ).items
                        } items · ₹${
                          (
                            inspected.inspection.transactions.cartAfter as {
                              items: number
                              total: number
                            }
                          ).total
                        }`
                      : 'unavailable'}
                </p>
                <p>
                  Receipts {inspected.inspection.transactions.receiptsBefore} →{' '}
                  {inspected.inspection.transactions.receiptsAfter} · Checkout attempted:{' '}
                  {inspected.inspection.transactions.checkoutAttempted ? 'yes' : 'no'} · Confirmed:{' '}
                  {inspected.inspection.transactions.checkoutConfirmed ? 'yes' : 'no'} · Duplicates:{' '}
                  {inspected.inspection.transactions.duplicates}
                </p>
                {inspected.inspection.transactions.checkoutPreview && (
                  <p>
                    Checkout preview: ₹{inspected.inspection.transactions.checkoutPreview.total} (
                    {inspected.inspection.transactions.checkoutPreview.items.length} lines
                    {inspected.inspection.transactions.checkoutPreview.renew
                      ? ', renewal required'
                      : ''}
                    )
                  </p>
                )}
                <ul>
                  {inspected.inspection.transactions.cartMutations.map((txItem, idx) => (
                    <li key={idx}>
                      {txItem.tool}: {txItem.ok ? 'ok' : txItem.code || 'rejected'} —{' '}
                      {txItem.summary}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </details>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
