import { z } from 'zod'

export const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const
const minutesInDay = 1440
const hoursPattern = /^(?:[01]\d|2[0-3]):[0-5]\d-(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/
export const operatingHours = z
  .string()
  .regex(hoursPattern, 'Enter hours as HH:MM-HH:MM. Use 00:00-24:00 for all day.')
  .refine((value) => value.slice(0, 5) !== value.slice(6), 'Opening and closing times must differ.')
const windows = z.array(z.string().regex(hoursPattern)).max(4)
const dateKey = z
  .string()
  .regex(/^\d{4}-\d\d-\d\d$/)
  .refine((value) => {
    const parsed = new Date(value + 'T00:00:00Z')
    return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value
  }, 'Use a valid date.')
const minutes = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5))
const range = (window: string) => [minutes(window.slice(0, 5)), minutes(window.slice(6))] as const
function orderedRanges(day: number, periods: string[]) {
  return periods.map((window) => {
    const [start, end] = range(window)
    return {
      start: day * minutesInDay + start,
      end: day * minutesInDay + end + (end < start ? minutesInDay : 0),
    }
  })
}
function hasOverlap(ranges: { start: number; end: number }[]) {
  const ordered = [...ranges].sort((a, b) => a.start - b.start)
  return ordered.some((r, i) => r.start === r.end || (i > 0 && r.start < ordered[i - 1].end))
}

const zones = new Map<string, Intl.DateTimeFormat>()
function formatter(zone: string) {
  return (
    zones.get(zone) ??
    new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      weekday: 'short',
    })
  )
}
export const weeklyHours = z
  .strictObject({
    timezone: z
      .string()
      .min(1)
      .max(64)
      .refine((zone) => {
        try {
          formatter(zone)
          return true
        } catch {
          return false
        }
      }, 'Use a valid IANA time zone.'),
    week: z
      .strictObject({
        Mon: windows,
        Tue: windows,
        Wed: windows,
        Thu: windows,
        Fri: windows,
        Sat: windows,
        Sun: windows,
      })
      .partial(),
    exceptions: z.array(z.strictObject({ date: dateKey, windows })).max(45),
  })
  .superRefine((schedule, ctx) => {
    const ranges = weekdays.flatMap((day, i) => orderedRanges(i, schedule.week[day] ?? []))
    // Include the following Monday to validate Sunday overnight spill.
    ranges.push(...orderedRanges(7, schedule.week.Mon ?? []))
    if (hasOverlap(ranges))
      ctx.addIssue({
        code: 'custom',
        path: ['week'],
        message: 'Weekly service windows must be non-empty and must not overlap.',
      })
    if (new Set(schedule.exceptions.map((e) => e.date)).size !== schedule.exceptions.length)
      ctx.addIssue({ code: 'custom', path: ['exceptions'], message: 'Use one exception per date.' })
    for (const [i, exception] of schedule.exceptions.entries())
      if (hasOverlap(orderedRanges(0, exception.windows)))
        ctx.addIssue({
          code: 'custom',
          path: ['exceptions', i],
          message: 'Exception windows must be non-empty and must not overlap.',
        })
  })
export type WeeklyHours = z.infer<typeof weeklyHours>

export function isScheduledOpen(schedule: WeeklyHours, timestamp: number) {
  const clock = formatter(schedule.timezone)
  if (zones.size < 32) zones.set(schedule.timezone, clock)
  const values = Object.fromEntries(
    clock.formatToParts(timestamp).map((part) => [part.type, part.value]),
  )
  const date = values.year + '-' + values.month + '-' + values.day
  const previous = new Date(Date.parse(date + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10)
  const day = values.weekday as (typeof weekdays)[number]
  const previousDay = weekdays[(weekdays.indexOf(day) + 6) % 7]
  const at = Number(values.hour) * 60 + Number(values.minute)
  const override = schedule.exceptions.find((e) => e.date === date)
  const today = override?.windows ?? schedule.week[day] ?? []
  if (
    today.some((window) => {
      const [start, end] = range(window)
      return at >= start && (end < start || at < end)
    })
  )
    return true
  // A calendar exception governs the entire date and can cancel the previous night's spill.
  if (override) return false
  const yesterday =
    schedule.exceptions.find((e) => e.date === previous)?.windows ??
    schedule.week[previousDay] ??
    []
  return yesterday.some((window) => {
    const [start, end] = range(window)
    return end < start && at < end
  })
}
