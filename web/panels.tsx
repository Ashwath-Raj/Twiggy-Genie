import { dietDefinitions } from '../server/diet-definitions.ts'
import React, { useEffect, useState } from 'react'
import { api, defaults, session } from './api'
import type { Profile, Filters } from '../server/schema.ts'
import type { memory } from '../server/catalogue.ts'
import { BenchSuite } from './BenchSuite'
import type { compare, metrics } from '../bench/evaluate.ts'
import { Trash2 } from 'lucide-react'
const cities = ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune']
const diets = {
  nonveg: 'No diet restriction',
  veg: 'Vegetarian',
  jain: 'Jain',
  eggetarian: 'Eggetarian',
}
const allergy = ['dairy', 'egg', 'gluten', 'peanut', 'shellfish', 'soy', 'tree_nut'] as const
type Notify = (e: unknown) => void
export function Login({ profile, error }: { profile: Profile; error: Notify }) {
  const [mode, setMode] = useState<'login' | 'register' | 'recovery'>('login'),
    [status, setStatus] = useState(''),
    [busy, setBusy] = useState(false)
  const register = mode === 'register'
  const recovery = mode === 'recovery'
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    const { name, email, password, code } = Object.fromEntries(new FormData(e.currentTarget))
    try {
      if (recovery) {
        await api('recovery/reset', { email, code, password })
        setStatus('Password reset. Sign in with your new password.')
        setMode('login')
        setBusy(false)
        return
      }
      const { token } = await api<{ token: string }>(register ? 'register' : 'login', {
        email,
        password,
        ...(register ? { profile: { ...profile, name } } : {}),
      })
      session(token, true)
      location.reload()
    } catch (e) {
      error(e)
      setBusy(false)
    }
  }
  return (
    <form className="stack" onSubmit={submit} key={mode}>
      {status && <p role="status">{status}</p>}
      {recovery ? (
        <p>Use the recovery code you saved from your profile.</p>
      ) : (
        <p>
          Save your preferences and order history across visits. Signing in opens the account’s own
          cart.
        </p>
      )}
      {register && (
        <label>
          Name
          <input name="name" autoComplete="name" required maxLength={60} />
        </label>
      )}
      <label>
        Email
        <input name="email" type="email" autoComplete="email" required />
      </label>
      {recovery && (
        <label>
          Recovery code
          <input name="code" autoComplete="off" spellCheck={false} required maxLength={43} />
        </label>
      )}
      <label>
        {recovery ? 'New password' : 'Password'}
        <input
          name="password"
          type="password"
          required
          minLength={10}
          placeholder="At least 10 characters"
          autoComplete={register || recovery ? 'new-password' : 'current-password'}
        />
      </label>
      <button className="primary" disabled={busy}>
        {busy
          ? 'Please wait…'
          : recovery
            ? 'Reset password'
            : register
              ? 'Create account'
              : 'Sign in'}
      </button>
      <button
        type="button"
        className="link"
        disabled={busy}
        onClick={() => {
          setStatus('')
          setMode(mode === 'login' ? 'register' : 'login')
        }}
      >
        {mode === 'login' ? 'Create an account' : 'Back to sign in'}
      </button>
      {mode === 'login' && (
        <button
          className="link"
          type="button"
          disabled={busy}
          onClick={() => {
            setMode('recovery')
            setStatus('')
          }}
        >
          Recover with a saved code
        </button>
      )}
    </form>
  )
}
export function RecoverySettings({ error }: { error: Notify }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <details className="stack">
      <summary>Account recovery</summary>
      <p>
        Save a recovery code to reset your password later. Generating a new code replaces any
        previous code.
      </p>
      <form
        className="stack"
        onSubmit={async (event) => {
          event.preventDefault()
          const form = event.currentTarget
          const password = new FormData(form).get('password')
          setBusy(true)
          setCode('')
          try {
            const result = await api<{ code: string }>('recovery/code', { password })
            form.reset()
            setCode(result.code)
          } catch (e) {
            error(e)
          } finally {
            setBusy(false)
          }
        }}
      >
        <label>
          Current password
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            required
            minLength={10}
            maxLength={128}
          />
        </label>
        <button className="outline" disabled={busy}>
          Generate recovery code
        </button>
        {code && (
          <div className="stack">
            <p role="status">Copy this single-use code to a safe place. It is shown once.</p>
            <label>
              Your recovery code
              <input readOnly value={code} onFocus={(e) => e.currentTarget.select()} />
            </label>
            <button type="button" className="link" onClick={() => setCode('')}>
              Hide recovery code
            </button>
          </div>
        )}
      </form>
    </details>
  )
}
export function Preferences({
  profile,
  save,
  login,
  member,
  openMemory,
}: {
  profile: Profile
  save: (p: Profile) => void
  login: () => void
  member: boolean
  openMemory: () => void
}) {
  const [p, set] = useState(profile)
  const [mem, setMem] = useState<Omit<ReturnType<typeof memory>, 'receipts'>>()
  useEffect(() => {
    api<Omit<ReturnType<typeof memory>, 'receipts'>>('memory').then(setMem)
  }, [])
  const [dislikes, setDislikes] = useState(p.dislikes.join(', '))
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        save({
          ...p,
          dislikes: dislikes
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
        })
      }}
    >
      {!member && (
        <p>
          Guest session · expires after 24 hours.{' '}
          <button className="link" type="button" onClick={login}>
            Sign in
          </button>
        </p>
      )}
      <label>
        Name
        <input
          value={p.name}
          required
          maxLength={60}
          onChange={(e) => set({ ...p, name: e.target.value })}
        />
      </label>
      <label>
        Delivery city
        <select
          value={p.city}
          onChange={(e) => set({ ...p, city: e.target.value as Profile['city'], addresses: [] })}
        >
          {cities.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </label>
      <small>
        {p.addresses.length
          ? 'First address is used for delivery.'
          : 'Using the city centre for delivery estimates.'}
      </small>
      {p.addresses.map((a, i) => (
        <fieldset className="stack" key={i}>
          <label>
            Address {i + 1}
            <input
              value={a.label}
              required
              maxLength={150}
              onChange={(e) =>
                set({
                  ...p,
                  addresses: p.addresses.map((b, j) =>
                    i === j ? { ...a, label: e.target.value } : b,
                  ),
                })
              }
            />
          </label>
          <div className="row">
            {(['lat', 'lng'] as const).map((k) => (
              <label key={k}>
                {k === 'lat' ? 'Latitude' : 'Longitude'}
                <input
                  type="number"
                  required
                  step="any"
                  min={k === 'lat' ? -90 : -180}
                  max={k === 'lat' ? 90 : 180}
                  value={a[k]}
                  onChange={(e) =>
                    set({
                      ...p,
                      addresses: p.addresses.map((b, j) =>
                        i === j ? { ...a, [k]: Number(e.target.value) } : b,
                      ),
                    })
                  }
                />
              </label>
            ))}
          </div>
          <div className="between">
            {i > 0 && (
              <button
                type="button"
                className="link"
                onClick={() => set({ ...p, addresses: [a, ...p.addresses.filter((b) => b !== a)] })}
              >
                Use for delivery
              </button>
            )}
            <button
              aria-label="Remove address"
              type="button"
              onClick={() => set({ ...p, addresses: p.addresses.filter((b) => b !== a) })}
            >
              <Trash2 size={18} />
            </button>
          </div>
        </fieldset>
      ))}
      {p.addresses.length < 6 && (
        <button
          className="outline"
          type="button"
          onClick={() => {
            const [lat, lng] = [
              [12.9716, 77.5946],
              [13.0827, 80.2707],
              [28.6139, 77.209],
              [17.385, 78.4867],
              [19.076, 72.8777],
              [18.5204, 73.8567],
            ][cities.indexOf(p.city)]
            set({ ...p, addresses: [...p.addresses, { label: '', lat, lng }] })
          }}
        >
          Add address
        </button>
      )}
      <div className="row">
        <label>
          Diet
          <select
            value={p.diet}
            onChange={(e) => set({ ...p, diet: e.target.value as Profile['diet'] })}
          >
            {Object.entries(diets).map(([k, v]) => (
              <option value={k} key={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          Order limit (₹)
          <input
            required
            type="number"
            min={1}
            max={1000000}
            value={p.budget || ''}
            onChange={(e) => set({ ...p, budget: +e.target.value })}
          />
        </label>
      </div>
      <small aria-live="polite">
        {dietDefinitions[p.diet]} Allergen exclusions still apply. Menu labels do not establish
        kitchen cross-contact safety.
      </small>
      <fieldset>
        <legend>Exclude allergens</legend>
        <div className="chips">
          {allergy.map((a) => (
            <button
              key={a}
              type="button"
              className="chip"
              aria-pressed={p.allergens.includes(a)}
              onClick={() =>
                set({
                  ...p,
                  allergens: p.allergens.includes(a)
                    ? p.allergens.filter((x) => x !== a)
                    : [...p.allergens, a],
                })
              }
            >
              {a.replace('_', ' ')}
            </button>
          ))}
        </div>
      </fieldset>
      <label>
        Dislikes, separated by commas
        <input
          value={dislikes}
          onChange={(e) => setDislikes(e.target.value)}
          placeholder="e.g. prawn, brownie"
        />
      </label>
      <label className="row">
        <input
          type="checkbox"
          checked={p.memory}
          onChange={(e) => set({ ...p, memory: e.target.checked })}
        />
        Personalize from my last 20 orders
      </label>
      <button type="button" className="outline" onClick={openMemory}>
        Inspect or delete preference memory
      </button>
      {p.memory && mem?.dishes.length ? (
        <small>
          Recent favorites include {mem.dishes.slice(0, 3).join(', ')}. Typical total ₹{mem.typical}
          .
        </small>
      ) : null}
      <small>
        Saving clears the conversation, invalidates previews and removes incompatible items.
      </small>
      <button className="primary">Save preferences</button>
      {member && (
        <button
          className="link"
          type="button"
          onClick={async () => {
            await api('logout', {})
            session('', false)
            location.reload()
          }}
        >
          Sign out
        </button>
      )}
    </form>
  )
}
export function FilterForm({ initial, apply }: { initial: Filters; apply: (f: Filters) => void }) {
  const [f, set] = useState<Filters>(initial)
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault()
        apply(f)
      }}
    >
      <label>
        Dish or restaurant
        <input value={f.query ?? ''} onChange={(e) => set({ ...f, query: e.target.value })} />
      </label>
      <label>
        Cuisine
        <select
          value={f.cuisine ?? ''}
          onChange={(e) => set({ ...f, cuisine: e.target.value || undefined })}
        >
          {[
            '',
            'South Indian',
            'North Indian',
            'Biryani',
            'Chinese',
            'Street Food',
            'Healthy',
            'Seafood',
            'Desserts',
          ].map((c) => (
            <option value={c} key={c}>
              {c || 'All cuisines'}
            </option>
          ))}
        </select>
      </label>
      <label>
        Diet
        <select
          value={f.diet ?? ''}
          onChange={(e) => set({ ...f, diet: (e.target.value as Filters['diet']) || undefined })}
        >
          <option value="">Profile settings</option>
          {Object.entries(diets)
            .slice(1)
            .map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
        </select>
      </label>
      <div className="row">
        <label>
          Minimum restaurant rating
          <input
            type="number"
            step="0.1"
            min="0"
            max="5"
            value={f.min_rating ?? ''}
            onChange={(e) =>
              set({ ...f, min_rating: e.target.value === '' ? undefined : Number(e.target.value) })
            }
          />
        </label>
        <label>
          Max price (₹)
          <input
            type="number"
            min="1"
            value={f.max_price ?? ''}
            onChange={(e) => set({ ...f, max_price: +e.target.value || undefined })}
          />
        </label>
      </div>
      <div className="row">
        <label>
          Delivery within (min)
          <input
            type="number"
            min="1"
            value={f.max_eta ?? ''}
            onChange={(e) => set({ ...f, max_eta: +e.target.value || undefined })}
          />
        </label>
      </div>
      <div className="row">
        <label>
          Spice
          <select
            value={f.min_spice ? 'hot' : f.max_spice ? 'mild' : ''}
            onChange={(e) =>
              set({
                ...f,
                min_spice: e.target.value === 'hot' ? 4 : undefined,
                max_spice: e.target.value === 'mild' ? 2 : undefined,
              })
            }
          >
            <option value="">Any</option>
            <option value="mild">Mild</option>
            <option value="hot">Spicy</option>
          </select>
        </label>
        <label>
          Sort by
          <select
            value={f.sort || 'recommended'}
            onChange={(e) => set({ ...f, sort: e.target.value as Filters['sort'] })}
          >
            {['recommended', 'rating', 'price', 'eta', 'prep'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
      </div>
      <button className="primary">Show results</button>
      <button type="button" onClick={() => apply({})}>
        Clear filters
      </button>
    </form>
  )
}
type Run = {
  id: string
  dataset: string
  build: string
  started: number
  metrics: ReturnType<typeof metrics>
}
export function Bench({ operator = false }: { operator?: boolean }) {
  const [busy, setBusy] = useState(false),
    [failure, setFailure] = useState('')
  const [runs, setRuns] = useState<Run[]>([]),
    [run, setRun] = useState(''),
    [baseline, setBase] = useState(''),
    [category, setCategory] = useState(''),
    [q, search] = useState(''),
    [status, setStatus] = useState('')
  const [cases, setCases] = useState<ReturnType<typeof compare>>([])
  const [archive, setArchive] = useState<{ engine: string; durable: boolean; cases: number }>()
  const [summary, setSummary] = useState<{
    paired: number
    reason: string
    deltas: {
      label: string
      unit: string
      previous: number | null
      current: number | null
      regression?: boolean | null
      change: number | null
    }[]
  }>()
  const [similarQuery, setSimilarQuery] = useState('')
  const [similar, setSimilar] = useState<{
    engine: string
    rows: { id: number; failure: string; similarity: number | null }[]
  }>()
  const [similarBusy, setSimilarBusy] = useState(false)
  const [caseTarget, setCaseTarget] = useState<number>()
  useEffect(() => {
    if (!caseTarget || !cases.some((c) => c.id === caseTarget)) return
    const detail = document.getElementById(
      'bench-case-' + run + '-' + caseTarget,
    ) as HTMLDetailsElement | null
    if (detail) {
      detail.open = true
      detail.scrollIntoView({ block: 'nearest' })
      detail.querySelector('summary')?.focus()
      setCaseTarget(undefined)
    }
  }, [caseTarget, cases, run])

  async function findFailures() {
    setSimilarBusy(true)
    setFailure('')
    setSimilar(undefined)
    try {
      setSimilar(await api('bench/similar', { runId: run, query: similarQuery.trim() }))
    } catch (e) {
      setFailure((e as Error).message)
    } finally {
      setSimilarBusy(false)
    }
  }
  async function replay(id: number) {
    setBusy(true)
    setFailure('')
    try {
      const result = await api<{ id: string }>('bench/replay', { id, runId: run })
      setRuns(await api<Run[]>('runs'))
      setBase(run)
      setRun(result.id)
    } catch (e) {
      setFailure((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function exportRun() {
    setFailure('')
    try {
      const report = {
        ...runs.find((r) => r.id === run),
        cases: await api<ReturnType<typeof compare>>('runs/' + run),
        ...(operator && { context: await api('bench/context/' + run) }),
      }
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }),
      )
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = 'twiggy-evaluation-' + run + '.json'
      anchor.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) {
      setFailure((e as Error).message)
    }
  }
  useEffect(() => {
    api<Run[]>('runs')
      .then((r) => {
        setRuns(r)
        setRun(r[0]?.id || '')
        setBase(r[1]?.id || '')
      })
      .catch((e: Error) => setFailure(e.message))
  }, [])
  useEffect(() => {
    let current = true
    if (run)
      api<typeof cases>(
        'runs/' + run + '?' + new URLSearchParams({ baseline, category, q, status }),
      )
        .then((c) => {
          if (current) setCases(c)
        })
        .catch((e: Error) => {
          if (current) setFailure(e.message)
        })
    return () => {
      current = false
    }
  }, [run, baseline, category, q, status])
  useEffect(() => {
    if (!run) return
    let current = true
    setArchive(undefined)
    setSimilar(undefined)
    api<NonNullable<typeof archive>>('bench/archive/' + run)
      .then((a) => {
        if (current) setArchive(a)
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [run])
  useEffect(() => {
    if (!run || !baseline || run === baseline) {
      setSummary(undefined)
      return
    }
    let current = true
    setSummary(undefined)
    api<NonNullable<typeof summary>>(
      'bench/comparison/' + run + '?' + new URLSearchParams({ baseline }),
    )
      .then((s) => {
        if (current) setSummary(s)
      })
      .catch((e: Error) => {
        if (current) setFailure(e.message)
      })
    return () => {
      current = false
    }
  }, [run, baseline])
  const opts = runs.map((r) => (
    <option key={r.id} value={r.id}>
      {new Date(r.started).toLocaleString()} · {r.build} · {r.metrics.passed}/{r.metrics.n}
    </option>
  ))
  const m = runs.find((r) => r.id === run)?.metrics
  const controls = operator && (
    <BenchSuite
      active={run}
      useRun={async (id, baseline) => {
        setBase(baseline ?? '')
        setRuns(await api<Run[]>('runs'))
        setRun(id)
      }}
    />
  )
  return !m ? (
    <div className="stack">
      {controls}
      {failure && <p role="alert">{failure}</p>}
      <p>
        No recorded runs. Run <code>npm run bench</code> on this server to index the official cases.
      </p>
    </div>
  ) : (
    <div className="stack bench">
      {controls}
      <div className="row">
        <label>
          Evaluation run
          <select value={run} disabled={similarBusy} onChange={(e) => setRun(e.target.value)}>
            {opts}
          </select>
        </label>
        <label>
          Compare with
          <select value={baseline} onChange={(e) => setBase(e.target.value)}>
            <option value="">None</option>
            {opts}
          </select>
        </label>
      </div>
      <h3>
        {m.passed}/{m.n} passed · {m.violations} violations
      </h3>
      <p>
        {m.averageCalls} calls per case · {m.averageMs} ms average · {m.confirmed}/{m.attempted}{' '}
        confirmed · {m.duplicates} duplicates
      </p>
      <p>
        Cross-account transactions ·{' '}
        {m.unauthorizedTransactions
          ? m.unauthorizedTransactions.rejected +
            ' rejected, ' +
            m.unauthorizedTransactions.accepted +
            ' accepted out of ' +
            m.unauthorizedTransactions.attempted
          : 'Not measured'}
      </p>
      {m.p95Ms !== undefined && (
        <p>
          {m.medianMs} ms median · {m.p95Ms} ms p95 · {m.prematurePlacement} premature placements
        </p>
      )}
      {archive && (
        <small>
          {archive.engine} · {archive.cases} indexed scenarios{' '}
          {archive.durable ? '· on disk' : '· in memory'}
        </small>
      )}
      {m.extraction && (
        <p title={m.extraction.source}>
          Constraint extraction{' '}
          {m.extraction.labels
            ? m.extraction.correct + '/' + m.extraction.labels + ' annotated labels'
            : 'unmeasured for this run'}
        </p>
      )}
      {m.recovery && (
        <p title={m.recovery.source}>
          Read recovery{' '}
          {m.recovery.attempts
            ? m.recovery.recovered + '/' + m.recovery.attempts + ' attempted'
            : 'no observed tool outages'}
        </p>
      )}
      {summary && summary.paired > 0 && (
        <details>
          <summary>
            Compare {summary.paired} matched {summary.paired === 1 ? 'scenario' : 'scenarios'}
          </summary>
          <table>
            <thead>
              <tr>
                <th scope="col">Metric</th>
                <th scope="col">Baseline</th>
                <th scope="col">Selected</th>
              </tr>
            </thead>
            <tbody>
              {summary.deltas.map((d) => (
                <tr key={d.label}>
                  <th scope="row">
                    {d.label}
                    {d.regression ? ' · Regression' : ''}
                  </th>
                  <td>{d.previous === null ? 'Unmeasured' : d.previous + ' ' + d.unit}</td>
                  <td>{d.current === null ? 'Unmeasured' : d.current + ' ' + d.unit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      {summary && !summary.paired && <p>{summary.reason}</p>}
      {failure && <p role="alert">{failure}</p>}
      <button className="outline" type="button" onClick={exportRun}>
        Export evaluation run
      </button>
      {Object.entries(m.failures).map(([k, v]) => (
        <small key={k}>
          {k} ({v})
        </small>
      ))}
      <div className="row">
        <input
          type="search"
          placeholder="Search traces"
          aria-label="Search traces"
          maxLength={100}
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <select aria-label="Category" onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>
          {['clarification', 'checkout', 'conflict', 'discovery', 'high value', 'injection'].map(
            (v) => (
              <option key={v}>{v}</option>
            ),
          )}
        </select>
        <select aria-label="Result" onChange={(e) => setStatus(e.target.value)}>
          <option value="">All results</option>
          <option value="1">Pass</option>
          <option value="0">Fail</option>
        </select>
      </div>
      {operator && (
        <details>
          <summary>Find similar failures</summary>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              void findFailures()
            }}
          >
            <label>
              Failure description
              <input
                value={similarQuery}
                onChange={(e) => setSimilarQuery(e.target.value)}
                maxLength={120}
                required
              />
            </label>
            <button
              className="outline"
              type="submit"
              disabled={similarBusy || similarQuery.trim().length < 2}
            >
              {similarBusy ? 'Searching…' : 'Search related failures'}
            </button>
          </form>
          {similar && (
            <div aria-live="polite" className="stack">
              <small>
                {similar.engine} · {similar.rows.length} matching failures
              </small>
              {similar.rows.map((row) => (
                <button
                  type="button"
                  className="link"
                  key={row.id}
                  onClick={() => {
                    setCategory('')
                    search('')
                    setStatus('')
                    setCaseTarget(row.id)
                  }}
                >
                  Case #{row.id} · {row.failure}{' '}
                  {row.similarity === null ? '' : '· similarity ' + row.similarity.toFixed(2)}
                </button>
              ))}
            </div>
          )}
        </details>
      )}
      {cases.map((c) => (
        <details id={'bench-case-' + run + '-' + c.id} key={run + '-' + c.id}>
          <summary>
            <b className={c.passed ? 'good' : 'bad'}>
              {c.passed ? 'Pass' : 'Fail'} {c.change}
            </b>{' '}
            · #{c.id} {c.input}
          </summary>
          <p>{c.explanation}</p>
          {c.turns?.length ? (
            <div className="stack">
              {c.turns.map((turn, i) => (
                <details key={i}>
                  <summary>
                    Turn {i + 1} · {turn.plan.intent} · {turn.operations.length} recorded steps
                  </summary>
                  <p>
                    Effective policy · {turn.applied.diet} · ₹{turn.applied.budget} ·{' '}
                    {turn.applied.allergens.join(', ') || 'no allergen exclusions in the fixture'}
                  </p>
                  <ol>
                    {turn.operations.map((op) => (
                      <li key={op.seq}>
                        {op.stage} · {op.operation} · {op.duration} ms{' '}
                        {op.details.outcome ? '· ' + op.details.outcome : ''}
                      </li>
                    ))}
                  </ol>
                </details>
              ))}
            </div>
          ) : (
            <p>This run predates structured turn evidence.</p>
          )}
          {operator && (
            <button type="button" className="outline" disabled={busy} onClick={() => replay(c.id)}>
              {busy ? 'Replaying…' : 'Replay with isolated test account'}
            </button>
          )}
          <details>
            <summary>Structured evidence JSON</summary>
            <pre>{JSON.stringify(c, null, 2)}</pre>
          </details>
        </details>
      ))}
    </div>
  )
}
