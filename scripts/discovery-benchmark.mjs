// External concept labels are used only in evaluation. Index code has no dependency on tests/.
import { readFile, writeFile } from 'node:fs/promises'
import { rankingAt } from '../bench/ranking.ts'
process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
const { seed } = await import('../server/seed.ts')
const { evaluation, authenticate } = await import('../server/auth.ts')
const { discover } = await import('../server/retrieval-hybrid.ts')
const { all } = await import('../server/db.ts')
seed()
const corpus = JSON.parse(
  await readFile(new URL('../tests/discovery-wikidata.json', import.meta.url)),
)
const cities = all('SELECT DISTINCT city FROM restaurants ORDER BY city').map((r) => r.city)
const results = []
const aggregate = (rows) => {
  if (!rows.length) return { n: 0 }
  const avg = (fn) => Number((rows.reduce((n, r) => n + fn(r), 0) / rows.length).toFixed(4))
  const score = (r) => rankingAt(r.ranks, r.relevant.length, 5)
  return {
    n: rows.length,
    hitAt1: avg((r) => Number(r.ranks.includes(1))),
    hitAt5: avg((r) => Number(r.ranks.length > 0)),
    precisionAt5: avg((r) => score(r).precision),
    recallAt5: avg((r) => score(r).recall),
    mrrAt5: avg((r) => score(r).mrr),
    ndcgAt5: avg((r) => score(r).ndcg),
  }
}
for (const [i, city] of cities.entries()) {
  const { uid } = authenticate(
    'Bearer ' + evaluation({ city, diet: 'nonveg', allergens: [], budget: 10000 }).token,
  )
  const offered = new Set(
    all(
      "SELECT d.body FROM dishes d JOIN restaurants r ON r.id=d.rid WHERE r.city=? AND json_extract(r.body,'$.is_open')=1 AND d.available=1",
      city,
    ).map((r) => JSON.parse(r.body).name.split(' (')[0]),
  )
  async function score(group, language, query, targets, source) {
    const relevant = targets.filter((t) => offered.has(t))
    if (!relevant.length) return
    const matches = (await discover(uid, query, {}, 5)).hits.map((h) => h.family)
    const ranks = matches.flatMap((f, i) => (relevant.includes(f) ? [i + 1] : []))
    results.push({ group, city, language, query, source, relevant, matches, ranks })
  }
  for (const family of offered) await score('catalogue', 'en', family, [family], 'official menu')
  for (const [j, c] of corpus.entries()) {
    const labels = Object.entries(c.labels)
    // Deterministically rotate regions so every distinct label is used once where available.
    const availableCities = cities.filter((key) =>
      all(
        "SELECT d.body FROM dishes d JOIN restaurants r ON r.id=d.rid WHERE r.city=? AND json_extract(r.body,'$.is_open')=1 AND d.available=1",
        key,
      ).some((x) => c.families.includes(JSON.parse(x.body).name.split(' (')[0])),
    )
    if (!availableCities.length) continue
    for (const [k, [language, label]] of labels.entries()) {
      if (availableCities[(j + k) % availableCities.length] === cities[i])
        await score('wikidata', language, label, c.families, c.wikidata)
    }
  }
}
const groups = Object.fromEntries(
  ['catalogue', 'wikidata'].map((g) => [g, aggregate(results.filter((r) => r.group === g))]),
)
const languages = Object.fromEntries(
  [...new Set(results.filter((r) => r.group === 'wikidata').map((r) => r.language))].map((l) => [
    l,
    aggregate(results.filter((r) => r.group === 'wikidata' && r.language === l)),
  ]),
)
const output = {
  method:
    'All available exact catalogue families by city, and Wikidata development labels for pre-mapped dish concepts. Each sampled source label is evaluated once in an eligible city. Binary relevance at distinct dish-family level.',
  groups,
  languages,
  results,
}
console.log(JSON.stringify({ groups, languages }, null, 2))
if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(output, null, 2) + '\n')
