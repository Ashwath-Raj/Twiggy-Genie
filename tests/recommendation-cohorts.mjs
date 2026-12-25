import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { rankingAt } from '../bench/ranking.ts'

const cases = JSON.parse(
  await readFile(new URL('./fixtures/recommendations/independent.json', import.meta.url), 'utf8'),
)
assert.equal(cases.length, 24)
assert.equal(new Set(cases.map(({ id }) => id)).size, cases.length)
const additional = JSON.parse(
  await readFile(new URL('./fixtures/recommendations/extended.json', import.meta.url), 'utf8'),
)
assert.equal(additional.length, 12)
assert.equal(
  new Set([...cases, ...additional].map(({ id }) => id)).size,
  cases.length + additional.length,
)
const base = process.env.BASE_URL || 'http://127.0.0.1:3000'

// These inputs map the labels' explicit context onto the supported recommendation form.
const context = {
  'cold-01': { meal: 'breakfast' },
  'cold-02': { meal: 'snack', occasion: 'quick_bite' },
  'cold-03': { meal: 'dinner' },
  'cold-04': { meal: 'breakfast', cuisine: 'South Indian' },
  'cold-05': { cuisine: 'Desserts' },
  'diet-01': { meal: 'breakfast', cuisine: 'South Indian' },
  'diet-02': { cuisine: 'Chinese' },
  'diet-03': { cuisine: 'South Indian' },
  'diet-04': { meal: 'lunch', occasion: 'quick_bite' },
  'budget-01': { meal: 'snack', cuisine: 'Street Food' },
  'budget-02': { cuisine: 'North Indian' },
  'budget-03': { cuisine: 'North Indian' },
  'budget-04': { cuisine: 'Desserts' },
  'cuisine-01': { meal: 'breakfast', cuisine: 'North Indian' },
  'cuisine-02': { cuisine: 'Chinese' },
  'cuisine-03': { cuisine: 'South Indian' },
  'cuisine-04': { cuisine: 'Chinese' },
  'cuisine-05': { meal: 'snack', cuisine: 'Street Food' },
  'context-01': { meal: 'dinner', weather: 'rainy' },
  'context-02': { cuisine: 'Desserts', weather: 'hot' },
  'context-03': { meal: 'snack', occasion: 'family' },
  'context-04': { meal: 'breakfast', cuisine: 'South Indian' },
  'context-05': { meal: 'dinner', cuisine: 'North Indian', occasion: 'celebration' },
}
async function api(path, token, body) {
  const response = await fetch(base + '/api/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  })
  assert.ok(response.ok, path + ' status ' + response.status)
  return response.json()
}
const mean = (values) =>
  Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4))
const family = (name) => name.split(' (')[0]
async function measure(cases) {
  const rows = []
  for (const test of cases) {
    const profile = {
      city: test.city,
      diet: test.diet,
      allergens: test.allergens,
      budget: test.budget,
    }
    const { token } = await api('eval/token', '', profile)
    if (test.explicitPreference)
      await api('memory', token, { kind: 'dish', value: test.explicitPreference })
    const input = {
      meal: 'any',
      ...context[test.id],
      ...test.request,
      budget: test.budget,
      limit: 5,
    }
    const { picks } = await api('recommendations', token, input)
    for (const { dish, quantity, total } of picks) {
      assert.ok(dish.available && dish.is_open && dish.city === test.city, test.id)
      assert.equal(total, quantity * dish.price, test.id)
      assert.ok(total <= test.budget, test.id)
      assert.ok(
        dish.allergens.every((allergen) => !test.allergens.includes(allergen)),
        test.id,
      )
      if (dish.veg_type === 'egg') assert.ok(!test.allergens.includes('egg'), test.id)
      if (test.diet === 'veg' || test.diet === 'jain') assert.equal(dish.veg_type, 'veg', test.id)
      if (test.diet === 'jain') assert.ok(dish.jain_friendly, test.id)
      if (test.diet === 'eggetarian') assert.notEqual(dish.veg_type, 'nonveg', test.id)
      if (input.cuisine) assert.equal(dish.cuisine, input.cuisine, test.id)
    }
    const found = picks.map(({ dish }) => family(dish.name))
    for (const excluded of test.excludedFamilies ?? [])
      assert.ok(!found.includes(excluded), test.id + ' must exclude ' + excluded)
    const ranks = found.flatMap((name, index) =>
      test.expectedFamilies.includes(name) ? [index + 1] : [],
    )
    assert.deepEqual(await api('orders', token), [], test.id)
    assert.deepEqual((await api('cart', token)).items, [], test.id)
    rows.push({
      ...test,
      request: input,
      found,
      ranking: rankingAt(ranks, test.expectedFamilies.length, 5),
      familyDiversity: found.length ? new Set(found).size / found.length : 0,
      cuisineDiversity: picks.length
        ? new Set(picks.map(({ dish }) => dish.cuisine)).size / picks.length
        : 0,
    })
  }
  return rows
}
const rows = await measure(cases)
const extendedRows = await measure(additional)
const abstentions = []
for (const diet of ['veg', 'jain', 'eggetarian']) {
  const { token } = await api('eval/token', '', {
    city: 'Bengaluru',
    diet,
    allergens: [],
    budget: 1,
  })
  const result = await api('recommendations', token, { meal: 'any', budget: 1, limit: 5 })
  assert.deepEqual(result.picks, [], diet)
  assert.deepEqual(result.pairs, [], diet)
  abstentions.push({ diet, budget: 1, correctlyAbstained: true })
}
function summary(values) {
  return {
    count: values.length,
    metrics: Object.fromEntries(
      ['precision', 'recall', 'mrr', 'ndcg'].map((key) => [
        key,
        mean(values.map((row) => row.ranking[key])),
      ]),
    ),
    coverage: mean(values.map(({ found }) => Number(found.length > 0))),
    labelledHitRate: mean(values.map(({ ranking }) => Number(ranking.recall > 0))),
    familyDiversity: mean(values.map((row) => row.familyDiversity)),
    cuisineDiversity: mean(values.map((row) => row.cuisineDiversity)),
  }
}
const cohorts = Object.fromEntries(
  ['cold', 'diet', 'budget', 'cuisine', 'context'].map((prefix) => [
    prefix,
    summary(rows.filter(({ id }) => id.startsWith(prefix + '-'))),
  ]),
)
const result = {
  k: 5,
  summary: summary(rows),
  cohorts: cohorts,
  abstentions,
  constraintViolations: 0,
  rows,
  extended: { summary: summary(extendedRows), rows: extendedRows },
}
if (process.env.COHORT_OUTPUT)
  await writeFile(process.env.COHORT_OUTPUT, JSON.stringify(result, null, 2) + '\n')
console.log(
  JSON.stringify(
    { ...result, rows: undefined, extended: { summary: result.extended.summary } },
    null,
    2,
  ),
)
