import { restoreOverrides } from './inventory.ts'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parse } from 'csv-parse/sync'
import { z } from 'zod'
import { dish, restaurant, evalProfile } from './schema.ts'
import { db, hash, log, run, tx } from './db.ts'
const directory = 'data/twiggy_genie_v1'
function jsonRecords<T extends { id: string | number }>(
  file: string,
  text: string,
  schema: z.ZodType<T>,
  count: number,
) {
  let input: unknown
  try {
    input = JSON.parse(text)
  } catch (error) {
    const location = /position (\d+)/.exec(String(error))
    throw Error(file + ': malformed JSON' + (location ? ' at offset ' + location[1] : ''))
  }
  if (!Array.isArray(input) || input.length !== count)
    throw Error(
      file +
        ': expected ' +
        count +
        ' records, received ' +
        (Array.isArray(input) ? input.length : 'a non-array'),
    )
  const seen = new Set<string | number>()
  return input.map((value, i) => {
    const result = schema.safeParse(value)
    if (!result.success) {
      const issue = result.error.issues[0]
      throw Error(
        file +
          ': record ' +
          (i + 1) +
          ', ' +
          (issue.path.join('.') || 'row') +
          ' (' +
          issue.code +
          ')',
      )
    }
    if (seen.has(result.data.id))
      throw Error(file + ': duplicate ID ' + result.data.id + ' at record ' + (i + 1))
    seen.add(result.data.id)
    return result.data
  })
}
function paired<T extends { id: string }>(
  name: string,
  json: string,
  csvText: string,
  schema: z.ZodType<T>,
  count: number,
) {
  const rows = jsonRecords(name + '.json', json, schema, count)
  let csv: unknown[]
  try {
    csv = parse(csvText, {
      columns: true,
      cast: (s, ctx) => {
        if (ctx.header) return s
        if (ctx.column === 'allergens') return s ? s.split(';') : []
        if (s === 'True' || s === 'False') return s === 'True'
        return s !== '' && Number.isFinite(Number(s)) ? Number(s) : s
      },
    })
  } catch (error) {
    const detail = error as { lines?: number; code?: string }
    throw Error(
      name +
        '.csv: malformed CSV at line ' +
        (detail.lines ?? 'unknown') +
        ' (' +
        (detail.code ?? 'parse error') +
        ')',
    )
  }
  if (csv.length !== count)
    throw Error(name + '.csv: expected ' + count + ' records, received ' + csv.length)
  rows.forEach((r, i) => {
    if (!isDeepStrictEqual(r, csv[i]))
      throw Error(name + '.csv: record ' + (i + 1) + ' differs from JSON ID ' + r.id)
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
const readInputs = (dir: string, name: string) => readFileSync(resolve(dir, name), 'utf8')
const readSamples = (text: string) => jsonRecords('intents.json', text, sampleSchema.element, 40)
export const samples = readSamples(readInputs(directory, 'intents.json'))
export function seed(dir = directory) {
  const read = (name: string) => readInputs(dir, name)
  const restaurantText = read('restaurants.json'),
    dishText = read('dishes.json'),
    intentText = read('intents.json')
  const intents = readSamples(intentText)
  const restaurants = paired(
      'restaurants',
      restaurantText,
      read('restaurants.csv'),
      restaurant,
      120,
    ),
    dishes = paired('dishes', dishText, read('dishes.csv'), dish, 3000)
  const fingerprint = hash([restaurantText, dishText, intentText].join('\n'))
  tx(() => {
    const putR = db.prepare(
      'INSERT INTO restaurants VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET city=excluded.city,body=excluded.body',
    )
    const putD = db.prepare(
      'INSERT INTO dishes(id,rid,body) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET rid=excluded.rid,body=excluded.body',
    )
    for (const { description, ...r } of restaurants) {
      if (dishes.filter((d) => d.restaurant_id === r.id).length !== 25)
        throw Error('dishes.json: expected 25 dishes for restaurant ' + r.id)
      putR.run(r.id, r.city, JSON.stringify(r))
    }
    for (const d of dishes) putD.run(d.id, d.restaurant_id, JSON.stringify(d))
    restoreOverrides()
    run("INSERT OR REPLACE INTO meta VALUES('dataset',?)", fingerprint)
  })
  const counts = {
    restaurants: restaurants.length,
    dishes: dishes.length,
    intents: intents.length,
    fingerprint,
  }
  log('ingest', counts)
  return counts
}
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) seed()
