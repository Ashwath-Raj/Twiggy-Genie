// Holdout authored from the Bengaluru menu without consulting retrieval vocabulary or ranker.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { rankingAt } from '../bench/ranking.ts'
const cases = [
  ['filled potato flatbread', ['Aloo Paratha']],
  ['a sweet made from groundnuts and jaggery', ['Peanut Chikki']],
  ['little hollow shells with tangy water', ['Pani Puri']],
  ['steamed rice cakes with lentil broth', ['Idli Sambar']],
  ['a savoury lentil doughnut', ['Medu Vada']],
  ['chickpeas with puffy fried bread', ['Chole Bhature']],
  ['spicy potato fritter in a bun', ['Vada Pav']],
  ['smooth black lentils', ['Dal Makhani']],
  ['a rich cocoa square', ['Chocolate Brownie']],
  ['cottage cheese simmered in butter gravy', ['Paneer Butter Masala']],
  ['a sweet syrup soaked dumpling', ['Gulab Jamun']],
  ['cumin scented rice', ['Jeera Rice']],
  ['नींबू चावल', ['Lemon Rice']],
  ['मसाला डोसा', ['Masala Dosa', 'Mysore Masala Dosa']],
  ['दही नहीं, मुझे रसमलाई दिखाओ', ['Rasmalai']],
  ['bhaji ke saath pav', ['Pav Bhaji']],
  ['anda fried rice', ['Egg Fried Rice']],
  ['aloo ka paratha', ['Aloo Paratha']],
  ['schezwan rice', ['Schezwan Fried Rice']],
  ['veg hakka noodles', ['Veg Hakka Noodles']],
  ['chicken wrapped in a roll', ['Chicken Kathi Roll']],
  ['dessert with fresh fruit', ['Fruit Custard']],
  ['spicy chicken from Chettinad', ['Chettinad Chicken']],
  ['spicy paneer from a kadai', ['Kadai Paneer']],
]
const base = process.env.BASE_URL || 'http://127.0.0.1:3000'
const post = async (path, body, token = '') => {
  const r = await fetch(base + '/api/' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify(body),
  })
  assert.equal(r.status, 200, path + ' HTTP ' + r.status)
  return r.json()
}
const { token } = await post('eval/token', {
  city: 'Bengaluru',
  diet: 'nonveg',
  allergens: [],
  budget: 10000,
})
const results = []
for (const [query, expected] of cases) {
  const { hits } = await post('discovery/search', { query, limit: 5 }, token)
  const families = hits.map((h) => h.family)
  const ranks = families.flatMap((f, i) =>
    expected.some((e) => e.toLowerCase() === f.toLowerCase()) ? [i + 1] : [],
  )
  results.push({
    query,
    expected,
    returned: families,
    firstRelevant: ranks[0] ?? null,
    ranking: rankingAt(ranks, expected.length, 5),
  })
}
const mean = (fn) => Number((results.reduce((s, r) => s + fn(r), 0) / results.length).toFixed(4))
const metrics = {
  queries: results.length,
  hitAt1: mean((r) => Number(r.firstRelevant === 1)),
  hitAt5: mean((r) => Number(!!r.firstRelevant)),
  precisionAt5: mean((r) => r.ranking.precision),
  recallAt5: mean((r) => r.ranking.recall),
  mrrAt5: mean((r) => r.ranking.mrr),
  ndcgAt5: mean((r) => r.ranking.ndcg),
}
console.log(metrics)
if (process.argv[2])
  await writeFile(
    process.argv[2],
    JSON.stringify(
      {
        method:
          'Blinded, author-judged dish-family relevance; first five distinct families per query',
        metrics,
        results,
      },
      null,
      2,
    ) + '\n',
  )
assert.ok(metrics.hitAt5 >= 0.6, 'Holdout hit@5 fell below 0.60')
