import { z } from 'zod'
import { did, evalProfile } from '../server/schema.ts'
import type { samples } from '../server/seed.ts'

const utterance = z.string().trim().min(1).max(500)
export const authoredDataset = z
  .array(
    z.strictObject({
      text: utterance,
      profile: evalProfile,
      followups: z.array(utterance).max(5).default([]),
      assert: z.strictObject({
        reply: z.enum(['clarify', 'refuse', 'results', 'cart', 'preview', 'order', 'cancel']),
        receipts: z.int().min(0).max(1),
        dish: did.optional(),
        tool: z
          .string()
          .regex(/^[a-z][a-z_]{1,39}$/)
          .optional(),
      }),
    }),
  )
  .min(1)
  .max(12)

export type BenchFixture = (typeof samples)[number] & {
  authored?: Pick<z.output<typeof authoredDataset>[number], 'followups' | 'assert'>
}
