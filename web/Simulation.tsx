import React, { useEffect, useState } from 'react'
import { api } from './api'
import type { SimulationConfig, SimulationReport } from '../server/simulation-contract.ts'
import { simulationCases } from '../server/simulation-cases.ts'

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
    [run, setRun] = useState<SimulationReport>(),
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
    return () => {
      active = false
    }
  }, [])
  async function execute(config: SimulationConfig) {
    setBusy(true)
    setNotice('')
    try {
      const report = await api<SimulationReport>('simulation/runs', config)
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
            onChange={(e) =>
              setInput({ ...input, scenario: e.target.value as SimulationConfig['scenario'] })
            }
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
                onChange={(e) => setInput({ ...input, dish: e.target.value || undefined })}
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
        <button className="primary" disabled={busy}>
          {busy ? 'Running scenario…' : 'Run scenario'}
        </button>
      </form>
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
            <details key={a.variant} className="order" open>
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
                      <td>{t.operation}</td>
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
              void execute(run.inputs)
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
