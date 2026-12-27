import { useRead } from './ReadStatus'
import { CatalogueVersions } from './CatalogueVersions'
import React, { useState } from 'react'
import Memory from './Memory'
import { Bench } from './panels'
import { RetrievalExplorer } from './Discovery'
import KnowledgeGraph from './KnowledgeGraph'
import { api } from './api'
import type { ControlData, StepList, Investigation } from '../server/control.ts'
import type { ProfileKey } from '../server/control-runtime.ts'

const views = {
  workflows: 'Workflows',
  policy: 'Policy decisions',
  experiments: 'Experiments',
  registry: 'Model registry',
  retrieval: 'Retrieval explorer',
  graph: 'Knowledge graph',
  memory: 'My memory',
  evaluations: 'Evaluation centre',
  storage: 'Storage and recovery',
} as const
type Arm = {
  variant: ProfileKey
  workflow: 'single' | 'specialists'
  reads: 'sequential' | 'parallel'
}
function ConfigFields({
  label,
  value,
  onChange,
  data,
}: {
  label: string
  value: Arm
  onChange: (v: Arm) => void
  data: ControlData
}) {
  return (
    <fieldset>
      <legend>{label}</legend>
      <label>
        Search configuration
        <select
          value={value.variant}
          onChange={(e) => onChange({ ...value, variant: e.target.value as ProfileKey })}
        >
          {data.profiles.map((p) => (
            <option key={p.id} value={p.id} disabled={!p.available}>
              {p.label}
              {p.available ? '' : ' (unavailable)'}
            </option>
          ))}
        </select>
      </label>
      <label>
        Planning
        <select
          value={value.workflow}
          onChange={(e) => onChange({ ...value, workflow: e.target.value as Arm['workflow'] })}
        >
          <option value="single">Single planner</option>
          <option value="specialists">Planner and dietary specialist</option>
        </select>
      </label>
      <label>
        Read scheduling
        <select
          value={value.reads}
          onChange={(e) => onChange({ ...value, reads: e.target.value as Arm['reads'] })}
        >
          <option value="sequential">Sequential</option>
          <option value="parallel">Parallel</option>
        </select>
      </label>
    </fieldset>
  )
}
export default function Control({ flowId, openTwin }: { flowId?: string; openTwin: () => void }) {
  const [selected, setSelected] = useState(flowId ?? '')
  const [page, setPage] = useState<keyof typeof views>('workflows'),
    [stage, setStage] = useState(''),
    [query, setQuery] = useState(''),
    [failures, setFailures] = useState(false),
    [expandedExperiment, setExpandedExperiment] = useState<string>()
  const [baseline, setBaseline] = useState<Arm>({
      variant: 'catalogue',
      workflow: 'single',
      reads: 'sequential',
    }),
    [candidate, setCandidate] = useState<Arm>({
      variant: 'classic',
      workflow: 'specialists',
      reads: 'parallel',
    })
  const [hosted, setHosted] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [refresh, setRefresh] = useState(0)
  const { data, status: recordStatus } = useRead<ControlData>(
    'control',
    'operator records',
    refresh,
    6000,
  )
  const current = data?.workflows.find((flow) => flow.id === selected)
  const selectedPath =
    data && selected && page === 'workflows' ? 'control/workflows/' + selected : ''
  const { data: report, status: investigationStatus } = useRead<Investigation>(
    selectedPath && current?.investigable !== false ? selectedPath + '/investigation' : '',
    'session investigation',
    refresh,
    6000,
  )
  const { data: steps = [], status: stepStatus } = useRead<StepList>(
    selectedPath,
    'workflow steps',
    refresh,
    6000,
  )
  async function act(path: string, body: object) {
    setBusy(true)
    setError('')
    try {
      await api('control/' + path, body)
      setRefresh((x) => x + 1)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const listed =
    data?.workflows.filter(
      (flow) =>
        (!failures || !!flow.reason || ['error', 'interrupted', 'refuse'].includes(flow.status)) &&
        [flow.id, flow.intent, flow.status, flow.variant, flow.reason]
          .join(' ')
          .toLowerCase()
          .includes(query.toLowerCase()),
    ) ?? []
  return (
    <section className="stack control-room">
      {error && <p role="alert">{error}</p>}
      <nav className="row control-views" aria-label="Control Room views">
        {(Object.keys(views) as (keyof typeof views)[]).map((p) => (
          <button
            key={p}
            aria-pressed={page === p}
            onClick={() => {
              setPage(p)
              setError('')
            }}
          >
            {views[p]}
          </button>
        ))}
      </nav>
      {!data ? (
        recordStatus
      ) : (
        <>
          {page === 'memory' && <Memory />}
          {page === 'evaluations' && <Bench operator />}
          {page === 'retrieval' && <RetrievalExplorer />}
          {page === 'graph' && <KnowledgeGraph />}
          {page === 'storage' && (
            <section className="stack">
              <h3>Catalogue index</h3>
              <p role="status">
                {data.storage.catalogue.rebuilding ? 'Rebuilding' : data.storage.catalogue.mode}
                {data.storage.catalogue.failure && ' · ' + data.storage.catalogue.failure}
                {data.storage.catalogue.refreshed &&
                  ' · checked ' + new Date(data.storage.catalogue.refreshed).toLocaleString()}
              </p>
              {data.storage.catalogue.durableConfigured && (
                <form
                  className="stack"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void act('storage/rebuild-catalogue', { approve: true })
                  }}
                >
                  <label>
                    <input type="checkbox" required /> Confirm a rebuild from the current catalogue
                  </label>
                  <button className="outline" disabled={busy || data.storage.catalogue.rebuilding}>
                    Rebuild catalogue index
                  </button>
                </form>
              )}
            </section>
          )}
          {page === 'workflows' && (
            <>
              <p>
                Each turn allows {data.budgets.calls} tool calls, {data.budgets.modelRequests} model
                request and {data.budgets.durationMs / 1000} seconds.
              </p>
              <div className="row">
                <label>
                  Search workflows{' '}
                  <input value={query} onChange={(event) => setQuery(event.target.value)} />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={failures}
                    onChange={(event) => setFailures(event.target.checked)}
                  />{' '}
                  Failures only
                </label>
              </div>
              <label>
                Inspect workflow
                <select
                  value={selected}
                  onChange={(e) => {
                    setSelected(e.target.value)
                    setStage('')
                  }}
                >
                  <option value="">Choose a turn</option>
                  {selected && !listed.some((flow) => flow.id === selected) && (
                    <option value={selected}>Selected workflow</option>
                  )}
                  {listed.map((f) => (
                    <option key={f.id} value={f.id}>
                      {new Date(f.started).toLocaleString()} · {f.intent ?? 'routing'} · {f.status}{' '}
                      · {f.calls} calls · {f.retries} repeats ·{' '}
                      {(f.ended ?? Date.now()) - f.started} ms
                    </option>
                  ))}
                </select>
              </label>
              {!listed.length && <p>No workflows match the current filters.</p>}
              {selected && (
                <>
                  <p>
                    <small>
                      Workflow ID <code>{selected}</code>
                    </small>
                  </p>
                  {investigationStatus}
                  {current?.investigable === false && (
                    <p>Private results are only available in the originating session.</p>
                  )}
                  {stepStatus}
                  {!stepStatus && !steps.length && <p>No workflow steps recorded yet.</p>}
                  {report && report.id === selected && (
                    <details>
                      <summary>Investigate this session</summary>
                      <p>
                        Account {report.account} · Session {report.session} ·{' '}
                        {report.execution.variant} · {report.execution.status}
                        {report.execution.reason && ' · ' + report.execution.reason}
                      </p>
                      {report.request && <p>Chat request {report.request}</p>}
                      <p>
                        Experiment {report.experiment ?? 'None'}
                        {report.comparison
                          ? ' · ' +
                            report.comparison.baseline +
                            ' → ' +
                            report.comparison.candidate +
                            ' · revision ' +
                            report.comparison.build
                          : report.experiment
                            ? ' · comparison unavailable'
                            : ''}
                      </p>
                      {report.invocations.map((call) => (
                        <details key={call.invocationId}>
                          <summary>
                            {call.model} · {call.failureReason ?? 'Validated'} ·{' '}
                            {call.endedAt
                              ? Math.max(0, call.endedAt - call.startedAt) + ' ms'
                              : 'In progress'}
                          </summary>
                          <p>
                            Invocation {call.invocationId} · {call.provider} · {call.mode} ·{' '}
                            {call.retries} retries{call.fallback ? ' · Used fallback' : ''}
                          </p>
                          <p>
                            Endpoint {call.endpoint ?? 'Unknown'} · Reported model{' '}
                            {call.reportedModel ?? 'Unknown'}
                          </p>
                          <p>
                            {call.inputTokens ?? 'Unknown'} input tokens ·{' '}
                            {call.outputTokens ?? 'Unknown'} output tokens ·{' '}
                            {call.cost === null ? 'Cost unknown' : '$' + call.cost}
                          </p>
                          <p>
                            Prompt {call.promptVersion} · Configuration {call.configuration}
                          </p>
                        </details>
                      ))}
                      {report.receipt && (
                        <p>
                          Receipt {report.receipt.id} · {report.receipt.status} ·{' '}
                          {report.receipt.remembered
                            ? 'Linked to preference history'
                            : 'No memory link'}
                        </p>
                      )}
                      <h4>Linked Digital Twin runs</h4>
                      {!report.twins.length && <p>No linked simulations.</p>}
                      {report.twins.map((t) => (
                        <p key={t.id}>
                          {t.dish} · {t.status} ·{' '}
                          {t.published ? 'report available' : 'no published report'} · {t.id}
                        </p>
                      ))}
                      {report.candidates.length > 0 && (
                        <>
                          <p>
                            Test a discovery result with a synthetic vegetarian shopper in Bengaluru
                            and a ₹900 limit. No live cart changes.
                          </p>
                          {report.candidates.map((dish) => (
                            <button
                              key={dish}
                              disabled={busy}
                              className="outline"
                              onClick={async () => {
                                setBusy(true)
                                setError('')
                                try {
                                  await api('simulation/runs', {
                                    scenario: 'delivery',
                                    shopper: {
                                      city: 'Bengaluru',
                                      diet: 'veg',
                                      allergens: [],
                                      budget: 900,
                                    },
                                    sourceWorkflow: report.id,
                                    dish,
                                  })
                                } catch (e) {
                                  setError((e as Error).message)
                                } finally {
                                  setBusy(false)
                                  setRefresh((x) => x + 1)
                                }
                              }}
                            >
                              Simulate {dish}
                            </button>
                          ))}
                        </>
                      )}
                      <h4>Requests</h4>
                      {!report.requests.length && (
                        <p>Request events have not arrived or have expired.</p>
                      )}
                      {report.requests.map((r) => (
                        <p key={r.id}>
                          {r.method} {r.route} · {r.status} · {r.id}
                        </p>
                      ))}
                      <h4>Tasks</h4>
                      {!report.tasks.length && <p>No saved task records.</p>}
                      {report.tasks.map((t) => (
                        <p key={t.id}>
                          {t.id}. {t.specialist} · {t.status}
                          {t.dependency ? ' after ' + t.dependency : ''}
                        </p>
                      ))}
                      <h4>Policy and tool decisions</h4>
                      {report.decisions.map((p, i) => (
                        <p key={i}>
                          {p.operation} · {p.decision} {p.reason}
                        </p>
                      ))}
                    </details>
                  )}
                  {current?.reason && (
                    <div className="stack">
                      <p>
                        Failure code <strong>{current.reason}</strong>
                      </p>
                      <div className="row">
                        <button className="outline" onClick={() => setPage('evaluations')}>
                          Open evaluation centre
                        </button>
                        <button className="outline" onClick={openTwin}>
                          Open Digital Twin
                        </button>
                      </div>
                    </div>
                  )}
                  <label>
                    Stage
                    <select value={stage} onChange={(e) => setStage(e.target.value)}>
                      <option value="">All stages</option>
                      {[...new Set(steps.map((s) => s.stage))].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </label>
                  <ol>
                    {steps
                      .filter((s) => !stage || s.stage === stage)
                      .map((s) => (
                        <li key={s.seq}>
                          <details>
                            <summary>
                              {s.stage} · {s.operation} · {s.duration} ms
                            </summary>
                            <dl>
                              {Object.entries(s.details).map(([k, v]) => (
                                <React.Fragment key={k}>
                                  <dt>{k}</dt>
                                  <dd>
                                    {Array.isArray(v) ? v.join(', ') : String(v ?? 'unmeasured')}
                                  </dd>
                                </React.Fragment>
                              ))}
                            </dl>
                          </details>
                        </li>
                      ))}
                  </ol>
                </>
              )}
            </>
          )}
          {page === 'policy' && (
            <>
              <h3>Recent policy decisions</h3>
              {data.policies.length ? (
                <ol>
                  {data.policies.map((e) => (
                    <li key={e.id}>
                      {new Date(e.at).toLocaleString()} · {e.operation} · {e.decision}
                      {e.reason ? ' · ' + e.reason : ''}
                      {e.stage ? ' · ' + e.stage : ''}
                      {e.amount !== null ? ' · ₹' + e.amount : ''}
                    </li>
                  ))}
                </ol>
              ) : (
                <p>No recorded tool or authorization events yet.</p>
              )}
            </>
          )}
          {page === 'registry' && (
            <>
              <p>
                Active search configuration: <strong>{data.active}</strong>
              </p>
              {data.profiles.map((p) => (
                <details key={p.id}>
                  <summary>
                    {p.label} · {p.model} · {p.available ? 'available' : 'unavailable'}
                  </summary>
                  <p>{p.prompt}</p>
                  <p>
                    Permitted output: search hints only. Order approval and policy checks stay on
                    the server.
                  </p>
                </details>
              ))}
              <h3>Deployment history</h3>
              {data.registry.length ? (
                <ol>
                  {data.registry.map((v, i) => (
                    <li key={v.id}>
                      {new Date(v.created).toLocaleString()} · {v.previous} → {v.variant} ·{' '}
                      {v.reason}{' '}
                      {i === 0 && v.reason === 'promotion' && (
                        <button disabled={busy} onClick={() => act('rollback', { version: v.id })}>
                          Roll back to {v.previous}
                        </button>
                      )}
                    </li>
                  ))}
                </ol>
              ) : (
                <p>No configuration changes recorded.</p>
              )}
            </>
          )}
          {page === 'experiments' && (
            <>
              <ConfigFields label="Baseline" value={baseline} onChange={setBaseline} data={data} />
              <ConfigFields
                label="Candidate"
                value={candidate}
                onChange={setCandidate}
                data={data}
              />
              {(data.profiles.find((p) => p.id === baseline.variant)?.provider !== 'local' ||
                data.profiles.find((p) => p.id === candidate.variant)?.provider !== 'local') && (
                <label>
                  <input
                    type="checkbox"
                    checked={hosted}
                    onChange={(e) => setHosted(e.target.checked)}
                  />
                  Allow configured hosted inference for this comparison
                </label>
              )}
              <button
                disabled={busy}
                onClick={() => act('experiments', { baseline, candidate, allowHosted: hosted })}
              >
                {busy ? 'Running…' : 'Run comparison'}
              </button>
              {!data.experiments.length && (
                <p>No comparisons yet. Choose two configurations to compare.</p>
              )}
              {data.experiments.map((x) => (
                <section key={x.id} className="stack">
                  <button
                    type="button"
                    className="outline"
                    aria-expanded={expandedExperiment === x.id}
                    onClick={() =>
                      setExpandedExperiment(expandedExperiment === x.id ? undefined : x.id)
                    }
                  >
                    {new Date(x.started).toLocaleString()} · {x.baseline.configuration.variant}{' '}
                    {x.baseline.passed}/{x.baseline.samples.length} →{' '}
                    {x.candidate.configuration.variant} {x.candidate.passed}/
                    {x.candidate.samples.length}
                  </button>
                  {expandedExperiment === x.id && (
                    <>
                      <p>
                        {x.suite} · build {x.build} · dataset {x.dataset}
                      </p>
                      {x.suites && (
                        <ul aria-label="Promotion checks">
                          {x.suites.map((suite) => (
                            <li key={suite.name}>
                              {suite.name}
                              {suite.version ? ' v' + suite.version : ''} · baseline{' '}
                              {suite.baselinePassed}/{suite.cases} · candidate{' '}
                              {suite.candidatePassed}/{suite.cases} ·{' '}
                              {suite.passed ? 'pass' : 'blocked'}
                            </li>
                          ))}
                        </ul>
                      )}
                      <p>
                        Promotion gate ·{' '}
                        {x.stale
                          ? 'Stale evidence. Run a fresh comparison.'
                          : x.eligible
                            ? 'Passed at evaluation'
                            : 'Blocked'}
                      </p>
                      <table>
                        <thead>
                          <tr>
                            {['Arm', 'Calls', 'Violations', 'Elapsed', 'Cost USD'].map((v) => (
                              <th key={v}>{v}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {[x.baseline, x.candidate].map((a, i) => (
                            <tr key={i}>
                              <th>{i ? 'Candidate' : 'Baseline'}</th>
                              <td>{a.calls}</td>
                              <td>{a.violations}</td>
                              <td>{a.ms} ms</td>
                              <td>{a.cost ?? 'unmeasured'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <ul>
                        {x.candidate.samples.map((s, i) => (
                          <li key={s.suiteId + s.id}>
                            {s.id} · baseline {x.baseline.samples[i]?.hit ? 'hit' : 'miss'} ·
                            candidate {s.hit ? 'hit' : 'miss'} ·{' '}
                            {s.candidates.join(', ') || 'no candidates'}
                          </li>
                        ))}
                      </ul>
                      <button
                        onClick={() => {
                          const u = URL.createObjectURL(
                            new Blob([JSON.stringify(x, null, 2)], { type: 'application/json' }),
                          )
                          const a = document.createElement('a')
                          a.href = u
                          a.download = 'experiment-' + x.id + '.json'
                          a.click()
                          setTimeout(() => URL.revokeObjectURL(u), 1000)
                        }}
                      >
                        Export comparison
                      </button>
                      {!x.stale &&
                        x.eligible &&
                        x.baseline.configuration.variant === data.active &&
                        x.candidate.configuration.variant !== data.active && (
                          <button disabled={busy} onClick={() => act('promote', { id: x.id })}>
                            Promote search configuration
                          </button>
                        )}
                    </>
                  )}
                </section>
              ))}
            </>
          )}
        </>
      )}
      {!!data?.requests?.length && (
        <details>
          <summary>Recent service requests</summary>
          <div
            className="request-trace-log"
            role="region"
            aria-label="Service request evidence"
            tabIndex={0}
          >
            <table>
              <caption>Redacted request and SQLite activity</caption>
              <thead>
                <tr>
                  <th scope="col">Service</th>
                  <th scope="col">Result</th>
                  <th scope="col">SQLite operations</th>
                  <th scope="col">Request ID</th>
                </tr>
              </thead>
              <tbody>
                {data.requests.map((request) => (
                  <tr key={request.id}>
                    <th scope="row">
                      {request.method} {request.route}
                    </th>
                    <td>
                      HTTP {request.status} · {request.duration} ms
                    </td>
                    <td>
                      {request.reads} reads · {request.writes} writes · {request.transactions}{' '}
                      transactions · {request.rollbacks} rollbacks
                    </td>
                    <td>
                      <code>{request.id}</code>
                      <details>
                        <summary>Inspect request</summary>
                        {request.status >= 400 && (
                          <p role="status">
                            {request.status === 403
                              ? 'Access denied. Check the operator role.'
                              : request.status === 429
                                ? 'Request limit reached. Wait before retrying.'
                                : request.status >= 500
                                  ? 'Service error. Check the stored result before retrying.'
                                  : 'Request rejected. Review the input and policy decisions.'}
                          </p>
                        )}
                        {request.spans.length ? (
                          <ol aria-label="Recorded steps">
                            {request.spans.map((span) => (
                              <li key={span.spanId}>
                                {span.component} · {span.operation} · {span.outcome} ·{' '}
                                {span.duration} ms
                                {span.errorCode && ' · ' + span.errorCode}
                              </li>
                            ))}
                          </ol>
                        ) : (
                          <p>No step timings recorded.</p>
                        )}
                      </details>
                      {request.workflow ? <small>Workflow {request.workflow}</small> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <CatalogueVersions />
    </section>
  )
}
