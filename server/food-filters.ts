import { z } from 'zod'

export const nutrientName = z.enum([
  'energy',
  'protein',
  'carbohydrate',
  'fat',
  'fiber',
  'sodium',
  'sugars',
])
export function nutrientUnit(name: z.infer<typeof nutrientName>) {
  return name === 'energy' ? 'kcal' : name === 'sodium' ? 'mg' : 'g'
}
export const foodFilters = {
  ingredient: z.string().trim().min(1).max(160),
  nutrition: z
    .strictObject({
      nutrient: nutrientName,
      unit: z.enum(['kcal', 'g', 'mg']),
      max: z.number().nonnegative().max(100_000),
      serving: z.strictObject({
        amount: z.number().positive().max(1_000_000),
        unit: z.enum(['mg', 'g', 'kg', 'ml', 'l', 'piece']),
      }),
    })
    .refine(
      ({ nutrient, unit }) => unit === nutrientUnit(nutrient),
      'Use the nutrient’s canonical unit.',
    ),
}
