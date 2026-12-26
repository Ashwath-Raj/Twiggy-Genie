import { z } from 'zod'
import { weeklyHours } from './orders/weekly-hours.ts'
import { city, diet, allergens, restaurant, dish, ticket } from './schema.ts'

const text = z.string().min(1).max(1024)
const whole = z.int().nonnegative()
const reason = z.enum(['paused', 'unknown_hours', 'outside_hours']).nullable()
export const availabilityOutput = z.strictObject({
  open: z.boolean(),
  accepts_orders: z.boolean(),
  listed_hours_open: z.union([z.boolean().describe('Listed opening state'), z.null()]),
  status_basis: z.enum(['weekly_schedule', 'daily_hours', 'simulator']),
  timezone: text,
  enforces_daily_hours: z.boolean(),
  schedule: weeklyHours.nullable(),
  reason,
})
export const estimateOutput = z.strictObject({
  minutes: whole,
  window: z.strictObject({ earliest: whole, latest: whole }),
  preparationMinutes: whole,
  travelMinutes: whole,
  preparationDelayMinutes: whole,
  deliveryDelayMinutes: whole,
  distanceKm: z.number().nonnegative(),
  assumedSpeedKph: z.number().positive(),
  destinationBasis: z.enum(['saved_address', 'city_centre']),
  simulated: z.literal(true),
})
const contact = z.enum(['unknown', 'possible', 'documented_controls', 'documented_absence'])
const food = z.strictObject({
  state: z.enum(['stale', 'menu_only', 'synthetic', 'reviewed']),
  version: text.nullable(),
  ingredientNames: z.array(text).max(500).nullable(),
  crossContact: z.enum(['unknown', 'possible', 'documented', 'partially_documented']),
  crossContactByAllergen: z.strictObject({
    dairy: contact,
    egg: contact,
    peanut: contact,
    tree_nut: contact,
    soy: contact,
    shellfish: contact,
    gluten: contact,
  }),
  notice: text,
})
export const itemOutput = dish.extend({
  available: z.boolean(),
  is_open: z.boolean(),
  eta: whole,
  etaDetail: estimateOutput,
  km: z.number().nonnegative(),
  restaurant: text,
  cuisine: text,
  city,
  closed_reason: reason,
  foodEvidence: food,
})
export const restaurantOutput = restaurant
  .omit({ description: true })
  .extend({ availability: availabilityOutput })
const search = z.strictObject({
  restaurants: z
    .array(restaurantOutput.extend({ eta: whole.nullable(), matches: whole }))
    .max(5000),
  dishes: z.array(itemOutput).max(5000),
  count: z.int().nonnegative(),
  excluded: z.array(text).max(5000),
})
export const cartSchema = z.strictObject({
  subtotal: whole,
  delivery_fee: whole,
  tax: whole,
  discount: whole,
  blocked: text.optional(),
  limits: z.strictObject({
    diet,
    allergens: z.array(allergens).max(7),
    budget: z.number().positive(),
    unresolved: z.boolean(),
  }),
  destination: text,
  city,
  items: z.array(
    itemOutput.extend({
      blocked: text.optional(),
      quantity: z.int().positive().max(100),
      subtotal: z.number().positive(),
    }),
  ),
  total: z.number().nonnegative(),
  version: z.int().nonnegative(),
  eta: z.number().nonnegative(),
})
export const receiptSchema = cartSchema.extend({
  order_id: z.uuid(),
  simulation: z.strictObject({ preparation: whole, delivery: whole }),
  status: z.enum([
    'PLACED',
    'ACCEPTED',
    'PREPARING',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
    'CANCELLED',
    'REJECTED',
  ]),
  created: z.int(),
  simulated: z.literal(true),
})
export const coreOutput = {
  search_restaurants: search,
  get_menu: search.extend({ restaurant: restaurantOutput }),
  add_to_cart: cartSchema,
  view_cart: cartSchema,
  preview_order: cartSchema.extend({
    confirmation_id: ticket,
    expires_at: z.int(),
    requires_renewal: z.boolean(),
  }),
  place_order: receiptSchema,
  track_order: receiptSchema,
  cancel_order: receiptSchema,
}

// The SDK validates structuredContent even on isError results. Advertise both envelopes
// while keeping the required success fields and the existing error shape.
export function structuredOutput(success: z.ZodObject) {
  const required = z.toJSONSchema(success).required
  return success
    .strict()
    .partial()
    .extend({ error: z.strictObject({ code: text, message: text }).optional() })
    .superRefine((value, context) => {
      if (value.error ? Object.keys(value).length !== 1 : !success.safeParse(value).success)
        context.addIssue({ code: 'custom', message: 'Invalid or ambiguous tool result.' })
    })
    .meta({ oneOf: [{ required: ['error'] }, { required }] })
}
