import { z } from 'zod'
import { evalProfile, did } from './schema.ts'
import { delayInput } from './simulation-events.ts'

import { simulationCases } from './simulation-cases.ts'

export const simulationInput = z
  .strictObject({
    scenario: z.enum(
      Object.keys(simulationCases) as [
        keyof typeof simulationCases,
        ...(keyof typeof simulationCases)[],
      ],
    ),
    seed: z.int().min(1).max(2147483647).default(17),
    shopper: evalProfile,
    dish: did.optional(),
    units: z.int().min(2).max(10).default(2),
    delay: delayInput.default({ preparation: 12, delivery: 8 }),
    baseline: z.enum(['classic', 'catalogue']).default('classic'),
    candidate: z.enum(['classic', 'catalogue']).optional(),
  })
  .refine((x) => x.baseline !== x.candidate, {
    message: 'Choose two distinct profiles to compare.',
  })
export type SimulationConfig = z.output<typeof simulationInput>

export type SimulationEntry = {
  operation: string
  decision: string
  evidence: string
}
export type SimulationArm = {
  variant: SimulationConfig['baseline']
  dish: { id: string; name: string; restaurant: string; price: number; eta: number }
  passed: boolean
  receipts: number
  finalState: string | null
  calls: number
  trace: SimulationEntry[]
}
export type SimulationReport = {
  id: string
  build: string
  dataset: string
  started: number
  inputs: SimulationConfig
  results: SimulationArm[]
}
