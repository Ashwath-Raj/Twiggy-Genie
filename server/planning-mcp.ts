import { recordMcpSpan } from './request-traces.ts'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { did, errorResult } from './schema.ts'
import { itemOutput, restaurantOutput, structuredOutput } from './mcp-output.ts'
import { recordToolPolicy } from './control-runtime.ts'
import {
  createGroupInput,
  createShared,
  joinGroupInput,
  joinShared,
  sharedGroup,
} from './groups.ts'
import { generatePlan, generatePlanInput } from './planning.ts'

const group = z.strictObject({
  id: z.uuid(),
  restaurant: restaurantOutput,
  state: z.enum(['open', 'locked', 'staged', 'ordered']),
  organizer: z.int().positive(),
  self: z.int().positive(),
  order_id: z.uuid().nullable(),
  participants: z
    .array(
      z.strictObject({
        id: z.int().positive(),
        name: z.string().trim().min(1).max(80),
        budget: z.int().positive(),
        total: z.int().nonnegative(),
      }),
    )
    .min(1)
    .max(10000),
  lines: z
    .array(
      z.strictObject({
        participant: z.int().positive(),
        dish_id: did,
        name: z.string().trim().min(1).max(80),
        price: z.int().positive(),
        quantity: z.int().positive().max(100),
        subtotal: z.int().positive(),
      }),
    )
    .max(100000),
  total: z.int().nonnegative(),
})
export const planOutput = z.strictObject({
  ...generatePlanInput.shape,
  id: z.uuid(),
  total: z.int().nonnegative(),
  minimum: z.int().nonnegative().optional(),
  perMeal: z.int().nonnegative(),
  slots: z
    .array(
      z.strictObject({
        date: generatePlanInput.shape.start,
        meal: z.enum(['Breakfast', 'Lunch', 'Snack', 'Dinner']),
        dish_id: did,
        dish: itemOutput,
        quantity: z.int().positive().max(100),
        cost: z.int().nonnegative(),
        blocked: z.string().min(1).max(1024).optional(),
      }),
    )
    .min(1)
    .max(56),
})
export function registerPlanningTools(server: McpServer, uid: number, requestKey?: string) {
  function tool<S extends z.ZodObject>(
    name: string,
    description: string,
    schema: S,
    output: z.ZodObject,
    execute: (data: z.output<S>) => Record<string, unknown>,
  ) {
    server.registerTool(
      name,
      { description, inputSchema: schema as z.ZodObject, outputSchema: structuredOutput(output) },
      async (args: unknown) => {
        const start = performance.now()
        try {
          const value = execute(schema.parse(args))
          recordMcpSpan(name, start)
          recordToolPolicy(name, true, value)
          return {
            structuredContent: value,
            content: [{ type: 'text' as const, text: JSON.stringify(value) }],
          }
        } catch (e) {
          const error = errorResult(e)
          recordMcpSpan(name, start, error.code)
          recordToolPolicy(name, false, error)
          return {
            isError: true,
            structuredContent: { error },
            content: [{ type: 'text' as const, text: JSON.stringify({ error }) }],
          }
        }
      },
    )
  }
  tool(
    'create_group_order',
    'Create a separate shared cart for an open restaurant. Send an Idempotency-Key to avoid duplicate groups. The invitation is returned only on creation. Share it only with intended participants.',
    createGroupInput,
    z.strictObject({
      group,
      key: z.string().min(16).max(128).optional(),
      replayed: z.literal(true).optional(),
    }),
    (data) => createShared(uid, data, requestKey),
  )
  tool(
    'join_group_order',
    'Join an open group with its invitation and your personal contribution limit in INR.',
    joinGroupInput,
    group,
    (data) => joinShared(uid, data, requestKey),
  )
  tool(
    'get_group_cart',
    'Read contributions and the lock state of a shared group you belong to.',
    z.strictObject({ group_id: z.uuid() }),
    group,
    (data) => sharedGroup(uid, data.group_id),
  )
  tool(
    'generate_meal_plan',
    'Save a draft plan for up to two weeks using eligible catalogue dishes and an allocated total budget in INR. Use an Idempotency-Key for safe retries. Checkout requires a separate cart and approval.',
    generatePlanInput,
    planOutput,
    (data) => generatePlan(uid, data, requestKey),
  )
}
