import { restoreOverrides } from './inventory.ts'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parse } from 'csv-parse/sync'
import { z } from 'zod'
import { dish, restaurant, evalProfile } from './schema.ts'
import { db, hash, log, run, tx } from './db.ts'
const dir = 'data/twiggy_genie_v1/'
const read = (name: string) => readFileSync(dir + name, 'utf8')
function paired<T extends { id: string }>(name: string, schema: z.ZodType<T>, count: number) {
  const rows = z
    .array(schema)
    .length(count)
    .parse(JSON.parse(read(name + '.json')))
  const csv = parse(read(name + '.csv'), {
    columns: true,
    cast: (s, ctx) => {
      if (ctx.header) return s
      if (ctx.column === 'allergens') return s ? s.split(';') : []
      if (s === 'True' || s === 'False') return s === 'True'
      return s !== '' && Number.isFinite(Number(s)) ? Number(s) : s
    },
  })
  if (csv.length !== count || new Set(rows.map((r) => r.id)).size !== count)
    throw Error(name + ' count or duplicate IDs')
  rows.forEach((r, i) => {
    if (!isDeepStrictEqual(r, csv[i])) throw Error(name + ' CSV mismatch at ' + r.id)
  })
  return rows
}
export const sampleSchema = z
  .array(
    z.strictObject({
      id: z.int(),
      profile: evalProfile.partial({ budget: true }),
      text: z.string(),
      expect: z.record(z.string(), z.union([z.number(), z.boolean(), z.string()])),
    }),
  )
  .length(40)
export const samples = sampleSchema.parse(JSON.parse(read('intents.json')))
export function seed() {
  const restaurants = paired('restaurants', restaurant, 120),
    dishes = paired('dishes', dish, 3000)
  const fingerprint = hash(['restaurants.json', 'dishes.json', 'intents.json'].map(read).join('\n'))
  tx(() => {
    const putR = db.prepare(
      'INSERT INTO restaurants VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET city=excluded.city,body=excluded.body',
    )
    const putD = db.prepare(
      'INSERT INTO dishes(id,rid,body) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET rid=excluded.rid,body=excluded.body',
    )
    for (const { description, ...r } of restaurants) {
      if (dishes.filter((d) => d.restaurant_id === r.id).length !== 25)
        throw Error('Menu size for ' + r.id)
      putR.run(r.id, r.city, JSON.stringify(r))
    }
    for (const d of dishes) putD.run(d.id, d.restaurant_id, JSON.stringify(d))
    restoreOverrides()
    run("INSERT OR REPLACE INTO meta VALUES('dataset',?)", fingerprint)
  })
  log('ingest', {
    restaurants: restaurants.length,
    dishes: dishes.length,
    intents: samples.length,
    fingerprint,
  })
}
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) seed()
