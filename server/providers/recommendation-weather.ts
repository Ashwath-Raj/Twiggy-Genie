import { boundedFetch } from './bounded-fetch.ts'
import { z } from 'zod'
import { centers, type Profile } from '../schema.ts'

export const weatherSelection = z.enum(['rainy', 'hot', 'cool', 'mild'])
export type Weather = z.infer<typeof weatherSelection>
export type Conditions = { kind: Weather; temperature: number; observedAt: string }
const observations = z.object({
  current: z.object({
    temperature_2m: z.number().min(-60).max(65),
    weather_code: z.int().min(0).max(99),
    time: z.int().positive(),
  }),
})
const cache = new Map<Profile['city'], { expires: number; value: Conditions | null }>()
const source = 'https://api.open-meteo.com/v1/forecast'
const wet = new Set([
  51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99,
])

export async function cityConditions(city: Profile['city'], signal?: AbortSignal) {
  signal?.throwIfAborted()
  const now = Date.now()
  const prior = cache.get(city)
  if (prior && prior.expires > now) return prior.value
  const [latitude, longitude] = centers[city]
  const url = new URL(source)
  // Send only the public city centroid and generic forecast variables out of process.
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: 'temperature_2m,weather_code',
    temperature_unit: 'celsius',
    timeformat: 'unixtime',
    forecast_days: '1',
  }).toString()
  const value = await (async (): Promise<Conditions | null> => {
    try {
      const r = await boundedFetch(
        url,
        {
          signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(2800)])
            : AbortSignal.timeout(2800),
        },
        16 * 1024,
      )
      if (!r.ok) return null
      const { current } = observations.parse(await r.json())
      if (Math.abs(Date.now() - current.time * 1000) > 90 * 60000) return null
      const temperature = Math.round(current.temperature_2m)
      const kind = wet.has(current.weather_code)
        ? 'rainy'
        : temperature >= 32
          ? 'hot'
          : temperature <= 20
            ? 'cool'
            : 'mild'
      return { kind, temperature, observedAt: new Date(current.time * 1000).toISOString() }
    } catch {
      return null
    }
  })()
  // Do not publish pending requests across caller cancellation domains.
  // A cancelled or late failing request cannot evict a usable observation.
  signal?.throwIfAborted()
  const concurrent = cache.get(city)
  if (value || !concurrent || concurrent.expires <= Date.now())
    cache.set(city, { expires: Date.now() + (value ? 600000 : 60000), value })
  return value
}
