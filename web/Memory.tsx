import React, { useEffect, useState } from 'react'
import { api } from './api'
import type { memory } from '../server/memory.ts'
import type { episodes } from '../server/preferences/episodes.ts'
type Model = Omit<ReturnType<typeof memory>, 'receipts'> & { episodes: ReturnType<typeof episodes> }
export default function Memory() {
  const [model, set] = useState<Model>(),
    [error, report] = useState(''),
    [busy, wait] = useState(false),
    [kind, setKind] = useState('cuisine'),
    [newValue, setNewValue] = useState(''),
    [editing, edit] = useState(''),
    [value, input] = useState(''),
    [confirm, setConfirm] = useState(false)
  const refresh = () => api<Model>('memory').then(set)
  useEffect(() => {
    refresh().catch((e) => report(e.message))
  }, [])
  async function change(path: string, method: string, data?: unknown) {
    wait(true)
    report('')
    try {
      await api(path, data, method)
      edit('')
      setNewValue('')
      setConfirm(false)
      await refresh()
    } catch (e) {
      report((e as Error).message)
    } finally {
      wait(false)
    }
  }
  return (
    <section className="stack">
      <h3>Preference memory</h3>
      <p>
        Genie learns from up to 20 eligible orders over 90 days. Corrections take priority and stay
        until you remove them. Control learning in your profile.
      </p>
      {error && <p role="alert">{error}</p>}
      {model && (
        <>
          <b>Personalization {model.enabled ? 'on' : 'paused'}</b>
          <details>
            <summary>Save a preference</summary>
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault()
                change('memory', 'POST', { kind, value: newValue })
              }}
            >
              <label>
                Preference type
                <select value={kind} onChange={(e) => setKind(e.target.value)}>
                  <option value="dish">Dish</option>
                  <option value="restaurant">Restaurant</option>
                  <option value="cuisine">Cuisine</option>
                  <option value="spice">Spice level</option>
                  <option value="typical">Typical total</option>
                  <option value="price_range">Preferred price range</option>
                </select>
              </label>
              <label>
                Preferred value
                <input
                  required
                  value={newValue}
                  maxLength={80}
                  onChange={(e) => setNewValue(e.target.value)}
                />
              </label>
              <small>
                Use a catalogue name, a spice level from 0 to 5, a total in rupees or a range like
                200–350.
              </small>
              <button className="outline" disabled={busy}>
                Save preference
              </button>
            </form>
          </details>
          {!model.facts.length && <p>No stored preferences.</p>}
          {model.facts.map((f) => (
            <article className="order stack" key={f.key}>
              <strong>
                {f.kind === 'price_range' ? 'Preferred price range' : f.kind} ·{' '}
                {f.kind === 'price_range' ? '₹' : ''}
                {f.value}
              </strong>
              <small>
                {f.source === 'user'
                  ? f.origin === 'chat'
                    ? 'Explicit preference · saved from chat'
                    : 'Explicit preference'
                  : 'Inferred from ' +
                    f.orderIds.length +
                    ' order(s) · confidence ' +
                    Math.round(f.confidence * 100) +
                    '%'}{' '}
                · {new Date(f.updated).toLocaleDateString()}
              </small>
              {f.orderIds.length > 0 && (
                <details>
                  <summary>Source receipts</summary>
                  {f.orderIds.map((id) => (
                    <div key={id}>{id}</div>
                  ))}
                </details>
              )}
              {editing === f.key ? (
                <div className="stack">
                  <label>
                    Correct {f.kind}
                    <input value={value} onChange={(e) => input(e.target.value)} />
                  </label>
                  <button
                    type="button"
                    className="outline"
                    disabled={busy || !value.trim()}
                    onClick={() => change('memory/' + f.key, 'PUT', { value })}
                  >
                    Save correction
                  </button>
                </div>
              ) : (
                <div className="row">
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      edit(f.key)
                      input(f.value)
                    }}
                  >
                    Correct
                  </button>
                  <button
                    type="button"
                    className="link"
                    disabled={busy}
                    onClick={() => change('memory/' + f.key, 'DELETE')}
                  >
                    Forget preference
                  </button>
                </div>
              )}
            </article>
          ))}
          <details>
            <summary>Meal activity ({model.episodes.length})</summary>
            {model.episodes.length === 0 ? (
              <p>No saved meal activity.</p>
            ) : (
              model.episodes.map((e) => (
                <p key={e.id}>
                  <small>
                    {new Date(e.at).toLocaleDateString()} · {e.kind} · {e.detail}
                  </small>{' '}
                  <button
                    type="button"
                    className="link"
                    onClick={() => change('memory/episodes/' + e.id, 'DELETE')}
                    disabled={busy}
                  >
                    Forget activity
                  </button>
                </p>
              ))
            )}
          </details>
          <details>
            <summary>Revision history</summary>
            {model.history.map((r, i) => (
              <p key={i}>
                <small>
                  {new Date(r.at).toLocaleString()} · {r.action} {r.detail}
                </small>
              </p>
            ))}
          </details>
          {confirm ? (
            <div>
              <p>
                Permanently delete all learned preferences, their source links and prior revisions?
                Your order receipts stay in Orders.
              </p>
              <button
                className="outline"
                type="button"
                disabled={busy}
                onClick={() => change('memory', 'DELETE')}
              >
                Confirm deletion
              </button>{' '}
              <button type="button" onClick={() => setConfirm(false)}>
                Keep preferences
              </button>
            </div>
          ) : (
            <button type="button" className="outline" onClick={() => setConfirm(true)}>
              Delete preference memory
            </button>
          )}
        </>
      )}
    </section>
  )
}
