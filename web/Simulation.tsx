import React, { useEffect, useState } from 'react'
import { api } from './api'
import { TimelineEditor } from './SimulationTimeline'
import type {
  SavedSimulation,
  SimulationConfig,
  SimulationJobStatus,
  SimulationReport,
} from '../server/simulation/simulation-contract.ts'
import { simulationCases } from '../server/simulation/simulation-cases.ts'

const defaultInput: SimulationConfig = {
  scenario: 'delivery',
  seed: 17,
  shopper: { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 900 },
  units: 2,
  delay: { preparation: 12, delivery: 8 },
  baseline: 'classic',
}
const variants = {
  classic: 'Catalogue names and aliases',
  catalogue: 'Catalogue and spelling specialist',
}

export default function Simulation() {
  const [input, setInput] = useState(defaultInput),
    [runs, setRuns] = useState<SimulationReport[]>([]),
    [jobs, setJobs] = useState<SimulationJobStatus[]>([]),
    [run, setRun] = useState<SimulationReport>(),
    [saved, setSaved] = useState<SavedSimulation[]>([]),
    [name, setName] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('')
  useEffect(() => {
    let active = true
    api<SimulationReport[]>('simulation/runs').then(
      (data) => {
        if (active) setRuns(data)
      },
      (e: Error) => {
        if (active) setNotice(e.message)
      },
    )
    api<SavedSimulation[]>('simulation/scenarios').then(
      (data) => {
        if (active) setSaved(data)
      },
      (error: Error) => {
        if (active) setNotice(error.message)
      },
    )
    const inspect = () => {
      api<SimulationJobStatus[]>('simulation/jobs').then(
        (data) => {
          if (active) setJobs(data)
        },
        () => {},
      )
    }
    inspect()
    const poll = setInterval(inspect, 3000)
    return () => {
      active = false
      clearInterval(poll)
    }
  }, [])
  const latest = jobs[0]
  const completedJob = latest?.status === 'complete' ? latest.id : undefined
  useEffect(() => {
    if (!completedJob) return
    let active = true
    api<SimulationReport[]>('simulation/runs').then(
      (data) => {
        if (active) setRuns(data)
      },
      () => {},
    )
    return () => {
      active = false
    }
  }, [completedJob])
  async function execute(config: SimulationConfig, replay?: string) {
    setBusy(true)
    setNotice('')
    try {
      const report = replay
        ? await api<SimulationReport>('simulation/runs/' + replay + '/replay', {})
        : await api<SimulationReport>('simulation/runs', config)

      setRun(report)
      setRuns((previous) => [report, ...previous].slice(0, 12))
    } catch (e) {
      setNotice((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="stack">
      <p>
        Run Genie in an isolated copy of the catalogue with synthetic profiles and simulated orders.
      </p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          void execute(input)
        }}
      >
        <label>
          Scenario
          <select
            value={input.scenario}
            onChange={(e) => {
              const scenario = e.target.value as SimulationConfig['scenario']
              setInput({ ...input, scenario, events: scenario === 'composed' ? [] : undefined })
            }}
          >
            {Object.entries(simulationCases).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="row">
          <label>
            Fixture seed
            <input
              type="number"
              min={1}
              max={2147483647}
              required
              value={input.seed}
              onChange={(e) => setInput({ ...input, seed: e.target.valueAsNumber })}
            />
          </label>
          <label>
            Baseline profile
            <select
              value={input.baseline}
              onChange={(e) =>
                setInput({
                  ...input,
                  baseline: e.target.value as SimulationConfig['baseline'],
                  candidate: undefined,
                })
              }
            >
              {Object.entries(variants).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Comparison profile
          <select
            value={input.candidate ?? ''}
            onChange={(e) =>
              setInput({
                ...input,
                candidate: (e.target.value as SimulationConfig['candidate']) || undefined,
              })
            }
          >
            <option value="">Single profile</option>
            {Object.entries(variants)
              .filter(([key]) => key !== input.baseline)
              .map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
          </select>
        </label>
        <details>
          <summary>Shopper and fixture settings</summary>
          <div className="stack">
            <label>
              City
              <select
                value={input.shopper.city}
                onChange={(e) =>
                  setInput({
                    ...input,
                    shopper: {
                      ...input.shopper,
                      city: e.target.value as SimulationConfig['shopper']['city'],
                    },
                  })
                }
              >
                {['Bengaluru', 'Mumbai', 'Pune', 'Delhi', 'Chennai', 'Hyderabad'].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              Diet
              <select
                value={input.shopper.diet}
                onChange={(e) =>
                  setInput({
                    ...input,
                    shopper: {
                      ...input.shopper,
                      diet: e.target.value as SimulationConfig['shopper']['diet'],
                    },
                  })
                }
              >
                <option value="veg">Vegetarian</option>
                <option value="nonveg">No diet restriction</option>
                <option value="jain">Jain</option>
                <option value="eggetarian">Eggetarian</option>
              </select>
            </label>
            <fieldset>
              <legend>Excluded allergens</legend>
              {(['dairy', 'egg', 'peanut', 'tree_nut', 'soy', 'shellfish', 'gluten'] as const).map(
                (a) => (
                  <label key={a}>
                    <input
                      type="checkbox"
                      checked={input.shopper.allergens.includes(a)}
                      onChange={(e) =>
                        setInput({
                          ...input,
                          shopper: {
                            ...input.shopper,
                            allergens: e.target.checked
                              ? [...input.shopper.allergens, a]
                              : input.shopper.allergens.filter((x) => x !== a),
                          },
                        })
                      }
                    />
                    {a.replace('_', ' ')}
                  </label>
                ),
              )}
            </fieldset>
            <label>
              Cart budget (₹)
              <input
                type="number"
                min={1}
                max={2000}
                required
                value={input.shopper.budget}
                onChange={(e) =>
                  setInput({
                    ...input,
                    shopper: { ...input.shopper, budget: e.target.valueAsNumber },
                  })
                }
              />
            </label>
            <label>
              Catalogue dish ID (optional)
              <input
                value={input.dish ?? ''}
                placeholder="D0001"
                pattern="D[0-9]{4}"
                onChange={(e) =>
                  setInput({ ...input, dish: e.target.value || undefined, restaurants: undefined })
                }
              />
            </label>
            <label>
              Restaurant IDs for a shared scenario timeline (optional)
              <input
                value={input.restaurants?.join(',') ?? ''}
                placeholder="R001,R002"
                pattern="R[0-9]{3}(,R[0-9]{3}){1,3}"
                onChange={(e) =>
                  setInput({
                    ...input,
                    dish: undefined,
                    restaurants: e.target.value ? e.target.value.split(',') : undefined,
                  })
                }
              />
            </label>
            <label>
              Starting inventory
              <input
                type="number"
                min={2}
                max={10}
                required
                value={input.units}
                onChange={(e) => setInput({ ...input, units: e.target.valueAsNumber })}
              />
            </label>
            {input.scenario === 'delivery' && (
              <>
                <label>
                  Preparation delay (min)
                  <input
                    type="number"
                    min={0}
                    max={180}
                    required
                    value={input.delay.preparation}
                    onChange={(e) =>
                      setInput({
                        ...input,
                        delay: { ...input.delay, preparation: e.target.valueAsNumber },
                      })
                    }
                  />
                </label>
                <label>
                  Delivery delay (min)
                  <input
                    type="number"
                    min={0}
                    max={180}
                    required
                    value={input.delay.delivery}
                    onChange={(e) =>
                      setInput({
                        ...input,
                        delay: { ...input.delay, delivery: e.target.valueAsNumber },
                      })
                    }
                  />
                </label>
              </>
            )}
          </div>
        </details>
        {input.scenario === 'composed' && (
          <TimelineEditor
            events={input.events ?? []}
            change={(events) => setInput({ ...input, events })}
          />
        )}
        <button
          className="primary"
          disabled={busy || (input.scenario === 'composed' && !input.events?.length)}
        >
          {busy ? 'Running scenario…' : 'Run scenario'}
        </button>
      </form>
      {busy && (
        <button
          className="outline"
          onClick={() =>
            void api('simulation/active', undefined, 'DELETE').catch((e: Error) =>
              setNotice(e.message),
            )
          }
        >
          Cancel active run
        </button>
      )}
      <form
        className="row"
        onSubmit={async (event) => {
          event.preventDefault()
          setNotice('')
          try {
            const scenario = await api<SavedSimulation>('simulation/scenarios', {
              name,
              inputs: input,
            })
            setSaved((previous) => [...previous, scenario])
            setName('')
          } catch (error) {
            setNotice((error as Error).message)
          }
        }}
      >
        <label>
          Scenario name
          <input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button className="outline" disabled={busy}>
          Save scenario
        </button>
        <button
          type="button"
          className="link"
          disabled={busy}
          onClick={() => {
            setInput(defaultInput)
            setNotice('')
            setName('')
          }}
        >
          Reset editor
        </button>
      </form>
      {!!saved.length && (
        <details>
          <summary>Saved scenarios</summary>
          <ul>
            {saved.map((scenario) => (
              <li key={scenario.id}>
                <button className="link" disabled={busy} onClick={() => setInput(scenario.inputs)}>
                  Load {scenario.name}
                </button>
                <button
                  className="link"
                  disabled={busy}
                  aria-label={'Delete ' + scenario.name}
                  onClick={async () => {
                    try {
                      await api('simulation/scenarios/' + scenario.id, undefined, 'DELETE')
                      setSaved((previous) => previous.filter((item) => item.id !== scenario.id))
                    } catch (error) {
                      setNotice((error as Error).message)
                    }
                  }}
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {latest && latest.status !== 'complete' && (
        <p role="status">
          Latest scenario {latest.status} · {latest.completedArms} of {latest.totalArms} scenario
          results saved
        </p>
      )}
      {notice && <p role="alert">{notice}</p>}
      {run && (
        <article className="stack" aria-live="polite">
          <h3>Scenario report</h3>
          <p>
            {simulationCases[run.inputs.scenario]} · seed {run.inputs.seed} ·{' '}
            {run.inputs.shopper.city}
          </p>
          <small>
            Dataset {run.dataset.slice(0, 12)} · build{' '}
            {run.build.startsWith('source-') ? run.build.slice(7, 19) : run.build.slice(0, 12)}
          </small>
          {run.results.map((a) => (
            <details key={a.variant + ':' + a.dish.id} className="order" open>
              <summary>
                {variants[a.variant]} · {a.passed ? 'Expected outcome' : 'Unexpected outcome'} ·{' '}
                {a.receipts} {a.receipts === 1 ? 'receipt' : 'receipts'}
              </summary>
              <p>
                {a.dish.name} · {a.dish.restaurant} · {a.dish.eta} min estimated · {a.calls} MCP
                calls{a.finalState ? ' · ' + a.finalState.replaceAll('_', ' ') : ''}
              </p>
              <table>
                <caption>Decision trace</caption>
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Decision</th>
                    <th>Evidence</th>
                  </tr>
                </thead>
                <tbody>
                  {a.trace.map((t, i) => (
                    <tr key={i}>
                      <td>
                        {t.tick !== undefined && 'Tick ' + t.tick + ' · '}
                        {t.operation}
                        {!!t.eventIds?.length && ' · ' + t.eventIds.join(', ')}
                      </td>
                      <td>{t.decision}</td>
                      <td>{t.evidence}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ))}
          <button
            className="outline"
            disabled={busy}
            onClick={() => {
              setInput(run.inputs)
              void execute(run.inputs, run.id)
            }}
          >
            Replay this configuration
          </button>
          <button
            className="outline"
            onClick={() => {
              const objectUrl = URL.createObjectURL(
                new Blob([JSON.stringify(run, null, 2)], { type: 'application/json' }),
              )
              const link = document.createElement('a')
              link.href = objectUrl
              link.download = 'twiggy-scenario-' + run.id + '.json'
              link.click()
              setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
            }}
          >
            Export scenario report
          </button>
        </article>
      )}
      {runs.length > 0 && (
        <details>
          <summary>Recent runs</summary>
          <ul>
            {runs.map((r) => (
              <li key={r.id}>
                <button className="link" onClick={() => setRun(r)}>
                  {simulationCases[r.inputs.scenario]} · {new Date(r.started).toLocaleString()}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
