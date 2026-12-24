import React, { useEffect, useState } from 'react'
import type { BenchContext } from '../server/bench-replay.ts'
import { api } from './api'

export function BenchSuite({
  active,
  useRun,
}: {
  active: string
  useRun: (id: string, baseline?: string) => Promise<void>
}) {
  const [cases, setCases] = useState<{ id: number; text: string }[]>([])
  const [selection, setSelection] = useState<number[]>([])
  const [context, setContext] = useState<BenchContext | null>()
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
    return () => {
      live = false
    }
  }, [active])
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
                cases: selection,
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
          <button className="primary" disabled={busy || !selection.length}>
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
            {context.fixtures.length} captured fixtures · {context.profile} · deterministic
            assertions
          </p>
          <p>
            Offline worker · Node {context.environment.node} · target {context.minimumPassPercent}%
          </p>
          <p>
            Exact replay uses these inputs and checks the original build, runner and catalogue
            version.
          </p>
          <details>
            <summary>Captured test inputs</summary>
            <pre>{JSON.stringify(context.fixtures, null, 2)}</pre>
          </details>
        </details>
      )}
      {active && context === null && (
        <small>
          This run has historical evidence. Replay evaluates its official case using the current
          local fixture.
        </small>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
