import { useRead } from './ReadStatus'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { api } from './api'
import type { Item } from '../server/catalogue.ts'
import type { RecommendationRequest, RecommendationResult } from '../server/recommendations.ts'
import type { FeedbackValue } from '../server/preferences/recommendation-feedback.ts'

type Group = { id: string; restaurant: string }
type Rating = { dish_id: string; dish?: string; value: FeedbackValue; at: number }
type Feedback = { ratings: Rating[]; history: Rating[] }
const mealNames = {
  now: 'Local time of day',
  any: 'Any time',
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  snack: 'Snack',
  dinner: 'Dinner',
}
const occasionNames = {
  everyday: 'Everyday',
  work_lunch: 'Work lunch',
  family: 'Family meal',
  celebration: 'Celebration',
  quick_bite: 'Quick bite',
}
const weatherNames = {
  none: 'No weather preference',
  live: 'Look up current city weather',
  hot: 'Hot weather',
  rainy: 'Rainy weather',
  cool: 'Cool weather',
  mild: 'Mild weather',
}
const feedbackLabels = { helpful: 'Helpful', not_for_me: 'Not for me' }
const label = (s: string) => s.replaceAll('_', ' ')
const formatMoney = (n: number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(n)

export default function Recommendations({
  renderDish,
  initialDish,
}: {
  renderDish?: (d: Item) => ReactNode
  initialDish?: string
}) {
  const [meal, setMeal] = useState<keyof typeof mealNames>('now')
  const [occasion, setOccasion] = useState<keyof typeof occasionNames>('everyday')
  const [weather, setWeather] = useState<keyof typeof weatherNames>('none')
  const [group, setGroup] = useState('')
  const [cuisine, setCuisine] = useState('')
  const [budget, setBudget] = useState('')
  const [portions, setPortions] = useState('')
  const [reorder, setReorder] = useState(false)
  const [result, setResult] = useState<RecommendationResult>()
  const { data: groups = [], status: groupStatus } = useRead<Group[]>(
    'recommendations/groups',
    'recommendation groups',
  )
  const [related, setRelated] = useState(initialDish)
  const [feedback, setFeedback] = useState<Feedback>()
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [feedbackStatus, setFeedbackStatus] = useState('')

  const warn = (e: unknown) => setError((e as Error).message)
  async function load(request: RecommendationRequest) {
    setError('')
    setBusy(true)
    try {
      setResult(await api<RecommendationResult>('recommendations', request))
    } catch (e) {
      setResult(undefined)
      warn(e)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    setRelated(initialDish)
    if (initialDish) void load({ similarTo: initialDish, meal: 'any' })
  }, [initialDish])
  function submit(e: FormEvent) {
    e.preventDefault()
    void load({
      meal,
      occasion,
      currentWeather: weather === 'live',
      weather: weather === 'live' || weather === 'none' ? undefined : weather,
      groupId: group || undefined,
      budget: budget ? Number(budget) : undefined,
      portions: portions ? Number(portions) : undefined,
      cuisine: cuisine.trim() || undefined,
      reorder,
      similarTo: related,
    })
  }
  async function fetchFeedback() {
    setFeedback(await api<Feedback>('recommendations/feedback'))
  }
  async function mark(dishId: string, value: FeedbackValue) {
    setError('')
    try {
      await api('recommendations/feedback', { dish_id: dishId, value }, 'PUT')
      setResult((old) =>
        old
          ? {
              ...old,
              picks: old.picks.map((x) => (x.dish.id === dishId ? { ...x, feedback: value } : x)),
            }
          : old,
      )
      setFeedbackStatus('Feedback saved.')
      if (feedbackOpen) await fetchFeedback()
    } catch (e) {
      warn(e)
    }
  }
  async function forget(dishId: string) {
    setError('')
    try {
      await api('recommendations/feedback/' + dishId, undefined, 'DELETE')
      setResult((old) =>
        old
          ? {
              ...old,
              picks: old.picks.map((x) => (x.dish.id === dishId ? { ...x, feedback: null } : x)),
            }
          : old,
      )
      await fetchFeedback()
      setFeedbackStatus('Feedback removed.')
    } catch (e) {
      warn(e)
    }
  }

  return (
    <section className="stack">
      <form className="stack" onSubmit={submit}>
        <h3>Find a meal for the occasion</h3>
        {related && (
          <div>
            <b>Similar dish search</b>{' '}
            <button
              type="button"
              className="link"
              onClick={() => {
                setRelated(undefined)
                setResult(undefined)
              }}
            >
              Clear similar dish
            </button>
          </div>
        )}
        <div className="row">
          <label>
            Meal
            <select
              aria-label="Meal"
              value={meal}
              onChange={(e) => setMeal(e.target.value as keyof typeof mealNames)}
            >
              {Object.entries(mealNames).map(([k, v]) => (
                <option value={k} key={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            Occasion
            <select
              aria-label="Occasion"
              value={occasion}
              onChange={(e) => setOccasion(e.target.value as keyof typeof occasionNames)}
            >
              {Object.entries(occasionNames).map(([k, v]) => (
                <option value={k} key={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="row">
          <label>
            Weather
            <select
              aria-label="Weather"
              value={weather}
              onChange={(e) => setWeather(e.target.value as keyof typeof weatherNames)}
            >
              {Object.entries(weatherNames).map(([k, v]) => (
                <option value={k} key={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            Cuisine
            <input
              value={cuisine}
              maxLength={50}
              placeholder="Any cuisine"
              onChange={(e) => setCuisine(e.target.value)}
            />
          </label>
        </div>
        {weather === 'live' && (
          <small>The lookup sends only the public coordinates of your delivery city.</small>
        )}
        <div className="row">
          <label>
            Meal budget
            <input
              type="number"
              min="1"
              max="1000000"
              inputMode="numeric"
              value={budget}
              placeholder="Saved budget"
              onChange={(e) => setBudget(e.target.value)}
            />
          </label>
          <label>
            Portions
            <input
              type="number"
              min="1"
              max="20"
              inputMode="numeric"
              value={portions}
              placeholder={group ? 'Group size' : '1'}
              onChange={(e) => setPortions(e.target.value)}
            />
          </label>
        </div>
        {groups.length > 0 && (
          <label>
            Group cart
            <select
              aria-label="Group cart"
              value={group}
              onChange={(e) => setGroup(e.target.value)}
            >
              <option value="">Personal meal</option>
              {groups.map((g) => (
                <option value={g.id} key={g.id}>
                  {g.restaurant}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="row">
          <input type="checkbox" checked={reorder} onChange={(e) => setReorder(e.target.checked)} />{' '}
          Suggest from my previous orders
        </label>
        <button className="primary" disabled={busy}>
          {busy ? 'Checking menus…' : 'Find recommendations'}
        </button>
      </form>
      {groupStatus}
      {error && <p role="alert">{error}</p>}
      {result && (
        <div className="stack">
          <p role="status">
            {result.picks.length} recommendations · {result.context.city} ·{' '}
            {label(result.context.meal)} · up to {formatMoney(result.context.budget)}
            {result.context.restaurant ? ' · ' + result.context.restaurant : ''}
          </p>
          {result.context.weatherSource === 'user' && (
            <p>Weather context · {result.context.weather} (your selection)</p>
          )}
          {result.context.weatherSource === 'open-meteo' && (
            <p>
              {result.context.weather} · {result.context.temperature}°C from{' '}
              <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
                Open-Meteo
              </a>
              . The app groups the weather conditions for meal suggestions.
            </p>
          )}
          {result.context.weatherSource === 'unavailable' && (
            <p>
              City weather could not be refreshed. Showing suggestions from your other selections.
            </p>
          )}
          {!result.picks.length && (
            <p>
              {reorder && !result.context.personalization
                ? 'Enable preference memory to use previous orders for recommendations.'
                : 'No matching dishes fit these choices and current limits.'}
            </p>
          )}
          {result.picks.length > 0 && (
            <div className="restGrid">
              {result.picks.map((p) => (
                <article className="order stack" key={p.dish.id}>
                  {renderDish ? (
                    renderDish(p.dish)
                  ) : (
                    <b>
                      {p.dish.name} · {p.dish.restaurant} · {formatMoney(p.dish.price)}
                    </b>
                  )}
                  <p>
                    <b>{formatMoney(p.total)}</b> for {p.quantity}{' '}
                    {p.quantity === 1 ? 'portion' : 'portions'}
                  </p>
                  <small>{p.reasons.join(' ')}</small>
                  <div className="row">
                    {Object.entries(feedbackLabels).map(([k, v]) => (
                      <button
                        type="button"
                        className="link"
                        key={k}
                        aria-pressed={p.feedback === k}
                        onClick={() => mark(p.dish.id, k as FeedbackValue)}
                      >
                        {v}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="link"
                      onClick={() => {
                        setRelated(p.dish.id)
                        void load({
                          similarTo: p.dish.id,
                          meal: 'any',
                          groupId: group || undefined,
                        })
                      }}
                    >
                      Find similar to {p.dish.name}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
          {result.pairs.length > 0 && (
            <section className="stack">
              <h3>Two-dish combinations</h3>
              {result.pairs.map((p, i) => (
                <div className="order" key={i}>
                  <b>{p.items.map((x) => `${x.quantity} × ${x.dish.name}`).join(' + ')}</b>
                  <p>
                    {p.items[0].dish.restaurant} · {formatMoney(p.total)}
                  </p>
                  <small>{p.reason}</small>
                </div>
              ))}
            </section>
          )}
        </div>
      )}
      <button
        type="button"
        className="outline"
        aria-expanded={feedbackOpen}
        onClick={() => {
          setFeedbackOpen(!feedbackOpen)
          if (!feedbackOpen) fetchFeedback().catch(warn)
        }}
      >
        {feedbackOpen ? 'Hide feedback history' : 'Review saved recommendation feedback'}
      </button>
      {feedbackStatus && <span role="status">{feedbackStatus}</span>}
      {feedbackOpen && feedback && (
        <section className="stack">
          <h3>Saved feedback</h3>
          <p>
            Explicit feedback is saved to your account for 90 days. It affects ranking while
            personalization is enabled.
          </p>
          {!feedback.ratings.length && <p>No feedback recorded.</p>}
          {feedback.ratings.map((r) => (
            <div className="row" key={r.dish_id}>
              <b>{r.dish ?? r.dish_id}</b> {feedbackLabels[r.value]} ·{' '}
              {new Date(r.at).toLocaleDateString()}
              <button
                type="button"
                className="link"
                aria-label={`Remove feedback for ${r.dish ?? r.dish_id}`}
                onClick={() => forget(r.dish_id)}
              >
                Remove feedback
              </button>
            </div>
          ))}
          {feedback.history.length > 0 && (
            <details>
              <summary>Feedback changes</summary>
              <ul>
                {feedback.history.map((r, i) => (
                  <li key={i}>
                    {new Date(r.at).toLocaleString()} ·{' '}
                    {feedback.ratings.find((m) => m.dish_id === r.dish_id)?.dish ?? r.dish_id} ·{' '}
                    {feedbackLabels[r.value]}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
    </section>
  )
}
