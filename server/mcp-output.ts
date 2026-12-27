import { fail } from './schema.ts'
import { safePreferenceText } from './security/redaction.ts'
import { z } from 'zod'
import { weeklyHours } from './orders/weekly-hours.ts'
import { city, diet, allergens, restaurant, dish, ticket } from './schema.ts'

const text = z.string().min(1).max(1024)
const failure = z.strictObject({
  code: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
  message: text.refine(safePreferenceText),
})
// An agent gets the same wire contract even when a peer returns HTTP 200 with
// contradictory textual and structured representations, or an untyped error.
export function checkToolResult(success: z.ZodObject, result: Record<string, unknown>) {
  if (
    !Array.isArray(result.content) ||
    (result.isError !== undefined && typeof result.isError !== 'boolean')
  )
    fail('INVALID_TOOL_RESULT', 'Invalid tool envelope.')
  const body = result.structuredContent as Record<string, unknown> | undefined
  const part = result.content[0] as { type?: string; text?: string } | undefined
  if (
    !body ||
    result.content.length !== 1 ||
    part?.type !== 'text' ||
    part.text !== JSON.stringify(body) ||
    (result.isError
      ? !z.strictObject({ error: failure }).safeParse(body).success
      : !success.safeParse(body).success || !consistentResult(body))
  )
    fail(
      'INVALID_TOOL_RESULT',
      'The tool returned incomplete data. Check your cart and orders before continuing.',
    )
}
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
    budget: z.number().positive().max(1000000),
    unresolved: z.boolean(),
  }),
  destination: text,
  city,
  items: z
    .array(
      itemOutput.extend({
        blocked: text.optional(),
        quantity: z.int().positive().max(100),
        subtotal: z.int().positive(),
      }),
    )
    .max(3000),
  total: z.int().nonnegative(),
  version: z.int().nonnegative(),
  eta: z.int().nonnegative(),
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
    .extend({ error: failure.optional() })
    .superRefine((value, context) => {
      if (
        value.error
          ? Object.keys(value).length !== 1
          : !success.safeParse(value).success || !consistentResult(value)
      )
        context.addIssue({ code: 'custom', message: 'Invalid or ambiguous tool result.' })
    })
    .meta({ oneOf: [{ required: ['error'] }, { required }] })
}

// This check runs after structural validation. Money on the simulator is in whole INR.
export function consistentResult(value: Record<string, unknown>) {
  if ('subtotal' in value && 'items' in value) {
    const cart = value as z.infer<typeof cartSchema>
    if (
      new Set(cart.items.map((x) => x.id)).size !== cart.items.length ||
      cart.items.some((x) => x.subtotal !== x.price * x.quantity) ||
      cart.subtotal !== cart.items.reduce((n, x) => n + x.subtotal, 0) ||
      cart.total !== cart.subtotal + cart.tax + cart.delivery_fee - cart.discount
    )
      return false
  }
  if ('slots' in value && Array.isArray(value.slots)) {
    const slots = value.slots as {
      dish_id: string
      quantity: number
      cost: number
      dish: { id: string; price: number }
    }[]
    if (
      slots.some((s) => s.dish_id !== s.dish.id || s.cost !== s.quantity * s.dish.price) ||
      value.total !== slots.reduce((n, s) => n + s.cost, 0)
    )
      return false
  }
  if ('participants' in value && Array.isArray(value.lines)) {
    const lines = value.lines as {
      participant: number
      quantity: number
      price: number
      subtotal: number
    }[]
    const members = value.participants as { id: number; total: number }[]
    if (
      lines.some(
        (l) => l.quantity * l.price !== l.subtotal || !members.some((m) => m.id === l.participant),
      ) ||
      value.total !== lines.reduce((n, l) => n + l.subtotal, 0) ||
      members.some(
        (m) =>
          m.total !==
          lines.filter((l) => l.participant === m.id).reduce((n, l) => n + l.subtotal, 0),
      )
    )
      return false
  }
  if ('group' in value && !consistentResult(value.group as Record<string, unknown>)) return false
  if ('order' in value && !consistentResult(value.order as Record<string, unknown>)) return false
  if (Array.isArray(value.orders) && !value.orders.every(consistentResult)) return false
  if (Array.isArray(value.picks) && value.picks.some((p) => p.total !== p.dish.price * p.quantity))
    return false
  if (
    Array.isArray(value.pairs) &&
    value.pairs.some(
      (pair) =>
        pair.total !==
        pair.items.reduce(
          (n: number, i: { dish: { price: number }; quantity: number }) =>
            n + i.dish.price * i.quantity,
          0,
        ),
    )
  )
    return false
  return true
}
