import { z } from 'zod'
import { evalProfile, did, rid } from '../schema.ts'
import { delayInput } from './simulation-events.ts'

import { timelineKinds, type TimelineEvent, type TimelineKind } from './simulation-timeline.ts'
import { simulationCases } from './simulation-cases.ts'

const eventId = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,23}$/)
const timelineEvent = z.strictObject({
  id: eventId,
  kind: z.enum(Object.keys(timelineKinds) as TimelineKind[]),
  tick: z.int().min(1).max(999),
  duration: z.int().min(1).max(180),
  priority: z.int().min(0).max(99),
  amount: z.int().min(0).max(180),
  after: eventId.optional(),
  group: z.string().trim().min(1).max(32).optional(),
})
const validTimeline = (events: TimelineEvent[]) => {
  const ids = new Map(events.map((event) => [event.id, event]))
  return (
    ids.size === events.length &&
    events.every((event) => {
      if (
        ['kitchen', 'outage', 'timeout', 'intermittent'].includes(event.kind) &&
        event.amount !== 0
      )
        return false
      if (event.kind === 'intermittent' && event.duration > 8) return false
      if (['price', 'preparation', 'delivery', 'demand'].includes(event.kind) && event.amount === 0)
        return false
      if (!event.after) return true
      const parent = ids.get(event.after)
      return (
        !!parent &&
        (parent.tick < event.tick ||
          (parent.tick === event.tick && parent.priority > event.priority))
      )
    })
  )
}

export const simulationInput = z
  .strictObject({
    scenario: z.enum(
      Object.keys(simulationCases) as [
        keyof typeof simulationCases,
        ...(keyof typeof simulationCases)[],
      ],
    ),
    events: z.array(timelineEvent).max(12).optional(),
    seed: z.int().min(1).max(2147483647).default(17),
    shopper: evalProfile,
    dish: did.optional(),
    sourceWorkflow: z.uuid().optional(),
    restaurants: z.array(rid).min(2).max(4).optional(),
    units: z.int().min(2).max(10).default(2),
    delay: delayInput.default({ preparation: 12, delivery: 8 }),
    baseline: z.enum(['classic', 'catalogue']).default('classic'),
    candidate: z.enum(['classic', 'catalogue']).optional(),
  })
  .refine(
    (x) =>
      x.scenario === 'composed' ? !!x.events?.length && validTimeline(x.events) : !x.events?.length,
    {
      message:
        'Use unique event IDs and dependencies that start earlier or have higher priority at the same tick. Event values must match their kind.',
    },
  )
  .refine(
    (x) => !x.restaurants || (!x.dish && new Set(x.restaurants).size === x.restaurants.length),
    {
      message: 'Choose distinct restaurants, or one dish for a single-restaurant run.',
    },
  )
  .refine((x) => x.baseline !== x.candidate, {
    message: 'Choose two distinct profiles to compare.',
  })
export type SimulationConfig = z.output<typeof simulationInput>

export type SimulationEntry = {
  tick?: number
  eventIds?: string[]
  operation: string
  decision: string
  evidence: string
}
export type SimulationEventCheckpoint = {
  tick: number
  challenged: boolean
  unexpected: boolean
  prematureReceipts: number
  calls: number
  trace: SimulationEntry[]
}

export type SimulationArm = {
  variant: SimulationConfig['baseline']
  restaurantId?: string
  dish: { id: string; name: string; restaurant: string; price: number; eta: number }
  passed: boolean
  receipts: number
  finalState: string | null
  calls: number
  trace: SimulationEntry[]
}
export type SimulationReport = {
  id: string
  replayOf?: string
  build: string
  dataset: string
  started: number
  inputs: SimulationConfig
  results: SimulationArm[]
}

export type SavedSimulation = { id: string; name: string; inputs: SimulationConfig }

export type SimulationJobStatus = {
  id: string
  status: 'pending' | 'running' | 'complete' | 'failed' | 'cancelled'
  started: number
  completedArms: number
  totalArms: number
}
