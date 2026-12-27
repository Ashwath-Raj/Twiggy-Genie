export const timelineKinds = {
  kitchen: 'Kitchen closes',
  stock: 'Inventory limit',
  demand: 'Competing demand (stock units)',
  price: 'Price increase (₹)',
  preparation: 'Preparation delay (min)',
  delivery: 'Delivery delay (min)',
  outage: 'MCP outage',
  timeout: 'MCP timeout',
  intermittent: 'Intermittent MCP connectivity',
} as const

export type TimelineKind = keyof typeof timelineKinds
export type TimelineEvent = {
  id: string
  kind: TimelineKind
  tick: number
  duration: number
  priority: number
  amount: number
  after?: string
  group?: string
}

export function timelineTicks(events: TimelineEvent[]) {
  const ticks = new Set<number>()
  for (const event of events) {
    ticks.add(event.tick)
    ticks.add(event.tick + event.duration)
    if (event.kind === 'intermittent')
      for (let step = 1; step < event.duration; step++) ticks.add(event.tick + step)
  }
  return [...ticks].sort((a, b) => a - b)
}

export function sortedEvents(events: TimelineEvent[]) {
  return events.slice().sort((a, b) => b.priority - a.priority)
}

export function timelineState(events: TimelineEvent[], tick: number, startingUnits: number) {
  const active = sortedEvents(
    events.filter((event) => event.tick <= tick && tick < event.tick + event.duration),
  )
  const transport = active.find(
    (e) =>
      e.kind === 'outage' ||
      e.kind === 'timeout' ||
      (e.kind === 'intermittent' && (tick - e.tick) % 2 === 0),
  )
  const amount = (kind: TimelineKind) => active.find((e) => e.kind === kind)?.amount
  return {
    active,
    closed: active.some((event) => event.kind === 'kitchen'),
    units: Math.max(
      0,
      Math.min(startingUnits, amount('stock') ?? startingUnits) -
        active.filter((event) => event.kind === 'demand').reduce((n, event) => n + event.amount, 0),
    ),
    priceDelta: amount('price') ?? 0,
    preparation: amount('preparation') ?? 0,
    delivery: amount('delivery') ?? 0,
    transport: transport ? (transport.kind === 'timeout' ? 'timeout' : 'offline') : 'online',
  } as const
}
