export const spendDay = 86_400_000
type DaySpend = { day: number; amount: number }

function quantile(values: number[], q: number) {
  const rank = (values.length - 1) * q
  const low = Math.floor(rank)
  return values[low] + (rank - low) * (values[Math.ceil(rank)] - values[low])
}

/** Estimate the remainder of a period from comparable weekday windows, observed before it began. */
export function estimateSpending(input: {
  start: number
  end: number
  today: number
  accountCreated: number
  observed: number
  observedToday?: number
  history: DaySpend[]
}) {
  const { start, end, today, observed, accountCreated, history } = input
  const remainingStart = Math.min(end, Math.max(start, today))
  const daysRemaining = (end - remainingStart) / spendDay
  if (!daysRemaining)
    return {
      method: 'closed_period' as const,
      point: observed,
      lower: observed,
      upper: observed,
      samples: 0,
      daysRemaining,
    }
  const byDay = new Map(history.map(({ day, amount }) => [day, amount]))
  const samples: number[] = []
  // Slide backwards in whole weeks to preserve weekday mix. Skip windows with dates
  // before the account existed or dates not yet observed at the forecast origin.
  for (let offset = 7 * spendDay; offset <= 84 * spendDay; offset += 7 * spendDay) {
    const first = remainingStart - offset
    const last = end - offset
    if (first < accountCreated || last > Math.min(start, today)) continue
    const currentDaySpend = remainingStart === today ? (input.observedToday ?? 0) : 0
    let total = Math.max(0, (byDay.get(first) ?? 0) - currentDaySpend)
    for (let day = first + spendDay; day < last; day += spendDay) total += byDay.get(day) ?? 0
    samples.push(total)
  }
  if (samples.length < 4 || samples.filter((value) => value > 0).length < 2)
    return {
      method: 'insufficient_history' as const,
      point: observed,
      lower: observed,
      upper: null,
      samples: samples.length,
      daysRemaining,
    }
  samples.sort((a, b) => a - b)
  return {
    method: 'weekday_history' as const,
    point: observed + Math.round(quantile(samples, 0.5)),
    lower: observed + Math.round(quantile(samples, 0.1)),
    upper: observed + Math.round(quantile(samples, 0.9)),
    samples: samples.length,
    daysRemaining,
  }
}
