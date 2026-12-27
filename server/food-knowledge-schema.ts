import { safePreferenceText } from './security/redaction.ts'
import { z } from 'zod'
import { allergens, did, rid } from './schema.ts'
import { nutrientName } from './food-filters.ts'

const id = z.string().regex(/^[a-z][a-z0-9_-]{1,63}$/)
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(value + 'T00:00:00Z')
    return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value
  }, 'Use a valid calendar date.')
const text = z.string().trim().min(1).max(160).refine(safePreferenceText)
const category = z.enum([
  'restaurant_menu',
  'restaurant_recipe',
  'supplier_recipe',
  'supplier_spec',
  'official_declaration',
  'reviewed_record',
  'kitchen_assessment',
  'user_submission',
])
const source = z.strictObject({
  id,
  category,
  restaurantId: rid.optional(),
  title: text,
  issuer: text,
  reference: text,
  url: z
    .string()
    .max(500)
    .refine(safePreferenceText)
    .refine((s) => {
      try {
        const url = new URL(s)
        return url.protocol === 'https:' && !url.username && !url.password
      } catch {
        return false
      }
    })
    .optional(),
  published: date,
  retrieved: date,
  confidence: z.enum(['low', 'medium', 'high']),
})
export const allergenName = z
  .string()
  .trim()
  .toLowerCase()
  .transform((value) => {
    const aliases: Record<string, string> = {
      milk: 'dairy',
      groundnut: 'peanut',
      'tree nut': 'tree_nut',
      soya: 'soy',
    }
    return aliases[value] ?? value
  })
  .pipe(allergens)
const assessment = z.strictObject({
  allergen: allergenName,
  status: z.enum(['present', 'absent']),
  source: id,
})
const ingredient = z.strictObject({
  id,
  name: text,
  source: id,
  aliases: z
    .array(
      z.strictObject({
        language: z.string().regex(/^[a-z]{2,3}(?:-[A-Z]{2})?$/),
        name: text,
      }),
    )
    .max(30),
  allergens: z.array(assessment).max(7),
})
const quantityUnit = z.enum(['mg', 'g', 'kg', 'ml', 'l', 'piece'])
const amount = z.number().positive().max(1_000_000)
const recipe = z.strictObject({
  id,
  dishId: did,
  restaurantId: rid,
  supersedes: z.uuid().optional(),
  source: id,
  complete: z.boolean(),
  ingredients: z
    .array(
      z.strictObject({
        ingredient: id,
        quantity: z.strictObject({ value: amount, unit: quantityUnit }).optional(),
      }),
    )
    .max(100),
  declaredAllergens: z.array(z.strictObject({ allergen: allergenName, source: id })).max(7),
  crossContact: z
    .array(
      z.strictObject({
        allergen: allergenName,
        status: z.enum(['possible', 'documented_controls', 'documented_absence']),
        source: id,
      }),
    )
    .max(7),
  nutrition: z
    .array(
      z.strictObject({
        nutrient: nutrientName,
        value: z.number().nonnegative().max(100_000),
        unit: z.enum(['kcal', 'g', 'mg']),
        serving: z.strictObject({ amount, unit: quantityUnit }),
        source: id,
      }),
    )
    .max(7),
})
export const foodImportEnvelope = z.strictObject({
  schemaVersion: z.literal(1),
  version: id,
  kind: z.enum(['supplier', 'synthetic']),
  sources: z.array(z.unknown()).min(1).max(100),
  ingredients: z.array(z.unknown()).max(150),
  recipes: z.array(z.unknown()).min(1).max(100),
})
export const foodSchemas = { sources: source, ingredients: ingredient, recipes: recipe }
export type FoodImport = Omit<z.infer<typeof foodImportEnvelope>, keyof typeof foodSchemas> & {
  sources: z.infer<typeof source>[]
  ingredients: z.infer<typeof ingredient>[]
  recipes: z.infer<typeof recipe>[]
}
export const foodReview = z.strictObject({
  decision: z.enum(['verify', 'reject']),
  rationale: z.string().trim().min(12).max(1000).refine(safePreferenceText),
})
