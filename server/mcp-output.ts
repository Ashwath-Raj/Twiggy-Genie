import { z } from 'zod'
import { did, rid } from './schema.ts'

export const itemOutput = z.looseObject({
  id: did,
  restaurant_id: rid,
  name: z.string(),
  price: z.number().positive(),
  eta: z.number().nonnegative(),
})
export const restaurantOutput = z.looseObject({ id: rid, name: z.string(), is_open: z.boolean() })
const search = z.looseObject({
  restaurants: z.array(restaurantOutput),
  dishes: z.array(itemOutput),
  count: z.int().nonnegative(),
  excluded: z.array(z.string()),
})
export const cartSchema = z.looseObject({
  items: z.array(
    itemOutput.extend({ quantity: z.int().positive(), subtotal: z.number().positive() }),
  ),
  total: z.number().nonnegative(),
  version: z.int().nonnegative(),
  eta: z.number().nonnegative(),
})
export const receiptSchema = cartSchema.extend({
  order_id: z.uuid(),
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
    confirmation_id: z.string(),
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
    .partial()
    .extend({ error: z.strictObject({ code: z.string(), message: z.string() }).optional() })
    .superRefine((value, context) => {
      if (!value.error && !success.safeParse(value).success)
        context.addIssue({ code: 'custom', message: 'Missing required tool result fields.' })
    })
    .meta({ oneOf: [{ required: ['error'] }, { required }] })
}
