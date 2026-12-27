import { fail } from './schema.ts'
import { safePreferenceText } from './security/redaction.ts'
import { z } from 'zod'
import { weeklyHours, operatingHours } from './orders/weekly-hours.ts'
import { dietary } from './diet-definitions.ts'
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
    Object.keys(result).some((key) => !['content', 'structuredContent', 'isError'].includes(key)) ||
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
    Object.keys(part).some((key) => key !== 'type' && key !== 'text') ||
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
  .extend({ availability: availabilityOutput, open_hours: operatingHours })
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
    // A chat restriction can lower a positive account budget all the way
    // to zero. Preserve it on the wire, including a now-blocked cart.
    budget: z.number().nonnegative().max(1000000),
    perItemPrice: z.number().nonnegative().optional(),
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
  created: z.int().positive(),
  simulated: z.literal(true),
})
export const coreOutput = {
  search_restaurants: search,
  get_menu: search.extend({ restaurant: restaurantOutput }),
  add_to_cart: cartSchema,
  view_cart: cartSchema,
  preview_order: cartSchema.extend({
    confirmation_id: ticket,
    expires_at: z.int().positive(),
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

type Item = z.infer<typeof itemOutput>
type Venue = z.infer<typeof restaurantOutput>

function consistentEstimate(t: z.infer<typeof estimateOutput>) {
  return (
    t.window.earliest <= t.minutes &&
    t.minutes <= t.window.latest &&
    t.minutes ===
      t.preparationMinutes + t.travelMinutes + t.preparationDelayMinutes + t.deliveryDelayMinutes &&
    t.travelMinutes === Math.ceil((t.distanceKm * 60) / t.assumedSpeedKph)
  )
}
function consistentAvailability(a: z.infer<typeof availabilityOutput>) {
  const basis = a.schedule
    ? 'weekly_schedule'
    : a.enforces_daily_hours
      ? 'daily_hours'
      : 'simulator'
  const open = a.accepts_orders && (basis === 'simulator' || a.listed_hours_open === true)
  const reason = !a.accepts_orders
    ? 'paused'
    : open
      ? null
      : a.listed_hours_open === null
        ? 'unknown_hours'
        : 'outside_hours'
  return (
    a.status_basis === basis &&
    a.open === open &&
    a.reason === reason &&
    a.timezone === (a.schedule?.timezone ?? 'Asia/Kolkata')
  )
}
function consistentVenue(r: Venue) {
  return r.is_open === r.availability.open && consistentAvailability(r.availability)
}
function consistentItem(item: Item) {
  return (
    item.eta === item.etaDetail.minutes &&
    item.km === item.etaDetail.distanceKm &&
    item.prep_minutes === item.etaDetail.preparationMinutes &&
    item.is_open === (item.closed_reason === null) &&
    consistentEstimate(item.etaDetail)
  )
}
function consistentSearch(result: z.infer<typeof search>, menu?: Venue) {
  const byId = new Map(result.restaurants.map((r) => [r.id, r]))
  if (
    byId.size !== result.restaurants.length ||
    result.dishes.length > result.count ||
    result.count !== result.restaurants.reduce((n, r) => n + r.matches, 0) ||
    !result.restaurants.every(consistentVenue) ||
    new Set(result.dishes.map((d) => d.id)).size !== result.dishes.length ||
    (menu &&
      (!consistentVenue(menu) ||
        result.restaurants.some(
          (r) =>
            r.id !== menu.id ||
            r.name !== menu.name ||
            r.city !== menu.city ||
            r.cuisine !== menu.cuisine,
        )))
  )
    return false
  const actual = new Map<string, number>()
  return result.dishes.every((d) => {
    const r = byId.get(d.restaurant_id)
    const count = (actual.get(d.restaurant_id) ?? 0) + 1
    actual.set(d.restaurant_id, count)
    return (
      r &&
      count <= r.matches &&
      d.restaurant === r.name &&
      d.city === r.city &&
      d.cuisine === r.cuisine &&
      d.is_open === r.is_open &&
      d.closed_reason === r.availability.reason &&
      d.available &&
      consistentItem(d)
    )
  })
}

// This check runs after structural validation. Money on the simulator is in whole INR.
export function consistentResult(value: Record<string, unknown>) {
  if (
    'dishes' in value &&
    !consistentSearch(value as z.infer<typeof search>, value.restaurant as Venue | undefined)
  )
    return false
  if ('assumedSpeedKph' in value && !consistentEstimate(value as z.infer<typeof estimateOutput>))
    return false
  if (
    'status_basis' in value &&
    !consistentAvailability(value as z.infer<typeof availabilityOutput>)
  )
    return false
  if ('subtotal' in value && 'items' in value) {
    const cart = value as z.infer<typeof cartSchema>
    // A read can show a now-blocked cart. Neither a preview nor a persisted
    // purchase may be returned as an eligible checkout with contradictory lines.
    const protectedResult = 'order_id' in value || 'confirmation_id' in value
    const blocked = cart.items.some((i) => !!i.blocked) || cart.total > cart.limits.budget
    if (
      !!cart.blocked !== blocked ||
      (protectedResult && (!cart.items.length || blocked || cart.limits.unresolved)) ||
      (value.requires_renewal === true && cart.total <= 2000) ||
      cart.eta !== Math.max(0, ...cart.items.map((i) => i.eta)) ||
      new Set(cart.items.map((i) => i.restaurant_id)).size > 1 ||
      cart.items.some(
        (i) =>
          !consistentItem(i) ||
          (!i.blocked &&
            (!i.available ||
              !i.is_open ||
              i.city !== cart.city ||
              !dietary(i, cart.limits.diet) ||
              i.price > (cart.limits.perItemPrice ?? Infinity) ||
              i.allergens.some((a) => cart.limits.allergens.includes(a)) ||
              (i.veg_type === 'egg' && cart.limits.allergens.includes('egg')))),
      ) ||
      new Set(cart.items.map((x) => x.id)).size !== cart.items.length ||
      cart.items.some((x) => x.subtotal !== x.price * x.quantity) ||
      cart.subtotal !== cart.items.reduce((n, x) => n + x.subtotal, 0) ||
      cart.total !== cart.subtotal + cart.tax + cart.delivery_fee - cart.discount
    )
      return false
  }
  if ('slots' in value && Array.isArray(value.slots)) {
    const { slots, start, days, meals, budget, perMeal, constraints } = value as z.infer<
      typeof import('./planning-mcp.ts').planOutput
    >
    const portions = constraints?.portions ?? (constraints?.participants?.length || 1)
    if (
      slots.length !== days * meals.length ||
      perMeal !== Math.floor(budget / slots.length) ||
      slots.some(
        (s, i) =>
          s.dish_id !== s.dish.id ||
          s.cost !== s.quantity * s.dish.price ||
          !consistentItem(s.dish) ||
          s.quantity !== portions ||
          s.meal !== meals[i % meals.length] ||
          s.date !==
            new Date(Date.parse(start) + Math.floor(i / meals.length) * 86400000)
              .toISOString()
              .slice(0, 10),
      ) ||
      value.total !== slots.reduce((n, s) => n + s.cost, 0)
    )
      return false
  }
  if ('participants' in value && Array.isArray(value.lines)) {
    const lines = value.lines as {
      dish_id: string
      participant: number
      quantity: number
      price: number
      subtotal: number
    }[]
    const members = value.participants as { id: number; total: number }[]
    if (
      !consistentVenue(value.restaurant as Venue) ||
      (value.state === 'ordered') !== (value.order_id !== null) ||
      new Set(members.map((m) => m.id)).size !== members.length ||
      !members.some((m) => m.id === value.self) ||
      !members.some((m) => m.id === value.organizer) ||
      new Set(lines.map((l) => l.participant + '-' + l.dish_id)).size !== lines.length ||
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
  if (Array.isArray(value.events)) {
    const { events, order } = value as {
      events: { status: string; previous: string | null; source: string }[]
      order: { status: string }
    }
    if (
      events.at(-1)?.status !== order.status ||
      events.some((e, i) =>
        i === 0
          ? e.previous !== null || e.source === 'transition'
          : e.source !== 'transition' ||
            e.previous !== events[i - 1].status ||
            e.status === e.previous,
      )
    )
      return false
  }
  if (
    Array.isArray(value.orders) &&
    (!value.orders.every(consistentResult) ||
      new Set(value.orders.map((o) => o.order_id)).size !== value.orders.length)
  )
    return false
  const context = value.context as { budget: number; city: string }
  const eligible = (d: Item) =>
    consistentItem(d) && d.is_open && d.available && d.city === context.city
  if (
    Array.isArray(value.picks) &&
    value.picks.some(
      (p) => !eligible(p.dish) || p.total > context.budget || p.total !== p.dish.price * p.quantity,
    )
  )
    return false
  if (
    Array.isArray(value.pairs) &&
    value.pairs.some(
      (pair) =>
        pair.total > context.budget ||
        pair.items[0].dish.id === pair.items[1].dish.id ||
        pair.items[0].dish.restaurant_id !== pair.items[1].dish.restaurant_id ||
        !pair.items.every((i: { dish: Item }) => eligible(i.dish)) ||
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
