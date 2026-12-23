import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { errorResult } from './schema.ts'
import { recordToolPolicy } from './control-runtime.ts'
import {
  createGroupInput,
  createShared,
  joinGroupInput,
  joinShared,
  sharedGroup,
} from './groups.ts'
import { generatePlan, generatePlanInput } from './planning.ts'

export function registerPlanningTools(server: McpServer, uid: number) {
  function tool<S extends z.ZodObject>(
    name: string,
    description: string,
    schema: S,
    execute: (data: z.output<S>) => Record<string, unknown>,
  ) {
    server.registerTool(
      name,
      { description, inputSchema: schema as z.ZodObject },
      async (args: unknown) => {
        try {
          const value = execute(schema.parse(args))
          recordToolPolicy(name, true, value)
          return {
            structuredContent: value,
            content: [{ type: 'text' as const, text: JSON.stringify(value) }],
          }
        } catch (e) {
          const error = errorResult(e)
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
    'Create a separate shared cart and invitation for an open restaurant in your city. Amounts are INR; share the invitation only with intended participants.',
    createGroupInput,
    (data) => createShared(uid, data),
  )
  tool(
    'join_group_order',
    'Join an open group with its invitation and your personal contribution limit in INR.',
    joinGroupInput,
    (data) => joinShared(uid, data),
  )
  tool(
    'get_group_cart',
    'Read contributions and the lock state of a shared group you belong to.',
    z.strictObject({ group_id: z.uuid() }),
    (data) => sharedGroup(uid, data.group_id),
  )
  tool(
    'generate_meal_plan',
    'Save a daily or weekly draft plan using eligible catalogue dishes and an allocated total budget in INR. Checkout requires a separate cart and approval.',
    generatePlanInput,
    (data) => generatePlan(uid, data),
  )
}
