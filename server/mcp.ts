import { recordTraceSpan } from './request-traces.ts'
import { coreOutput, structuredOutput } from './mcp-output.ts'
import { registerCommerceMcp } from './commerce-mcp.ts'
import { auditedCartRequest } from './commerce-http.ts'
import type { Request, Response } from 'express'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { z } from 'zod'
import { edit, filters, rid, orderRef, place, errorResult } from './schema.ts'
import { hybridSearch } from './retrieval-hybrid.ts'
import { menu } from './catalogue.ts'
import { cart, change, preview, previewInput, placeOrder, track, cancel } from './commerce.ts'
import { recordToolPolicy } from './control-runtime.ts'
import { log } from './db.ts'
import { registerPlanningTools } from './planning-mcp.ts'
function define<
  S extends z.ZodObject,
  R extends Record<string, unknown> | Promise<Record<string, unknown>>,
>(
  name: string,
  description: string,
  schema: S,
  execute: (uid: number, input: z.output<S>, session: string, key?: string) => R,
) {
  return {
    description,
    schema,
    invoke: (uid: number, args: unknown, session: string, key?: string): R => {
      try {
        const result = execute(uid, schema.parse(args), session, key)
        if (result instanceof Promise) {
          return result.then(
            (value) => {
              recordToolPolicy(name, true, value)
              return value
            },
            (error) => {
              recordToolPolicy(name, false, errorResult(error))
              throw error
            },
          ) as R
        }
        recordToolPolicy(name, true, result)
        return result
      } catch (error) {
        recordToolPolicy(name, false, errorResult(error))
        throw error
      }
    },
  }
}
export const tools = {
  search_restaurants: define(
    'search_restaurants',
    'Find matching restaurants and eligible dishes in the delivery city. Prices in INR, times in minutes. Use open_only false to include closed restaurants.',
    filters,
    hybridSearch,
  ),
  get_menu: define(
    'get_menu',
    'Read restaurant details and eligible dishes in the delivery city. Account and current-order restrictions still apply.',
    filters.extend({ restaurant_id: rid }),
    menu,
  ),
  add_to_cart: define(
    'add_to_cart',
    'Add units, set an absolute quantity with mode set (zero removes), or atomically substitute using replace_dish_id. Optional also lines are added in the same transaction. Use an Idempotency-Key HTTP header for safe retries.',
    edit,
    change,
  ),
  view_cart: define(
    'view_cart',
    'Read your cart, including any blocked lines, server totals and simulated ETA. This does not authorize checkout.',
    z.strictObject({}),
    cartView,
  ),
  preview_order: define(
    'preview_order',
    'Creates a single-use, five-minute preview tied to this login and exact cart, replacing earlier previews. Show this preview and ask for approval. For requires_renewal, collect separate high-value approval, then call again with renew_confirmation_id set to the first ID and ask for final confirmation.',
    previewInput,
    (u, a, session, key) => preview(u, session, a.renew_confirmation_id, key),
  ),
  place_order: define(
    'place_order',
    'Only after explicit user approval of the latest preview. Consumes its confirmation_id exactly once, reserves stock and clears the cart. Retry with the original Idempotency-Key.',
    place,
    (u, a, session, key) => placeOrder(u, session, a.confirmation_id, key),
  ),
  track_order: define(
    'track_order',
    'Read the current simulated status of your order.',
    orderRef,
    (u, a) => track(u, a.order_id),
  ),
  cancel_order: define(
    'cancel_order',
    'Cancel your own PLACED or ACCEPTED order after explicit approval. Restores its reserved inventory. Retry with the original Idempotency-Key.',
    orderRef,
    (u, a, _session, key) => cancel(u, a.order_id, key),
  ),
}
function cartView(uid: number) {
  return cart(uid)
}
export type Tool = keyof typeof tools
export type Output<K extends Tool> = Awaited<ReturnType<(typeof tools)[K]['invoke']>>
export async function serveMcp(req: Request, res: Response) {
  const uid: number = res.locals.uid
  const controller = new AbortController()
  res.once('close', () => {
    if (!res.writableEnded) controller.abort()
  })
  const server = new McpServer({ name: 'twiggy-genie', version: '1.0.0' })
  for (const [name, tool] of Object.entries(tools)) {
    server.registerTool(
      name,
      {
        description: tool.description,
        inputSchema: tool.schema as z.ZodObject,
        outputSchema: structuredOutput(coreOutput[name as Tool]),
      },
      async (args: unknown) => {
        const start = performance.now()
        try {
          const requestKey = req.get('Idempotency-Key')
          const result =
            name === 'add_to_cart' && requestKey !== undefined
              ? auditedCartRequest(uid, args, requestKey).cart
              : await tool.invoke(uid, args, res.locals.session, requestKey)
          recordTraceSpan({
            component: 'mcp',
            operation: name,
            started: Date.now() - Math.round(performance.now() - start),
            duration: performance.now() - start,
            outcome: 'ok',
          })

          log('tool', { uid, name, ok: true, ms: performance.now() - start })
          return {
            structuredContent: result,
            content: [{ type: 'text' as const, text: JSON.stringify(result) }],
          }
        } catch (e) {
          const error = errorResult(e)
          recordTraceSpan({
            component: 'mcp',
            operation: name,
            started: Date.now() - Math.round(performance.now() - start),
            duration: performance.now() - start,
            outcome: 'error',
            errorCode: error.code,
          })

          log('tool', { uid, name, ok: false, code: error.code })
          return {
            isError: true,
            structuredContent: { error },
            content: [{ type: 'text' as const, text: JSON.stringify({ error }) }],
          }
        }
      },
    )
  }
  if (req.query.extensions === 'all' || req.query.extensions === 'planning')
    registerPlanningTools(server, uid, req.get('Idempotency-Key'))
  if (req.query.extensions === 'all' || req.query.extensions === 'commerce')
    registerCommerceMcp(server, uid, req.get('Idempotency-Key'), controller.signal)
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  res.on('close', () => {
    void server.close()
  })
  await server.connect(transport)
  await transport.handleRequest(req, res, req.body)
}
export async function connect(
  base: string,
  token: string,
  workflowId?: string,
  extensions?: 'planning',
  signal?: AbortSignal,
) {
  const client = new Client({ name: 'genie-web-agent', version: '1.0.0' })
  const transport = new StreamableHTTPClientTransport(
    new URL(extensions ? '/mcp?extensions=' + extensions : '/mcp', base),
    {
      requestInit: {
        headers: {
          Authorization: 'Bearer ' + token,
          ...(workflowId ? { 'X-Genie-Workflow-Id': workflowId } : {}),
        },
      },
    },
  )
  signal?.throwIfAborted()
  try {
    await client.connect(transport, { timeout: 5000, signal })
    signal?.throwIfAborted()
  } catch (error) {
    await client.close().catch(() => {})
    throw error
  }
  return client
}
