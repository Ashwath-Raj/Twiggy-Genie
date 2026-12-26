import { isScheduledOpen, type WeeklyHours } from './orders/weekly-hours.ts'
import { isMainThread } from 'node:worker_threads'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { db, one, run } from './db.ts'
import type { Restaurant } from './schema.ts'
import { invalidateRestaurant } from './commerce-invalidation.ts'

let fixtureTime: number | undefined
export function setFixtureOpeningTime(at?: number) {
  const benchProcess =
    process.argv[1] &&
    resolve(process.argv[1]) ===
      fileURLToPath(new URL('../bench/replay-worker.ts', import.meta.url))
  if (process.env.DB_PATH !== ':memory:' || (isMainThread && !benchProcess))
    throw Error('Fixture time requires an isolated replay or simulation worker.')
  fixtureTime = at
}
const dayMinutes = 24 * 60
const indiaOffset = 330
const hoursPattern = /^(?:[01]\d|2[0-3]):[0-5]\d-(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/
const toMinute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
export const operatingHours = z
  .string()
  .regex(hoursPattern, 'Enter hours as HH:MM-HH:MM. Use 00:00-24:00 for all day.')
  .refine((value) => value.slice(0, 5) !== value.slice(6), 'Opening and closing times must differ.')

db.exec(`
  CREATE TABLE IF NOT EXISTS restaurant_weekly_hours (rid TEXT PRIMARY KEY REFERENCES restaurants ON DELETE CASCADE, body TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS restaurant_hours_policy (
    rid TEXT PRIMARY KEY REFERENCES restaurants ON DELETE CASCADE,
    enforce INTEGER NOT NULL CHECK(enforce IN (0,1))
  );
`)

export function setHoursPolicy(id: string, enforce: boolean) {
  const old = one<{ enforce: number }>(
    'SELECT enforce FROM restaurant_hours_policy WHERE rid=?',
    id,
  )
  if (!!old?.enforce === enforce) return
  run(
    'INSERT INTO restaurant_hours_policy VALUES(?,?) ON CONFLICT(rid) DO UPDATE SET enforce=excluded.enforce',
    id,
    Number(enforce),
  )
  invalidateRestaurant(id)
}

export function withinListedHours(hours: string, at: number) {
  if (!operatingHours.safeParse(hours).success) return null
  const start = toMinute(hours.slice(0, 5))
  const end = toMinute(hours.slice(6))
  const local = (((Math.floor(at / 60_000) + indiaOffset) % dayMinutes) + dayMinutes) % dayMinutes
  return start < end ? local >= start && local < end : local >= start || local < end
}

export function configuredSchedule(id: string): WeeklyHours | null {
  const row = one<{ body: string }>('SELECT body FROM restaurant_weekly_hours WHERE rid=?', id)
  return row ? JSON.parse(row.body) : null
}
export function setWeeklySchedule(id: string, schedule: WeeklyHours | null) {
  if (JSON.stringify(configuredSchedule(id)) === JSON.stringify(schedule)) return
  if (schedule)
    run(
      'INSERT INTO restaurant_weekly_hours VALUES(?,?) ON CONFLICT(rid) DO UPDATE SET body=excluded.body',
      id,
      JSON.stringify(schedule),
    )
  else run('DELETE FROM restaurant_weekly_hours WHERE rid=?', id)
  invalidateRestaurant(id)
}

export function serviceStatus(r: Restaurant, now = Date.now()) {
  const enforce = !!one<{ enforce: number }>(
    'SELECT enforce FROM restaurant_hours_policy WHERE rid=?',
    r.id,
  )?.enforce
  const schedule = configuredSchedule(r.id)
  const at = fixtureTime ?? now
  const listedOpen = schedule ? isScheduledOpen(schedule, at) : withinListedHours(r.open_hours, at)
  const open = r.is_open && (!(enforce || schedule) || listedOpen === true)
  return {
    open,
    accepts_orders: r.is_open,
    listed_hours_open: listedOpen,
    status_basis: schedule
      ? ('weekly_schedule' as const)
      : enforce
        ? ('daily_hours' as const)
        : ('simulator' as const),
    timezone: schedule?.timezone ?? 'Asia/Kolkata',
    enforces_daily_hours: enforce,
    schedule,
    reason: !r.is_open
      ? ('paused' as const)
      : open
        ? null
        : listedOpen === null
          ? ('unknown_hours' as const)
          : ('outside_hours' as const),
  }
}
