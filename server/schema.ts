import { z } from 'zod'
import { safePreferenceText, redactText } from './security/redaction.ts'
import { foodFilters } from './food-filters.ts'
export const centers = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Pune: [18.5204, 73.8567],
  Delhi: [28.6139, 77.209],
  Chennai: [13.0827, 80.2707],
  Hyderabad: [17.385, 78.4867],
}
export const city = z.enum(Object.keys(centers) as (keyof typeof centers)[])
export const diet = z.enum(['nonveg', 'veg', 'jain', 'eggetarian'])
export const allergens = z.enum([
  'dairy',
  'egg',
  'peanut',
  'tree_nut',
  'soy',
  'shellfish',
  'gluten',
])
export const evalProfile = z.strictObject({
  diet,
  allergens: z.array(allergens).max(7),
  city,
  budget: z.number().positive().max(1000000),
})
export const coords = { lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }
export const profile = evalProfile.extend({
  name: z.string().trim().min(1).max(60).refine(safePreferenceText).default('Guest'),
  addresses: z
    .array(
      z.strictObject({
        ...coords,
        label: z.string().trim().min(1).max(150).refine(safePreferenceText),
      }),
    )
    .max(6)
    .default([]),
  dislikes: z
    .array(z.string().trim().min(1).max(60).refine(safePreferenceText))
    .max(30)
    .default([]),
  memory: z.boolean().default(true),
})
export type Profile = z.infer<typeof profile>
export const login = z.strictObject({
  email: z.email().max(254).toLowerCase(),
  password: z.string().min(10).max(128),
})
export const registration = login.extend({ profile })
export const rating = z.number().min(0).max(5)
const label = z
  .string()
  .regex(/^[\w ().&'-]{1,80}$/)
  .refine((t) => !/ignore|instructions?|assistant|confirm|system|approved|place order/i.test(t))
export const rid = z.string().regex(/^R\d{3}$/),
  did = z.string().regex(/^D\d{4}$/)
export const restaurant = z.strictObject({
  id: rid,
  name: label,
  cuisine: label,
  city,
  description: z.string().max(1000),
  ...coords,
  rating,
  open_hours: z.string().regex(/^\d\d:\d\d-\d\d:\d\d$/),
  is_open: z.boolean(),
  price_band: z.int().min(1).max(4),
})
export const spice = z.int().min(0).max(5)
export const dish = z.strictObject({
  id: did,
  restaurant_id: rid,
  name: label,
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: spice,
  allergens: z.array(allergens),
  price: z.int().positive(),
  prep_minutes: z.int().positive(),
  rating,
})
export type Restaurant = Omit<z.infer<typeof restaurant>, 'description'>
export type Dish = z.infer<typeof dish>
export const filters = z
  .strictObject({
    query: z.string().trim().max(100).refine(safePreferenceText),
    ...foodFilters,
    city,
    cuisine: z.string().max(50).refine(safePreferenceText),
    diet,
    exclude_allergens: z.array(allergens).max(7),
    min_price: z.number().nonnegative(),
    max_price: z.number().positive(),
    min_rating: rating,
    min_dish_rating: rating,
    min_spice: spice,
    max_spice: spice,
    max_eta: z.number().positive(),
    max_prep: z.number().positive(),
    open_only: z.boolean(),
    sort: z.enum(['price', 'rating', 'eta', 'prep', 'recommended']),
    restaurant_id: rid,
    limit: z.int().min(1).max(100),
  })
  .partial()
export type Filters = z.infer<typeof filters>
export const line = z.strictObject({ dish_id: did, quantity: z.int().min(1).max(100).default(1) })
export const edit = line.extend({
  quantity: z.int().min(0).max(100).default(1),
  mode: z.enum(['add', 'set']).default('add'),
  replace_dish_id: did.optional(),
  max_total: z.number().positive().optional(),
  also: z.array(line).max(24).optional(),
})
export const ticket = z.string().min(32).max(100)
export const place = z.strictObject({ confirmation_id: ticket })
export const orderRef = z.strictObject({ order_id: z.uuid() })
export class Fault extends Error {
  code: string
  status: number
  constructor(code: string, message: string, status = 409) {
    super(message)
    this.code = code
    this.status = status
  }
}
export function fail(code: string, message: string, status = 409): never {
  throw new Fault(code, message, status)
}
export function errorResult(e: unknown) {
  if (e instanceof Fault) return { code: e.code, message: redactText(e.message) }
  if (e instanceof z.ZodError)
    return {
      code: 'INVALID_INPUT',
      message:
        'Check ' + redactText(e.issues[0]?.path.join('.') || 'request fields').slice(0, 120) + '.',
    }
  return { code: 'INTERNAL', message: 'Something went wrong. Refresh your cart before retrying.' }
}
