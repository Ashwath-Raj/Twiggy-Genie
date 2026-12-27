import { safePreferenceText } from '../server/security/redaction.ts'
import { z } from 'zod'
import { did, evalProfile, filters, rid } from '../server/schema.ts'
import { generatePlanInput } from '../server/planning.ts'
import { recommendInput } from '../server/recommendations.ts'
import { simulationInput } from '../server/simulation/simulation-contract.ts'

const short = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(safePreferenceText, 'Remove contact details and credentials from this request.')
const base64 = z
  .string()
  .min(16)
  .max(580000)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/)
import { voiceLanguages } from '../server/providers/voice-sessions.ts'
import { menuLanguage } from '../server/discovery/discovery-ocr.ts'
const speechLanguage = z.enum(voiceLanguages)
const steps = z.discriminatedUnion('module', [
  z.strictObject({
    module: z.literal('agent'),
    text: short,
    followups: z.array(short).max(4).default([]),
  }),
  z.strictObject({
    module: z.literal('retrieval'),
    filters,
    relevant: z
      .array(did)
      .min(1)
      .max(100)
      .refine((ids) => new Set(ids).size === ids.length)
      .optional(),
    k: z.int().min(1).max(100).optional(),
  }),
  z.strictObject({ module: z.literal('checkout-protocol') }),
  z.strictObject({ module: z.literal('memory-cycle'), original: short, replacement: short }),
  z.strictObject({ module: z.literal('food-evidence'), dish: did }),
  z.strictObject({
    module: z.literal('recommendations'),
    input: recommendInput.refine((value) => !value.currentWeather && !value.groupId),
  }),
  z.strictObject({
    module: z.literal('memory'),
    kind: z.enum(['dish', 'restaurant', 'cuisine', 'price_range']),
    value: short,
  }),
  z.strictObject({
    module: z.literal('ocr'),
    mime: z.enum(['image/png', 'image/jpeg', 'image/webp']),
    bytes: base64,
    language: menuLanguage.default('eng'),
  }),
  z.strictObject({ module: z.literal('voice'), language: speechLanguage, bytes: base64 }),
  z.strictObject({ module: z.literal('planning'), input: generatePlanInput }),
  z.strictObject({
    module: z.literal('spending'),
    period: z.enum(['day', 'week', 'month']),
    date: z.string().regex(/^\d{4}-\d\d-\d\d$/),
  }),
  z.strictObject({ module: z.literal('mcp'), dish: did, restaurant: rid }),
  z.strictObject({
    module: z.literal('twin'),
    input: simulationInput.refine((input) => !input.candidate && !input.restaurants),
  }),
  z.strictObject({ module: z.literal('commerce'), dish: did, restaurant: rid }),
])
const assertion = z.strictObject({
  path: z
    .array(z.union([z.string().regex(/^[a-z][a-zA-Z0-9_]*$/), z.int().min(0).max(100)]))
    .min(1)
    .max(7),
  equals: z.union([z.string().max(500), z.number(), z.boolean(), z.null()]),
})
export const moduleDataset = z
  .array(
    z.strictObject({
      name: z.string().trim().min(1).max(72),
      profile: evalProfile,
      steps: z
        .array(z.strictObject({ fixture: steps, expect: z.array(assertion).min(1).max(16) }))
        .min(1)
        .max(5),
      receipts: z.int().min(0).max(1).default(0),
    }),
  )
  .min(1)
  .max(12)
export type ModuleCase = z.output<typeof moduleDataset>[number]
