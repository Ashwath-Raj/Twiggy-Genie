import React, { useEffect, useState } from 'react'
import type { dashboard } from '../server/operations.ts'
import type { Dish } from '../server/schema.ts'
import type { WeeklyHours } from '../server/orders/weekly-hours.ts'
import { api } from './api'
type Board = ReturnType<typeof dashboard>
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
const blank = {
  name: '',
  price: 100,
  prep_minutes: 15,
  veg_type: 'veg' as Dish['veg_type'],
  jain_friendly: false,
  allergens: [] as Dish['allergens'],
  spice_level: 0,
}
export default function Operations({ restaurants }: { restaurants: string[] }) {
  const [rid, setRid] = useState(restaurants[0]),
    [board, set] = useState<Board>(),
    [key, select] = useState('new'),
    [form, update] = useState(blank),
    [stock, units] = useState(''),
    [enabled, sale] = useState(true),
    [err, error] = useState(''),
    [busy, wait] = useState(false)
  const base = 'operations/' + rid
  useEffect(() => {
    let alive = true
    set(undefined)
    select('new')
    error('')
    api<Board>(base)
      .then((b) => {
        if (alive) set(b)
      })
      .catch((e) => {
        if (alive) error(e.message)
      })
    return () => {
      alive = false
    }
  }, [base])
  useEffect(() => {
    const d = board?.menu.find((v) => v.id === key)
    if (!d) {
      update(blank)
      units('')
      sale(true)
      return
    }
    const { name, price, prep_minutes, veg_type, jain_friendly, allergens, spice_level } = d
    update({ name, price, prep_minutes, veg_type, jain_friendly, allergens, spice_level })
    units(String(d.units ?? ''))
    sale(d.enabled)
  }, [board, key])
  async function save(path: string, method: string, body: unknown) {
    wait(true)
    error('')
    try {
      const result = await api<{ id?: string }>(base + path, body, method)
      set(await api<Board>(base))
      if (result.id) select(result.id)
    } catch (e) {
      error((e as Error).message)
    } finally {
      wait(false)
    }
  }
  if (!restaurants.length) return <p>Restaurant operator access required.</p>
  return (
    <section className="stack">
      <label>
        Restaurant
        <select disabled={busy} value={rid} onChange={(e) => setRid(e.target.value)}>
          {restaurants.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
      </label>
      {err && <p role="alert">{err}</p>}
      {board && (
        <>
          <h3>{board.restaurant.name}</h3>
          <form
            key={base + JSON.stringify(board.restaurant) + JSON.stringify(board.simulation)}
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              const f = new FormData(e.currentTarget)
              save('', 'PATCH', {
                name: f.get('name'),
                cuisine: f.get('cuisine'),
                open_hours: f.get('hours'),
                is_open: f.has('open'),
                enforce_hours: f.has('enforce_hours'),
                manual: f.has('manual'),
                simulation: {
                  preparation: Number(f.get('prepare_delay')),
                  delivery: Number(f.get('deliver_delay')),
                },
              })
            }}
          >
            <label>
              Restaurant name
              <input name="name" required defaultValue={board.restaurant.name} />
            </label>
            <label>
              Cuisine
              <input name="cuisine" required defaultValue={board.restaurant.cuisine} />
            </label>
            <label>
              Hours (HH:MM-HH:MM)
              <input name="hours" defaultValue={board.restaurant.open_hours} required />
            </label>
            <label>
              <input
                name="open"
                type="checkbox"
                defaultChecked={board.restaurant.availability.accepts_orders}
              />{' '}
              Accept orders
            </label>
            <label>
              <input
                name="enforce_hours"
                type="checkbox"
                defaultChecked={board.restaurant.availability.enforces_daily_hours}
              />{' '}
              Enforce daily hours in India time
            </label>
            <p>
              Effective checkout: <strong>{board.restaurant.is_open ? 'Open' : 'Closed'}</strong>
              {' · '}
              {board.restaurant.availability.listed_hours_open === null
                ? 'Listed hours unavailable'
                : board.restaurant.availability.listed_hours_open
                  ? 'Within listed hours'
                  : 'Outside listed hours'}
            </p>
            <label>
              <input type="checkbox" name="manual" defaultChecked={board.manualFulfillment} />{' '}
              Advance orders manually
            </label>
            <label>
              New order preparation delay (min)
              <input
                type="number"
                name="prepare_delay"
                min={0}
                max={180}
                required
                defaultValue={board.simulation.preparation}
              />
            </label>
            <label>
              New order delivery delay (min)
              <input
                type="number"
                name="deliver_delay"
                min={0}
                max={180}
                required
                defaultValue={board.simulation.delivery}
              />
            </label>
            <button disabled={busy} className="outline">
              Save restaurant
            </button>
          </form>
          <details>
            <summary>Weekly service schedule</summary>
            <form
              className="stack"
              key={JSON.stringify(board.restaurant.availability.schedule)}
              onSubmit={(event) => {
                event.preventDefault()
                const form = new FormData(event.currentTarget)
                const parts = (raw: string) =>
                  raw
                    .split(',')
                    .map((item) => item.trim())
                    .filter(Boolean)
                const data: WeeklyHours = {
                  timezone: String(form.get('timezone')).trim(),
                  week: Object.fromEntries(
                    weekdays.map((day) => [day, parts(String(form.get(day)))]),
                  ),
                  exceptions: String(form.get('exceptions'))
                    .split(/\r?\n/u)
                    .map((line) => line.trim())
                    .filter(Boolean)
                    .map((line) => {
                      const [date, ...windows] = line.split(/\s+/u)
                      return { date, windows: parts(windows.join(' ')) }
                    }),
                }
                void save('/schedule', 'PUT', { schedule: data })
              }}
            >
              <p>
                Use comma-separated windows such as 09:00-14:00, 17:00-23:00. A blank day is closed.
              </p>
              <label>
                Schedule time zone
                <input
                  name="timezone"
                  required
                  defaultValue={board.restaurant.availability.schedule?.timezone ?? 'Asia/Kolkata'}
                />
              </label>
              <div className="row">
                {weekdays.map((day) => (
                  <label key={day}>
                    {day}
                    <input
                      name={day}
                      defaultValue={
                        board.restaurant.availability.schedule?.week[day]?.join(', ') ?? ''
                      }
                    />
                  </label>
                ))}
              </div>
              <label>
                Date exceptions
                <textarea
                  name="exceptions"
                  rows={3}
                  placeholder="2027-01-01 10:00-16:00"
                  defaultValue={
                    board.restaurant.availability.schedule?.exceptions
                      .map((e) => e.date + ' ' + e.windows.join(', '))
                      .join('\n') ?? ''
                  }
                />
              </label>
              <small>
                Use one YYYY-MM-DD per line, followed by windows. A date by itself is closed.
              </small>
              <div className="row">
                <button disabled={busy}>Save weekly schedule</button>
                {board.restaurant.availability.schedule && (
                  <button
                    type="button"
                    disabled={busy}
                    className="outline"
                    onClick={() => void save('/schedule', 'PUT', { schedule: null })}
                  >
                    Restore daily availability settings
                  </button>
                )}
              </div>
            </form>
          </details>
          <h3>Menu & inventory</h3>
          <label>
            Menu item
            <select value={key} onChange={(e) => select(e.target.value)}>
              <option value="new">Create dish</option>
              {board.menu.map((d) => (
                <option value={d.id} key={d.id}>
                  {d.name} · {d.id}
                </option>
              ))}
            </select>
          </label>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              save(
                '/menu' + (key === 'new' ? '' : '/' + key),
                key === 'new' ? 'POST' : 'PATCH',
                form,
              )
            }}
          >
            <label>
              Dish name
              <input
                required
                maxLength={80}
                value={form.name}
                onChange={(e) => update({ ...form, name: e.target.value })}
              />
            </label>
            {(
              [
                ['price', 'Price (₹)', 1, 100000],
                ['prep_minutes', 'Preparation minutes', 1, 1440],
                ['spice_level', 'Spice level', 0, 5],
              ] as const
            ).map(([k, l, min, max]) => (
              <label key={k}>
                {l}
                <input
                  required
                  type="number"
                  min={min}
                  max={max}
                  value={form[k]}
                  onChange={(e) => update({ ...form, [k]: Number(e.target.value) })}
                />
              </label>
            ))}
            <label>
              Diet classification
              <select
                value={form.veg_type}
                onChange={(e) => update({ ...form, veg_type: e.target.value as Dish['veg_type'] })}
              >
                {['veg', 'egg', 'nonveg'].map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={form.jain_friendly}
                onChange={(e) => update({ ...form, jain_friendly: e.target.checked })}
              />{' '}
              Jain friendly
            </label>
            <fieldset>
              <legend>Declared allergens</legend>
              {(['dairy', 'egg', 'peanut', 'tree_nut', 'soy', 'shellfish', 'gluten'] as const).map(
                (a) => (
                  <label key={a}>
                    <input
                      type="checkbox"
                      checked={form.allergens.includes(a)}
                      onChange={(e) =>
                        update({
                          ...form,
                          allergens: e.target.checked
                            ? [...form.allergens, a]
                            : form.allergens.filter((t) => t !== a),
                        })
                      }
                    />{' '}
                    {a}{' '}
                  </label>
                ),
              )}
            </fieldset>
            <button disabled={busy} className="outline">
              {key === 'new' ? 'Create dish' : 'Save dish'}
            </button>
          </form>
          {key !== 'new' && (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault()
                save('/menu/' + key + '/stock', 'PUT', {
                  enabled,
                  units: stock === '' ? null : Number(stock),
                })
              }}
            >
              <label>
                Units available (blank for unlimited)
                <input
                  type="number"
                  min="0"
                  max="100000"
                  value={stock}
                  onChange={(e) => units(e.target.value)}
                />
              </label>
              <label>
                <input type="checkbox" checked={enabled} onChange={(e) => sale(e.target.checked)} />{' '}
                On sale
              </label>
              <button disabled={busy} className="outline">
                Update stock
              </button>
            </form>
          )}
          <h3>Last 30 days</h3>
          <p>
            {board.summary.orders} orders · ₹{board.summary.revenue} sales ·{' '}
            {board.summary.cancelled} cancellations · {board.summary.rejected} kitchen rejections
          </p>
          {board.demand.map((d) => (
            <small key={d.name}>
              {d.name} · {d.quantity} units
            </small>
          ))}
          <h3>Order queue & history</h3>
          <button
            onClick={() =>
              api<Board>(base)
                .then(set)
                .catch((e) => error(e.message))
            }
          >
            Refresh queue
          </button>
          {!board.orders.length && <p>No orders for this restaurant yet.</p>}
          {board.orders.map((o) => {
            const stages = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']
            const i = stages.indexOf(o.status)
            return (
              <article className="order stack" key={o.id}>
                <b>
                  {o.status} · ₹{o.total}
                </b>
                <small>
                  {o.id} · {new Date(o.created).toLocaleString()}
                </small>
                {o.items.map((d, i) => (
                  <span key={i}>
                    {d.quantity} × {d.name}
                  </span>
                ))}
                {(o.simulation.preparation > 0 || o.simulation.delivery > 0) && (
                  <small>
                    Simulated delays · prep {o.simulation.preparation}m · travel{' '}
                    {o.simulation.delivery}m
                  </small>
                )}
                {i >= 0 && i < 4 && (
                  <details>
                    <summary>Update simulated delays</summary>
                    <form
                      key={o.id + JSON.stringify(o.simulation)}
                      className="stack"
                      onSubmit={(e) => {
                        e.preventDefault()
                        const form = new FormData(e.currentTarget)
                        save('/orders/' + o.id + '/delay', 'PUT', {
                          preparation: Number(form.get('preparation') ?? o.simulation.preparation),
                          delivery: Number(form.get('delivery')),
                        })
                      }}
                    >
                      <label>
                        Preparation delay (min)
                        <input
                          type="number"
                          min={0}
                          max={180}
                          required
                          disabled={i === 3}
                          name="preparation"
                          defaultValue={o.simulation.preparation}
                        />
                      </label>
                      <label>
                        Delivery delay (min)
                        <input
                          type="number"
                          min={0}
                          max={180}
                          required
                          name="delivery"
                          defaultValue={o.simulation.delivery}
                        />
                      </label>
                      <button className="outline" disabled={busy}>
                        Save delays
                      </button>
                    </form>
                  </details>
                )}
                {o.status === 'PLACED' && (
                  <button
                    type="button"
                    className="outline"
                    disabled={busy}
                    onClick={() => save('/orders/' + o.id, 'POST', { stage: 'REJECTED' })}
                  >
                    Reject simulated order
                  </button>
                )}
                {i >= 0 && i < 4 && (
                  <button
                    className="outline"
                    disabled={busy}
                    onClick={() => save('/orders/' + o.id, 'POST', { stage: stages[i + 1] })}
                  >
                    Move to {stages[i + 1]}
                  </button>
                )}
              </article>
            )
          })}
          <details>
            <summary>Operator activity</summary>
            {board.audit.map((a, i) => (
              <p key={i}>
                <small>
                  {new Date(a.created).toLocaleString()} · Operator {a.uid} · {a.action} ·{' '}
                  {a.detail}
                </small>
              </p>
            ))}
          </details>
        </>
      )}
    </section>
  )
}
