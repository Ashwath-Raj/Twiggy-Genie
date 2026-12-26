import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  backtestSpending,
  estimateSpending,
  spendingCalibration,
  spendDay as day,
} from '../server/planning/spending-forecast.ts'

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

test('four consistently higher or lower windows adapt the estimate while a single spike does not', () => {
  const trend = (recent: number, older: number) =>
    Array.from({ length: 12 }, (_, i) => ({
      day: start - 7 * (i + 1) * day,
      amount: i < 4 ? recent : older,
    }))
  const higher = estimateSpending({ ...origin, observed: 0, history: trend(300, 100) })
  assert.equal(higher.point, 300)
  assert.equal(higher.samples, 4)
  assert.equal('trend' in higher && higher.trend, 'higher')
  const lower = estimateSpending({ ...origin, observed: 0, history: trend(100, 300) })
  assert.equal(lower.point, 100)
  assert.equal('trend' in lower && lower.trend, 'lower')
  const spike = trend(100, 100)
  spike[0].amount = 1000
  assert.equal(estimateSpending({ ...origin, observed: 0, history: spike }).point, 100)
})

test('backtest scores closed periods using only earlier observations and abstains for sparse history', () => {
  const observed = Array.from({ length: 24 }, (_, i) => ({
    day: start - 7 * (i + 1) * day,
    amount: i === 0 ? 900 : 100,
  }))
  const input = { ...origin, accountCreated: start - 180 * day }
  const result = backtestSpending({
    ...input,
    history: [...observed, { day: start, amount: 100000 }],
  })
  assert.deepEqual(result, { periods: 12, scored: 12, meanAbsoluteError: 67, intervalHits: 11 })
  assert.deepEqual(backtestSpending({ ...origin, history: [] }), {
    periods: 12,
    scored: 0,
    meanAbsoluteError: null,
    intervalHits: 0,
  })
})

test('calibration measures error, bias and empirical coverage across daily, weekly and 28-day windows', () => {
  const accountCreated = start - 180 * day
  const history = Array.from({ length: 168 }, (_, i) => ({
    day: start - (i + 1) * day,
    amount: 100,
  }))
  const calibration = spendingCalibration({ start, today: start, accountCreated, history })
  assert.deepEqual(
    calibration.map((row) => row.days),
    [1, 7, 28],
  )
  for (const row of calibration) {
    assert.ok(row.scored > 0)
    assert.equal(row.meanBias, 0)
    assert.equal(row.meanAbsoluteError, 0)
    assert.equal(row.meanIntervalWidth, 0)
    assert.equal(row.observedCoverage, 1)
  }
  const sparse = spendingCalibration({ start, today: start, accountCreated, history: [] })
  assert.ok(
    sparse.every(
      (row) => row.scored === 0 && row.abstentions === row.periods && row.observedCoverage === null,
    ),
  )
})
