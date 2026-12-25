// Human-labelled evaluation cases, kept separate from catalogue and ranker inputs.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { rankingAt } from '../bench/ranking.ts'

const queries = [
  ['en', 'curd-coated paneer grilled on skewers', ['Paneer Tikka']],
  ['en', 'rice with fried eggs, please', ['Egg Fried Rice']],
  ['en', 'sweet flour balls soaked in syrup', ['Gulab Jamun']],
  ['en', 'dried rice and lentils cooked together', ['Millet Khichdi']],
  ['en', 'spiced chickpeas with small crisp shells', ['Chole Bhature', 'Pani Puri']],
  ['hi', 'दाल मखनी दिखाइए', ['Dal Makhani']],
  ['hi', 'मेरे लिए वेज थाली', ['Veg Thali']],
  ['hi', 'मसाला डोसा या इडली सांभर', ['Masala Dosa', 'Mysore Masala Dosa', 'Idli Sambar']],
  ['hi', 'आलू पराठा', ['Aloo Paratha']],
  ['hi', 'चायनीज़ हक्का नूडल्स', ['Veg Hakka Noodles', 'Chicken Hakka Noodles']],
  ['hi-Latn', 'bina anda ke fried rice', ['Schezwan Fried Rice', 'Veg Fried Rice'], ['egg']],
  ['hi-Latn', 'mujhe kuch dal makhni chahiye', ['Dal Makhani']],
  ['hi-Latn', 'thoda kadahi panir', ['Kadai Paneer']],
  ['hi-Latn', 'tava pe sekha hua paratha', ['Aloo Paratha']],
  ['ta', 'மசாலா தோசை', ['Masala Dosa', 'Mysore Masala Dosa']],
  ['ta', 'இட்லி சாம்பார்', ['Idli Sambar']],
  ['ta', 'எலுமிச்சை சாதம்', ['Lemon Rice']],
  ['ta+en', 'பனீர் butter masala', ['Paneer Butter Masala']],
  ['kn', 'ಮಸಾಲೆ ದೋಸೆ', ['Masala Dosa', 'Mysore Masala Dosa']],
  ['kn', 'ಇಡ್ಲಿ ಸಾಂಬಾರ್', ['Idli Sambar']],
  ['kn', 'ನಿಂಬೆ ಚಿತ್ರಾನ್ನ', ['Lemon Rice']],
  ['kn+en', 'ದಾಲ್ makhani', ['Dal Makhani']],
  ['te', 'మసాలా దోస', ['Masala Dosa', 'Mysore Masala Dosa']],
  ['te', 'ఇడ్లీ సాంబార్', ['Idli Sambar']],
  ['te', 'నిమ్మకాయ అన్నం', ['Lemon Rice']],
  ['te+en', 'పనీర్ butter masala', ['Paneer Butter Masala']],
  ['mr', 'वडा पाव पाहिजे', ['Vada Pav']],
  ['mr', 'पाव भाजी दाखवा', ['Pav Bhaji']],
  ['mr', 'कोथिंबीर वडी', []],
  ['mr+en', 'कांदे पोहे breakfast', []],
  ['bn', 'মশলা দোসা', ['Masala Dosa', 'Mysore Masala Dosa']],
  ['bn', 'পনির বাটার মসলা', ['Paneer Butter Masala']],
  ['bn', 'ডিম ভাজা ভাত', ['Egg Fried Rice']],
  ['bn+en', 'দই dessert rasmalai', ['Rasmalai']],
  ['en', 'install printer drivers', []],
  ['en', 'no mustard paneer butter masala', []],
]
const recommendations = [
  {
    label: 'breakfast classics',
    meal: 'breakfast',
    expected: ['Masala Dosa', 'Mysore Masala Dosa', 'Idli Sambar', 'Aloo Paratha', 'Rava Upma'],
  },
  {
    label: 'warm rainy lunch',
    meal: 'lunch',
    weather: 'rainy',
    expected: ['Dal Makhani', 'Veg Thali', 'Millet Khichdi', 'Paneer Butter Masala'],
  },
  {
    label: 'vegetarian celebration',
    occasion: 'celebration',
    expected: ['Veg Dum Biryani', 'Paneer Biryani', 'Gulab Jamun', 'Rasmalai', 'Chocolate Brownie'],
  },
  {
    label: 'quick vegetarian snack',
    meal: 'snack',
    occasion: 'quick_bite',
    expected: ['Vada Pav', 'Bhel Puri', 'Dabeli', 'Pani Puri', 'Sprouts Chaat'],
  },
  {
    label: 'hot weather dairy exclusion',
    weather: 'hot',
    allergens: ['dairy'],
    expected: ['Sprouts Chaat', 'Quinoa Salad'],
  },
  { label: 'strict low budget', budget: 1, expected: [] },
  {
    label: 'large household budget',
    budget: 850,
    portions: 3,
    meal: 'dinner',
    expected: ['Dal Makhani', 'Veg Dum Biryani', 'Veg Thali'],
  },
  {
    label: 'specific cuisine during cold start',
    cuisine: 'South Indian',
    meal: 'breakfast',
    expected: ['Masala Dosa', 'Mysore Masala Dosa', 'Idli Sambar', 'Rava Upma', 'Medu Vada'],
  },
]
const base = process.env.BASE_URL || 'http://127.0.0.1:3000'
async function post(path, value, token = '') {
  const response = await fetch(base + '/api/' + path, {
    method: 'POST',
    signal: AbortSignal.timeout(60_000),
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify(value),
  })
  assert.ok(response.ok, path + ' HTTP ' + response.status)
  return response.json()
}
async function guest(diet, allergens = [], city = 'Bengaluru') {
  return (await post('eval/token', { city, diet, allergens, budget: 1000 })).token
}
const family = (name) => name.split(' (')[0]
function measure(expected, found) {
  if (!expected.length) return { supportsAbstention: !found.length }
  const relevant = found.flatMap((value, index) => (expected.includes(value) ? [index + 1] : []))
  return rankingAt(relevant, expected.length, 5)
}
function avg(values) {
  return values.length
    ? Math.round((10000 * values.reduce((sum, value) => sum + value, 0)) / values.length) / 10000
    : null
}
function report(rows) {
  const positive = rows.filter((row) => row.expected.length)
  const negative = rows.filter((row) => !row.expected.length)
  return {
    cases: rows.length,
    positive: positive.length,
    negative: negative.length,
    means: Object.fromEntries(
      Object.keys(positive[0].result).map((key) => [
        key,
        avg(positive.map((row) => row.result[key])),
      ]),
    ),
    correctlyAbstained: negative.filter((row) => row.result.supportsAbstention).length,
    returnedOnPositive: positive.filter((row) => row.found.length).length,
    labelledHitsOnPositive: positive.filter((row) => row.result.recall > 0).length,
    distinctReturnedFamilies: new Set(rows.flatMap((row) => row.found)).size,
    rows,
  }
}
const search = []
const ordinary = await guest('nonveg')
for (const [locale, query, expected, excluded = []] of queries) {
  const token = excluded.length ? await guest('nonveg', excluded) : ordinary
  const result = await post('discovery/search', { query, limit: 5 }, token)
  for (const { dish } of result.hits) {
    assert.ok(dish.available && dish.is_open && dish.city === 'Bengaluru')
    assert.ok(!dish.allergens.some((allergen) => excluded.includes(allergen)))
  }
  const found = result.hits.map((hit) => hit.family)
  search.push({
    locale,
    query,
    expected,
    found,
    result: measure(expected, found),
    backend: result.backend,
  })
}
const ranking = []
for (const { label, expected, allergens = [], ...input } of recommendations) {
  const token = await guest('veg', allergens)
  const result = await post('recommendations', input, token)
  for (const { dish, total, quantity } of result.picks) {
    assert.ok(dish.veg_type === 'veg' && dish.is_open && dish.available)
    assert.ok(!dish.allergens.some((allergen) => allergens.includes(allergen)))
    assert.equal(total, quantity * dish.price)
    assert.ok(total <= (input.budget ?? 1000))
  }
  const found = result.picks.slice(0, 5).map(({ dish }) => family(dish.name))
  const diversity = found.length ? new Set(found).size / found.length : null
  ranking.push({ label, input, expected, found, diversity, result: measure(expected, found) })
}
const cityChecks = []
for (const city of ['Mumbai', 'Chennai']) {
  const account = await guest('nonveg', [], city)
  for (const [query, expected] of [
    ['मेरे लिए वेज थाली', 'Veg Thali'],
    ['dried rice and lentils cooked together', 'Millet Khichdi'],
  ]) {
    const { hits } = await post('discovery/search', { query, limit: 5 }, account)
    const found = hits.map(({ family }) => family)
    assert.ok(hits.every(({ dish }) => dish.city === city && dish.available && dish.is_open))
    cityChecks.push({ city, query, expected, found, passed: found.includes(expected) })
  }
}
const labelledThali = search.find(
  (row) => row.expected.length === 1 && row.expected[0] === 'Veg Thali',
)
assert.deepEqual(
  labelledThali.found,
  [],
  'An unavailable named dish should not return unrelated dishes',
)
const results = { retrieval: report(search), recommendations: report(ranking), cityChecks }
if (process.env.RANKING_OUTPUT)
  await writeFile(process.env.RANKING_OUTPUT, JSON.stringify(results, null, 2) + '\n')
console.log(
  JSON.stringify(
    {
      retrieval: { ...results.retrieval, rows: undefined },
      recommendations: { ...results.recommendations, rows: undefined },
    },
    null,
    2,
  ),
)

assert.equal(
  results.retrieval.correctlyAbstained,
  results.retrieval.negative,
  'Unsupported retrieval inputs must abstain',
)
assert.ok(results.retrieval.means.recall >= 0.8, 'Multilingual recall fell below 0.80')
assert.ok(results.retrieval.means.ndcg >= 0.8, 'Multilingual NDCG fell below 0.80')
assert.equal(results.recommendations.correctlyAbstained, results.recommendations.negative)
assert.ok(
  cityChecks.every((row) => row.passed),
  'Missed a labelled dish that is available in its tested city',
)
