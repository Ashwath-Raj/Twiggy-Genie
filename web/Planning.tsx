import React, { useEffect, useRef, useState } from 'react'
import { api, apiRaw } from './api'
import type { Item } from '../server/catalogue.ts'
import type { generatePlan, MealParticipant, spending } from '../server/planning.ts'
import type { sharedGroup, sharedGroups } from '../server/groups.ts'
import type { Order, Cart } from '../server/commerce.ts'
import type { Restaurant } from '../server/schema.ts'

type Plan = ReturnType<typeof generatePlan>
type Group = ReturnType<typeof sharedGroup>
type Message = (error: unknown) => void
type Task = (action: () => Promise<void>) => void
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)
const dateTime = (n: number) =>
  new Date(n).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  })
const money = (n: number) => '₹' + n.toLocaleString('en-IN')
const formValues = (e: React.FormEvent<HTMLFormElement>) => {
  e.preventDefault()
  return new FormData(e.currentTarget)
}
const read = (f: FormData, name: string) => String(f.get(name) ?? '')
function useLoad<T>(url: string, report: Message, version: number, refresh = 0) {
  const [data, setData] = useState<{ url: string; value: T }>()
  useEffect(() => {
    let mounted = true,
      running = false
    const get = async () => {
      if (!url || running) return
      running = true
      try {
        const value = await api<T>(url)
        if (mounted) setData({ url, value })
      } catch (e) {
        if (mounted) report(e)
      } finally {
        running = false
      }
    }
    void get()
    const timer = refresh ? window.setInterval(get, refresh) : undefined
    return () => {
      mounted = false
      window.clearInterval(timer)
    }
  }, [url, version, refresh, report])
  return data?.url === url ? data.value : undefined
}
function useDraftRequest() {
  const pending = useRef<{ signature: string; key: string } | undefined>(undefined)
  return async function create<T>(path: string, body: unknown): Promise<T> {
    const payload = JSON.stringify(body)
    const signature = JSON.stringify([path, payload])
    if (pending.current?.signature !== signature)
      pending.current = { signature, key: crypto.randomUUID() }
    const current = pending.current
    const response = await apiRaw(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': current.key },
      body: payload,
    })
    const value = (await response.json()) as T
    if (pending.current === current) pending.current = undefined
    return value
  }
}
type SectionProps = { run: Task; report: Message; version: number; onCartReady?: () => void }
type Menu = { restaurants: Restaurant[]; dishes: Item[] }
type ScheduleDish = {
  id: string
  name: string
  date?: string
  meal?: string
  source?: 'cart' | 'receipt'
  plan?: { id: string; index: number; quantity: number }
}
function ScheduleForm({ dish, run, done }: { dish: ScheduleDish; run: Task; done: () => void }) {
  const scheduleRequest = useDraftRequest()
  const initial =
    (dish.date ?? today()) +
    'T' +
    (dish.meal === 'Breakfast'
      ? '08:00'
      : dish.meal === 'Lunch'
        ? '12:30'
        : dish.meal === 'Snack'
          ? '16:00'
          : '19:00')
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        const f = formValues(e)
        run(async () => {
          await scheduleRequest('reminders', {
            label: read(f, 'label'),
            ...(dish.source === 'cart'
              ? { source: 'cart' }
              : dish.source === 'receipt'
                ? { source: 'receipt', order_id: dish.id }
                : dish.plan
                  ? { source: 'plan', plan_id: dish.plan.id, index: dish.plan.index }
                  : { dish_id: dish.id, quantity: Number(f.get('quantity')) }),
            due: Date.parse(read(f, 'due') + ':00+05:30'),
            repeat: read(f, 'repeat'),
          })
          done()
        })
      }}
    >
      <h4>
        Schedule a draft for {dish.name}
        {dish.plan && ' × ' + dish.plan.quantity}
      </h4>
      <label>
        Draft name
        <input required maxLength={90} name="label" defaultValue={dish.name} />
      </label>
      <label>
        Review time (India)
        <input required type="datetime-local" name="due" defaultValue={initial} />
      </label>
      <div className="row">
        {!dish.source && !dish.plan && (
          <label>
            Quantity
            <input type="number" name="quantity" min={1} max={100} defaultValue={1} required />
          </label>
        )}
        <label>
          Recurrence
          <select name="repeat">
            <option value="once">Once</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </select>
        </label>
      </div>
      <button className="primary">Save scheduled draft</button>
      <button type="button" className="link" onClick={done}>
        Close scheduling
      </button>
    </form>
  )
}
function Meals({ run, report, version, onCartReady }: SectionProps) {
  const create = useDraftRequest()
  const plans = useLoad<Plan[]>('plans', report, version)
  const [selected, select] = useState(''),
    [swap, setSwap] = useState<number>(),
    [schedule, setSchedule] = useState<ScheduleDish>(),
    [participants, setParticipants] = useState<(MealParticipant & { key: number })[]>([])
  const participantKey = useRef(0)
  function editParticipant(key: number, change: Partial<MealParticipant>) {
    setParticipants((previous) =>
      previous.map((member) => (member.key === key ? { ...member, ...change } : member)),
    )
  }
  const plan = plans?.find((p) => p.id === selected) ?? plans?.[0]
  const choices = useLoad<Item[]>(
    plan && swap !== undefined ? 'plans/' + plan.id + '/options/' + swap : '',
    report,
    version,
  )
  return (
    <div className="stack">
      <form
        className="stack"
        onSubmit={(e) => {
          const f = formValues(e)
          run(async () => {
            const p = await create<Plan>('plans', {
              name: read(f, 'name'),
              start: read(f, 'start'),
              days: Number(f.get('days')),
              meals: f.getAll('meals'),
              budget: Number(f.get('budget')),
              constraints: {
                portions: Number(f.get('portions')),
                participants: participants.length
                  ? participants.map(({ name, diet, allergens }) => ({ name, diet, allergens }))
                  : undefined,
                maxPrep: read(f, 'maxPrep') ? Number(f.get('maxPrep')) : undefined,
                maxRepeats: read(f, 'maxRepeats') ? Number(f.get('maxRepeats')) : undefined,
              },
            })
            select(p.id)
            setSwap(undefined)
            setSchedule(undefined)
          })
        }}
      >
        <h3>Build a meal plan</h3>
        <label>
          Plan name
          <input name="name" defaultValue="My meal plan" required maxLength={90} />
        </label>
        <div className="row">
          <label>
            Start date
            <input type="date" required name="start" defaultValue={today()} />
          </label>
          <label>
            Duration
            <select name="days">
              {Array.from({ length: 14 }, (_, index) => index + 1).map((days) => (
                <option key={days} value={days}>
                  {days} {days === 1 ? 'day' : 'days'}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Total plan budget (₹)
          <input name="budget" type="number" min={1} max={1000000} defaultValue={1500} required />
        </label>
        <div className="row">
          <label>
            Portions per meal
            <input
              name="portions"
              type="number"
              min={Math.max(1, participants.length)}
              max={100}
              defaultValue={1}
              required
            />
          </label>
          <label>
            Max preparation (minutes)
            <input name="maxPrep" type="number" min={1} max={240} placeholder="Any" />
          </label>
          <label>
            Max repeats per dish family
            <input name="maxRepeats" type="number" min={1} max={56} placeholder="Any" />
          </label>
        </div>
        <details>
          <summary>
            Household restrictions{participants.length > 0 ? ' (' + participants.length + ')' : ''}
          </summary>
          <p>Each shared dish must meet every listed member’s restrictions.</p>
          {participants.map(({ key, name, diet, allergens }, index) => (
            <fieldset className="stack" key={key}>
              <legend>Household member {index + 1}</legend>
              <div className="row">
                <label>
                  Name{' '}
                  <input
                    value={name}
                    maxLength={40}
                    required
                    onChange={(event) => editParticipant(key, { name: event.target.value })}
                  />
                </label>
                <label>
                  Diet
                  <select
                    value={diet}
                    onChange={(event) =>
                      editParticipant(key, { diet: event.target.value as MealParticipant['diet'] })
                    }
                  >
                    <option value="nonveg">No added diet restriction</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="veg">Vegetarian</option>
                    <option value="jain">Jain</option>
                  </select>
                </label>
              </div>
              <fieldset>
                <legend>Exclude allergens</legend>
                {(
                  ['dairy', 'egg', 'peanut', 'tree_nut', 'soy', 'shellfish', 'gluten'] as const
                ).map((allergen) => (
                  <label key={allergen}>
                    <input
                      type="checkbox"
                      checked={allergens.includes(allergen)}
                      onChange={(event) =>
                        editParticipant(key, {
                          allergens: event.target.checked
                            ? [...allergens, allergen]
                            : allergens.filter((value) => value !== allergen),
                        })
                      }
                    />
                    {allergen.replace('_', ' ')}
                  </label>
                ))}
              </fieldset>
              <button
                type="button"
                className="link"
                onClick={() =>
                  setParticipants((members) => members.filter((member) => member.key !== key))
                }
              >
                Remove household member {index + 1}
              </button>
            </fieldset>
          ))}
          <button
            type="button"
            className="outline"
            disabled={participants.length >= 12}
            onClick={() => {
              const key = ++participantKey.current
              setParticipants((members) => [
                ...members,
                { key, name: '', diet: 'nonveg', allergens: [] },
              ])
            }}
          >
            Add household member
          </button>
        </details>
        <fieldset>
          <legend>Meals each day</legend>
          {['Breakfast', 'Lunch', 'Snack', 'Dinner'].map((s) => (
            <label key={s}>
              <input type="checkbox" name="meals" value={s} defaultChecked={s === 'Lunch'} />
              {s}
            </label>
          ))}
        </fieldset>
        <button className="primary">Generate meal plan</button>
      </form>
      {plans?.length ? (
        <>
          <label>
            Saved plans
            <select
              value={plan?.id}
              onChange={(e) => {
                select(e.target.value)
                setSwap(undefined)
                setSchedule(undefined)
              }}
            >
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.start}
                </option>
              ))}
            </select>
          </label>
          {plan && (
            <>
              <h3>{plan.name}</h3>
              <p>
                {money(plan.total)} of {money(plan.budget)} · {plan.slots[0]?.quantity ?? 1} per
                meal
              </p>
              {!!plan.constraints?.participants?.length && (
                <p>
                  Household members ·{' '}
                  {plan.constraints.participants.map(({ name }) => name).join(', ')}
                </p>
              )}
              {plan.minimum !== undefined && (
                <small>
                  The least expensive plan at creation was {money(plan.minimum)}. This plan uses the
                  available budget to improve variety, meal fit and your preferences.
                </small>
              )}
              {plan.slots.map((s, i) => (
                <section key={plan.id + i} className="stack">
                  <small>
                    {s.date} · {s.meal}
                  </small>
                  <strong>
                    {s.dish.name} × {s.quantity} · {money(s.cost)}
                  </strong>
                  <span>
                    {s.dish.restaurant} · {s.dish.cuisine}
                  </span>
                  {s.blocked && <small>{s.blocked}</small>}
                  <div className="row">
                    <button className="outline" onClick={() => setSwap(swap === i ? undefined : i)}>
                      Substitute
                    </button>
                    <button
                      className="outline"
                      disabled={!!s.blocked}
                      onClick={() => {
                        setSchedule({
                          id: s.dish.id,
                          name: s.dish.name,
                          date: s.date,
                          meal: s.meal,
                          plan: { id: plan.id, index: i, quantity: s.quantity },
                        })
                        setSwap(undefined)
                      }}
                    >
                      Schedule draft
                    </button>
                    <button
                      className="outline"
                      disabled={!!s.blocked}
                      onClick={() =>
                        run(async () => {
                          await api('plans/' + plan.id + '/prepare', { index: i })
                          onCartReady?.()
                        })
                      }
                    >
                      Review in cart
                    </button>
                  </div>
                  {swap === i &&
                    choices &&
                    (choices.length ? (
                      <form
                        className="row"
                        onSubmit={(e) => {
                          const f = formValues(e)
                          run(async () => {
                            await api('plans/' + plan.id + '/substitute', {
                              index: i,
                              dish_id: read(f, 'dish'),
                            })
                            setSwap(undefined)
                          })
                        }}
                      >
                        <label>
                          Alternative dish
                          <select name="dish">
                            {choices.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.name} · {d.restaurant} · {money(d.price * s.quantity)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button className="outline">Replace meal</button>
                      </form>
                    ) : (
                      <small>No alternatives fit the current schedule and plan limits.</small>
                    ))}
                  {schedule?.id === s.dish.id &&
                    schedule?.date === s.date &&
                    schedule?.meal === s.meal && (
                      <ScheduleForm dish={schedule} run={run} done={() => setSchedule(undefined)} />
                    )}
                </section>
              ))}
              <form
                className="row"
                onSubmit={(e) => {
                  const f = formValues(e)
                  run(async () => {
                    const copied = await api<Plan>('plans/' + plan.id + '/reuse', {
                      start: read(f, 'start'),
                    })
                    select(copied.id)
                    setSwap(undefined)
                    setSchedule(undefined)
                  })
                }}
              >
                <label>
                  Reuse starting
                  <input type="date" name="start" required defaultValue={today()} />
                </label>
                <button className="outline">Copy plan</button>
              </form>
              <button
                className="link"
                onClick={() =>
                  run(async () => {
                    await api('plans/' + plan.id, undefined, 'DELETE')
                    setSwap(undefined)
                    setSchedule(undefined)
                  })
                }
              >
                Delete this plan
              </button>
            </>
          )}
        </>
      ) : (
        plans && <p>Your saved plans will appear here.</p>
      )}
    </div>
  )
}
type ReminderData = {
  inbox?: {
    id: string
    due: number
    received: number
    seen: number | null
    label: string
    actionable: number
  }[]
  settings: { enabled: boolean; quietStart: number; quietEnd: number; browserAlerts?: boolean }
  reminders: {
    id: string
    dish: string
    items: { dish_id: string; name: string; quantity: number }[]
    quantity: number
    label: string
    due: number
    repeat: string
    status: string
  }[]
}
function Reminders({ run, report, version, onCartReady }: SectionProps) {
  const data = useLoad<ReminderData>('reminders', report, version, 15000)
  const basket = useLoad<Cart>('cart', report, version)
  const orders = useLoad<Order[]>('orders', report, version)
  const [source, setSource] = useState<ScheduleDish>()
  if (!data) return <p>Loading scheduled drafts…</p>
  const p = data.settings
  return (
    <div className="stack">
      <form
        className="stack"
        key={JSON.stringify(p)}
        onSubmit={(e) => {
          const f = formValues(e)
          const wantsAlerts = f.has('browserAlerts')
          const permission =
            wantsAlerts && typeof Notification !== 'undefined'
              ? Notification.permission === 'default'
                ? Notification.requestPermission()
                : Promise.resolve(Notification.permission)
              : Promise.resolve('denied')
          run(async () => {
            const browserAlerts = wantsAlerts && (await permission) === 'granted'
            await api(
              'reminders/settings',
              {
                enabled: f.has('enabled'),
                browserAlerts,
                quietStart: Number(f.get('start')),
                quietEnd: Number(f.get('end')),
              },
              'PUT',
            )
            if (wantsAlerts && !browserAlerts)
              report('Browser permission is off. Due reminders can still show in Twiggy Genie.')
          })
        }}
      >
        <h3>Reminder preferences</h3>
        <label>
          <input type="checkbox" name="enabled" defaultChecked={p.enabled} />
          Show due reminders
        </label>
        <div className="row">
          {(['start', 'end'] as const).map((key) => (
            <label key={key}>
              Quiet hours {key} (India)
              <select name={key} defaultValue={key === 'start' ? p.quietStart : p.quietEnd}>
                {Array.from({ length: 24 }, (_, i) => (
                  <option key={i} value={i}>
                    {String(i).padStart(2, '0')}:00
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        {typeof Notification !== 'undefined' && (
          <label>
            <input type="checkbox" name="browserAlerts" defaultChecked={p.browserAlerts} />
            Browser alerts while Twiggy Genie is open
          </label>
        )}
        {p.enabled && p.browserAlerts && (
          <p role="status">Browser alerts are enabled for this account.</p>
        )}
        <small>Choose the same start and end to allow reminders at any hour.</small>
        <button className="outline">Save reminder preferences</button>
      </form>
      <h3>Prepare a routine order</h3>
      {basket && basket.items.length > 0 && (
        <button
          className="outline"
          onClick={() =>
            setSource({ source: 'cart', id: 'cart', name: basket.items[0].restaurant + ' cart' })
          }
        >
          Schedule current cart · {money(basket.total)}
        </button>
      )}
      {!!orders?.filter((o) => !['CANCELLED', 'REJECTED'].includes(o.status)).length && (
        <form
          className="row"
          onSubmit={(e) => {
            const f = formValues(e)
            const o = orders.find((o) => o.order_id === f.get('receipt'))
            if (o)
              setSource({
                source: 'receipt',
                id: o.order_id,
                name: o.items[0].restaurant + ' order',
              })
          }}
        >
          <label>
            Previous order
            <select name="receipt">
              {orders
                .filter((o) => !['CANCELLED', 'REJECTED'].includes(o.status))
                .map((o) => (
                  <option key={o.order_id} value={o.order_id}>
                    {dateTime(o.created)} · {o.items[0]?.restaurant} · {money(o.total)}
                  </option>
                ))}
            </select>
          </label>
          <button className="outline">Repeat a previous order</button>
        </form>
      )}
      {source && (
        <ScheduleForm key={source.id} dish={source} run={run} done={() => setSource(undefined)} />
      )}
      <h3>Reminder inbox</h3>
      {!data.inbox?.length && (
        <p>Scheduled notices appear here once their due time and quiet hours allow delivery.</p>
      )}
      <ul>
        {data.inbox?.map((notice) => (
          <li key={notice.id + ':' + notice.due}>
            <strong>{notice.label}</strong> · {dateTime(notice.received)} IST ·{' '}
            {notice.actionable ? 'Draft ready' : 'Past occurrence'}
            {notice.seen === null && (
              <button
                className="link"
                onClick={() =>
                  run(() => api('reminders/' + notice.id + '/read', { due: notice.due }))
                }
              >
                Mark read
              </button>
            )}
          </li>
        ))}
      </ul>
      <h3>Scheduled drafts</h3>
      {!data.reminders.length && <p>Choose Schedule draft on a meal in your plan.</p>}
      {data.reminders.map((r) => (
        <section key={r.id} className="stack">
          <strong>{r.label}</strong>
          <span>
            {r.items.map((l) => l.quantity + ' × ' + l.name).join(', ')} · {dateTime(r.due)} IST ·{' '}
            {r.repeat} · {r.status}
          </span>
          {r.status === 'active' && (
            <div className="row">
              {['prepare', 'snooze', 'skip', 'cancel']
                .filter((a) => a !== 'snooze' || Date.now() >= r.due)
                .map((a) => (
                  <button
                    key={a}
                    className="outline"
                    onClick={() =>
                      run(async () => {
                        await api('reminders/' + r.id, { action: a })
                        if (a === 'prepare') onCartReady?.()
                      })
                    }
                  >
                    {
                      {
                        prepare: 'Review in cart',
                        snooze: 'Remind in 1 hour',
                        skip: 'Skip occurrence',
                        cancel: 'Cancel schedule',
                      }[a]
                    }
                  </button>
                ))}
            </div>
          )}
        </section>
      ))}
    </div>
  )
}
function Groups({ run, report, version, onCartReady }: SectionProps) {
  const create = useDraftRequest()
  const list = useLoad<ReturnType<typeof sharedGroups>>('shared-groups', report, version, 10000)
  const [selected, select] = useState(''),
    [key, setKey] = useState(''),
    [restaurants, setRestaurants] = useState<Restaurant[]>([]),
    [menu, setMenu] = useState<Item[]>([]),
    [discard, setDiscard] = useState(false)
  const gid = selected || list?.[0]?.id || ''
  const g = useLoad<Group>(gid ? 'shared-groups/' + gid : '', report, version, 4000)
  useEffect(() => {
    let active = true
    api<Menu>('restaurants/search', {})
      .then((x) => {
        if (active) setRestaurants(x.restaurants)
      })
      .catch(report)
    return () => {
      active = false
    }
  }, [report])
  const rid = g?.restaurant.id
  useEffect(() => {
    let active = true
    setMenu([])
    if (rid)
      api<Menu>('menu', { restaurant_id: rid, limit: 100 })
        .then((x) => {
          if (active) setMenu(x.dishes)
        })
        .catch(report)
    return () => {
      active = false
    }
  }, [rid, report])
  const choose = (id: string, invite = '') => {
    select(id)
    setKey(invite)
    setDiscard(false)
  }
  const action = (body: unknown, cartReady = false) =>
    run(async () => {
      const r = await api<{ group: Group; key?: string }>('shared-groups/' + gid, body)
      if (r.key) setKey(r.key)
      if (cartReady) onCartReady?.()
    })
  const organizer = g?.self === g?.organizer
  const self = g?.participants.find((m) => m.id === g.self)
  return (
    <div className="stack">
      <form
        className="stack"
        onSubmit={(e) => {
          const f = formValues(e)
          run(async () => {
            const r = await create<{ group: Group; key?: string }>('shared-groups', {
              restaurant_id: read(f, 'restaurant'),
              budget: Number(f.get('budget')),
            })
            choose(r.group.id, r.key)
          })
        }}
      >
        <h3>Start a shared cart</h3>
        <label>
          Restaurant
          <select aria-label="Restaurant" name="restaurant" required>
            {restaurants.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Your contribution limit (₹)
          <input required type="number" min={1} max={1000000} name="budget" defaultValue={500} />
        </label>
        <button className="primary" disabled={!restaurants.length}>
          Create group
        </button>
      </form>
      <form
        className="stack"
        onSubmit={(e) => {
          const f = formValues(e)
          run(async () => {
            const r = await api<Group>('shared-groups/join', {
              key: read(f, 'key').trim(),
              budget: Number(f.get('budget')),
            })
            choose(r.id)
          })
        }}
      >
        <h3>Join a group</h3>
        <label>
          Invitation code
          <input name="key" required autoComplete="off" />
        </label>
        <label>
          Joining contribution limit (₹)
          <input name="budget" type="number" min={1} max={1000000} required defaultValue={500} />
        </label>
        <button className="outline">Join group</button>
      </form>
      {list?.length ? (
        <label>
          Your groups
          <select value={gid} onChange={(e) => choose(e.target.value)}>
            {list.map((r) => (
              <option key={r.id} value={r.id}>
                {r.restaurant} · {r.state}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {g && (
        <>
          <h3>
            {g.restaurant.name} · {money(g.total)}
          </h3>
          <p>Shared cart · {g.state}</p>
          {organizer && g.state === 'open' && (
            <button className="outline" onClick={() => action({ action: 'renew-invitation' })}>
              Issue new invitation code
            </button>
          )}
          {key && g.state === 'open' && (
            <label>
              Share this code with participants
              <input readOnly value={key} onFocus={(e) => e.target.select()} />
            </label>
          )}
          <h4>Contributions</h4>
          {g.participants.map((m) => (
            <div key={m.id} className="stack">
              <strong>
                {m.name}
                {m.id === g.self ? ' (you)' : ''}
                {m.id === g.organizer ? ' · organizer' : ''} · {money(m.total)} / {money(m.budget)}
              </strong>
              {g.lines
                .filter((l) => l.participant === m.id)
                .map((l) => (
                  <div key={l.dish_id} className="between">
                    <span>
                      {l.quantity} × {l.name} · {money(l.subtotal)}
                    </span>
                    {g.state === 'open' && m.id === g.self && (
                      <button
                        className="link"
                        onClick={() => action({ action: 'line', dish_id: l.dish_id, quantity: 0 })}
                      >
                        Remove dish
                      </button>
                    )}
                  </div>
                ))}
              {organizer && m.id !== g.self && g.state === 'open' && (
                <button
                  className="link"
                  onClick={() => action({ action: 'remove', participant: m.id })}
                >
                  Remove {m.name}
                </button>
              )}
            </div>
          ))}
          {g.state === 'open' && (
            <>
              <form
                className="row"
                key={g.id + 'budget' + self?.budget}
                onSubmit={(e) => {
                  const f = formValues(e)
                  action({ action: 'budget', budget: Number(f.get('budget')) })
                }}
              >
                <label>
                  Update your limit (₹)
                  <input
                    name="budget"
                    required
                    type="number"
                    min={1}
                    max={1000000}
                    defaultValue={self?.budget}
                  />
                </label>
                <button className="outline">Save limit</button>
              </form>
              <form
                className="stack"
                onSubmit={(e) => {
                  const f = formValues(e)
                  action({
                    action: 'line',
                    dish_id: read(f, 'dish'),
                    quantity: Number(f.get('quantity')),
                  })
                }}
              >
                <label>
                  Your dish
                  <select aria-label="Your dish" name="dish" required>
                    {menu.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} · {money(d.price)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Total quantity for this dish
                  <input
                    required
                    type="number"
                    name="quantity"
                    min={1}
                    max={100}
                    defaultValue={1}
                  />
                </label>
                <button className="outline" disabled={!menu.length}>
                  Save contribution
                </button>
              </form>
              {organizer && (
                <button
                  className="primary"
                  disabled={!g.lines.length}
                  onClick={() => action({ action: 'lock' })}
                >
                  Lock shared cart
                </button>
              )}
            </>
          )}
          {organizer && (g.state === 'locked' || g.state === 'staged') && (
            <>
              <button className="outline" onClick={() => action({ action: 'unlock' })}>
                Unlock for changes
              </button>
              {g.state === 'locked' ? (
                <button className="primary" onClick={() => action({ action: 'stage' }, true)}>
                  Review group in cart
                </button>
              ) : (
                <>
                  <button className="primary" onClick={onCartReady}>
                    Continue to checkout
                  </button>
                  <button
                    className="link"
                    onClick={() => {
                      if (!discard) setDiscard(true)
                      else
                        run(async () => {
                          await api('shared-groups/' + gid + '/discard', { clear_cart: true })
                          setDiscard(false)
                        })
                    }}
                  >
                    {discard
                      ? 'Confirm clearing your current cart and reopening the group'
                      : 'Discard staged cart'}
                  </button>
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
type Spend = ReturnType<typeof spending>
function Spending({ run, report, version }: SectionProps) {
  const [period, setPeriod] = useState('week'),
    [date, setDate] = useState(today()),
    [extra, setExtra] = useState(0)
  const s = useLoad<Spend>(
    date ? 'spending?period=' + period + '&date=' + date + '&extra=' + extra : '',
    report,
    version,
  )
  return (
    <div className="stack">
      <h3>Spending insights</h3>
      <div className="row">
        <label>
          Period
          <select aria-label="Period" value={period} onChange={(e) => setPeriod(e.target.value)}>
            <option value="day">Daily</option>
            <option value="week">Weekly</option>
            <option value="month">Monthly</option>
          </select>
        </label>
        <label>
          Date in period
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
      {s && (
        <>
          <strong>
            {money(s.total)} in orders · {s.start} to {s.end}
          </strong>
          <p>
            {s.orders} {s.orders === 1 ? 'order' : 'orders'} · {money(s.average)} average per order
            · {money(s.previous)} in the preceding {s.period}
          </p>
          <section className="stack">
            <h4>Personal spending target</h4>
            <p>
              Observed personal spending {money(s.personalTotal)} · {money(s.previousPersonal)} in
              the preceding {s.period}
            </p>
            {s.remaining !== null && (
              <strong>
                {s.remaining < 0
                  ? money(-s.remaining) + ' over target'
                  : money(s.remaining) + ' left in target'}
              </strong>
            )}
            {s.projection.method === 'weekday_history' && !!s.forecastOver && (
              <small>Projected to go {money(s.forecastOver)} over target.</small>
            )}
            <form
              className="row"
              key={period + ':' + s.target}
              onSubmit={(e) => {
                const f = formValues(e)
                const amount = read(f, 'target')
                run(() =>
                  api(
                    'spending/targets',
                    { period, target: amount ? Number(amount) : null },
                    'PUT',
                  ),
                )
              }}
            >
              <label>
                {period === 'day' ? 'Daily' : period === 'week' ? 'Weekly' : 'Monthly'} target (₹)
                <input
                  name="target"
                  type="number"
                  min="1"
                  max="1000000"
                  defaultValue={s.target ?? ''}
                />
              </label>
              <button className="outline">Save spending target</button>
              <small>Clear the amount to remove your target.</small>
            </form>
          </section>
          <section className="stack">
            <h4>Forecast and planned meals</h4>
            {s.plannedVersusActual.orders.length > 0 && (
              <p>
                Across {s.plannedVersusActual.orders.length} purchases from prepared meal plans, the
                planned item costs totalled {money(s.plannedVersusActual.planned)} and the
                attributed receipt costs totalled {money(s.plannedVersusActual.actual)}.
                {s.plannedVersusActual.unplanned > 0 &&
                  ' Extras on those receipts cost ' + money(s.plannedVersusActual.unplanned) + '.'}
              </p>
            )}
            {s.projection.method === 'weekday_history' ? (
              <>
                <strong>{money(s.projection.point)} projected</strong>
                <p>
                  Historical range {money(s.projection.lower)}–{money(s.projection.upper)} from{' '}
                  {s.projection.samples} comparable periods. The estimate uses the median and the
                  range uses the 10th and 90th percentiles of past spending.
                  {s.projection.trend &&
                    ' The four newest comparable periods show ' +
                      s.projection.trend +
                      ' spending, so this estimate uses those periods.'}
                </p>
              </>
            ) : s.projection.method === 'closed_period' ? (
              <p>This period is complete. Personal spending was {money(s.personalTotal)}.</p>
            ) : (
              <p>
                Insufficient history for a forecast. Observed spending so far is{' '}
                {money(s.personalTotal)}.
              </p>
            )}
            {s.forecastBacktest.meanAbsoluteError !== null && (
              <small>
                Historical forecast error averaged {money(s.forecastBacktest.meanAbsoluteError)}{' '}
                across {s.forecastBacktest.scored} closed periods. The range included actual
                spending in {s.forecastBacktest.intervalHits} of those periods.
              </small>
            )}
            {s.calibration && (
              <details>
                <summary>Forecast calibration by horizon</summary>
                <p>
                  Coverage is measured on closed historical windows. Bias is forecast minus actual
                  spending.
                </p>
                <table>
                  <caption>Historical spending forecast results</caption>
                  <thead>
                    <tr>
                      <th scope="col">Horizon</th>
                      <th scope="col">Scored</th>
                      <th scope="col">Abstained</th>
                      <th scope="col">Mean absolute error</th>
                      <th scope="col">Bias</th>
                      <th scope="col">Range coverage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.calibration.map((row) => (
                      <tr key={row.days}>
                        <th scope="row">{row.days} days</th>
                        <td>{row.scored}</td>
                        <td>{row.abstentions}</td>
                        <td>
                          {row.meanAbsoluteError === null ? '—' : money(row.meanAbsoluteError)}
                        </td>
                        <td>{row.meanBias === null ? '—' : money(row.meanBias)}</td>
                        <td>
                          {row.observedCoverage === null
                            ? '—'
                            : Math.round(row.observedCoverage * 100) + '%'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            )}
            <p>
              {money(s.planned.total)} across {s.planned.slots - s.planned.unavailable} upcoming
              meal slots.{' '}
              {s.planned.unavailable > 0 && s.planned.unavailable + ' slots need review.'} Saved
              plans can overlap and remain separate from the forecast.
            </p>
            <form
              className="row"
              onSubmit={(event) => setExtra(Number(formValues(event).get('extra')))}
            >
              <label>
                Additional spending scenario (₹)
                <input
                  name="extra"
                  type="number"
                  min={0}
                  max={1000000}
                  defaultValue={extra}
                  required
                />
              </label>
              <button className="outline">Compare scenario</button>
            </form>
            {s.scenario.extra > 0 && (
              <p role="status">
                With {money(s.scenario.extra)} added,{' '}
                {s.projection.method === 'insufficient_history' && 'at least '}
                {money(s.scenario.total)}
                {s.scenario.vsTarget !== null &&
                  (s.scenario.vsTarget < 0
                    ? ' · ' + money(-s.scenario.vsTarget) + ' over target'
                    : ' · ' + money(s.scenario.vsTarget) + ' below target')}
              </p>
            )}
          </section>
          {[
            ['By restaurant', s.restaurants],
            ['By cuisine', s.cuisines],
          ].map(([title, rows]) => (
            <section key={String(title)}>
              <h4>{String(title)}</h4>
              {(rows as Spend['cuisines']).length ? (
                (rows as Spend['cuisines']).map((r) => (
                  <div key={r.name} className="between">
                    <span>{r.name}</span>
                    <b>{money(r.amount)}</b>
                  </div>
                ))
              ) : (
                <p>No orders in this period.</p>
              )}
            </section>
          ))}
          <h4>Meal cost comparisons</h4>
          {s.meals.map((r) => (
            <div className="between" key={r.order}>
              <span>
                {r.date} · {r.restaurant}
              </span>
              <span>
                {money(r.total)} · {money(r.perItem)} per item
              </span>
            </div>
          ))}
          <h4>Your group contributions · {money(s.contributionTotal)}</h4>
          <small>
            Orders paid as organizer are included in spending. Contributions show your allocated
            share.
          </small>
          {s.allocations.map((r) => (
            <div key={r.order_id} className="between">
              <span>{dateTime(r.created)}</span>
              <b>{money(r.amount)}</b>
            </div>
          ))}
        </>
      )}
    </div>
  )
}
export type PlanningTab = 'Meal plans' | 'Scheduled drafts' | 'Shared groups' | 'Spending'
export default function Planning({
  onCartReady,
  initialTab = 'Meal plans',
}: {
  onCartReady?: () => void
  initialTab?: PlanningTab
}) {
  const [tab, setTab] = useState<PlanningTab>(initialTab),
    [version, setVersion] = useState(0),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false),
    locked = useRef(false)
  const report = React.useCallback(
    (err: unknown) => setMessage(err instanceof Error ? err.message : String(err)),
    [],
  )
  const run: Task = async (fn) => {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setMessage('')
    try {
      await fn()
      setVersion((n) => n + 1)
    } catch (e) {
      report(e)
    } finally {
      locked.current = false
      setBusy(false)
    }
  }
  const sections = {
    'Meal plans': Meals,
    'Scheduled drafts': Reminders,
    'Shared groups': Groups,
    Spending,
  }
  const Section = sections[tab as keyof typeof sections]
  return (
    <div className="stack">
      <nav className="row" aria-label="Planning sections" style={{ flexWrap: 'wrap' }}>
        {Object.keys(sections).map((name) => (
          <button
            className={tab === name ? 'primary' : 'outline'}
            key={name}
            aria-pressed={tab === name}
            onClick={() => {
              setTab(name as PlanningTab)
              setMessage('')
            }}
          >
            {name}
          </button>
        ))}
      </nav>
      {message && <p role="alert">{message}</p>}
      <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <Section {...{ run, report, version, onCartReady }} />
      </fieldset>
    </div>
  )
}
