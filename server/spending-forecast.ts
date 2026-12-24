export const spendDay = 86_400_000
type DaySpend = { day: number; amount: number }
const week = 7 * spendDay
type ForecastInput = {
  start: number
  end: number
  today: number
  accountCreated: number
  observed: number
  observedToday?: number
  history: DaySpend[]
}

function quantile(values: number[], q: number) {
  const rank = (values.length - 1) * q
  const low = Math.floor(rank)
  return values[low] + (rank - low) * (values[Math.ceil(rank)] - values[low])
}

/** Estimate the remainder of a period from comparable weekday windows, observed before it began. */
export function estimateSpending(input: ForecastInput) {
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
  for (let offset = week; offset <= 12 * week; offset += week) {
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
  const recent = samples.slice(0, 4).sort((a, b) => a - b)
  const older = samples.slice(4).sort((a, b) => a - b)
  const previousMedian = older.length ? quantile(older, 0.5) : 0
  const meaningfulShift = Math.max(50, previousMedian * 0.25)
  // A sustained shift must clear the older interquartile range and a material gap.
  // A single high-spend window can never classify a trend.
  const trend =
    older.length < 4
      ? undefined
      : recent[0] >= Math.max(quantile(older, 0.75), previousMedian + meaningfulShift)
        ? ('higher' as const)
        : recent[3] <= Math.min(quantile(older, 0.25), previousMedian - meaningfulShift)
          ? ('lower' as const)
          : undefined
  const newestRegime = trend ? recent : samples.sort((a, b) => a - b)
  return {
    method: 'weekday_history' as const,
    point: observed + Math.round(quantile(newestRegime, 0.5)),
    lower: observed + Math.round(quantile(newestRegime, 0.1)),
    upper: observed + Math.round(quantile(newestRegime, 0.9)),
    samples: newestRegime.length,
    daysRemaining,
    ...(trend ? { trend } : {}),
  }
}

/** Score non-overlapping, closed historical windows using values available before each origin. */
export function backtestSpending(
  input: Pick<ForecastInput, 'start' | 'end' | 'today' | 'accountCreated' | 'history'>,
) {
  const { start, end, today, accountCreated, history } = input
  const span = end - start
  const interval = Math.ceil(span / week) * week
  const samples = []
  let periods = 0
  for (let offset = interval; offset <= 12 * week; offset += interval) {
    const first = start - offset
    const last = end - offset
    if (first < accountCreated || last > Math.min(start, today)) continue
    periods++
    const published = estimateSpending({
      start: first,
      end: last,
      today: first,
      accountCreated,
      observed: 0,
      history,
    })
    if (published.method !== 'weekday_history') continue
    const actual = history
      .filter(({ day }) => day >= first && day < last)
      .reduce((sum, { amount }) => sum + amount, 0)
    samples.push({
      error: Math.abs(published.point - actual),
      covered: actual >= published.lower && actual <= published.upper,
    })
  }
  return {
    periods,
    scored: samples.length,
    meanAbsoluteError: samples.length
      ? Math.round(samples.reduce((sum, sample) => sum + sample.error, 0) / samples.length)
      : null,
    intervalHits: samples.filter(({ covered }) => covered).length,
  }
}
