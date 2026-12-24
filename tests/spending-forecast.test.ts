import { test } from 'node:test'
import assert from 'node:assert/strict'
import { estimateSpending, spendDay as day } from '../server/spending-forecast.ts'

const start = Date.parse('2026-12-21T00:00:00+05:30')
const origin = {
  start,
  end: start + day,
  today: start,
  observed: 30,
  accountCreated: start - day * 100,
}

test('weekday history uses the observed spend once and keeps outliers outside the median', () => {
  const history = Array.from({ length: 12 }, (_, i) => ({
    day: start - 7 * (i + 1) * day,
    amount: i === 11 ? 10000 : 100,
  }))
  assert.deepEqual(estimateSpending({ ...origin, history, observedToday: 30 }), {
    method: 'weekday_history',
    point: 100,
    lower: 100,
    upper: 100,
    samples: 12,
    daysRemaining: 1,
  })
  history[0].amount = 200
  const forecast = estimateSpending({ ...origin, history, observedToday: 30 })
  assert.equal(forecast.point, 100)
  assert.equal(forecast.upper, 190)
  assert.equal(estimateSpending({ ...origin, history, today: start + day }).method, 'closed_period')
})
test('account age and absence of repeated spending suppress uncertain projections', () => {
  const history = [{ day: start - 7 * day, amount: 900 }]
  const fresh = estimateSpending({ ...origin, history, accountCreated: start - 12 * day })
  assert.deepEqual(fresh, {
    method: 'insufficient_history',
    point: 30,
    lower: 30,
    upper: null,
    samples: 1,
    daysRemaining: 1,
  })
  assert.equal(estimateSpending({ ...origin, history }).method, 'insufficient_history')
  const future = estimateSpending({
    ...origin,
    start: start + 7 * day,
    end: start + 8 * day,
    observed: 0,
    history,
  })
  assert.equal(future.samples, 11)
  assert.equal(future.point, 0)
})

test('an unusual purchase today does not discount the remaining days in a weekly forecast', () => {
  const history = Array.from({ length: 12 }, (_, i) => [
    { day: start - 7 * (i + 1) * day, amount: 100 },
    { day: start - 7 * (i + 1) * day + day, amount: 200 },
  ]).flat()
  const result = estimateSpending({
    ...origin,
    end: start + 7 * day,
    observed: 500,
    observedToday: 500,
    history,
  })
  assert.equal(result.point, 700)
  assert.equal(result.lower, 700)
  assert.equal(result.upper, 700)
})
