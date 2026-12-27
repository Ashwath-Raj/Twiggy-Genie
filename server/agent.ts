import { safePreferenceText } from './security/redaction.ts'
import { mutate } from './persistence/mutation-receipts.ts'
import { redactSecretsAndPII } from './security/redaction.ts'
import { correlateWorkflow } from './request-traces.ts'
import {
  rememberCheckout,
  agentTaskWriteKey,
  claimAgentRequest,
  createRequestTasks,
  finishAgentRequest,
  interruptAgentRequest,
  recordRequestTask,
  recordAgentRecoveryPolicy,
  recordRequestTool,
  retryableRead,
} from './runtime/agent-requests.ts'
import {
  createTaskGraph,
  canonicalClause,
  correctedPlanningRead,
} from './runtime/agent-supervisor.ts'
import { evaluationEvidence } from './bench-evidence.ts'
import { addMemory, preferenceRequest } from './memory.ts'
import { recommend, recommendRequest } from './recommendations.ts'
import { rememberEpisode } from './preferences/episodes.ts'
import { planningChat, planCreationPattern, type PlanningTab } from './planning/planning-chat.ts'
import { mealPair } from './control-workers.ts'
import { Workflow, workerFor, datasetVersion, budgets } from './control-runtime.ts'
import type { Request, Response } from 'express'
import { z } from 'zod'
import { recommendationOutput } from './commerce-mcp.ts'
import { coreOutput, checkToolResult, consistentResult } from './mcp-output.ts'
import { connect, type Tool, type Output } from './mcp.ts'
import { one, run, hash, random, tx, log } from './db.ts'
import { memory, exclusion, type Item } from './catalogue.ts'
import { changed, effective, tighten, restrictions } from './policy.ts'
import { declaration } from './declarations.ts'
import { history, type Order, type Cart } from './commerce.ts'
import { interpret, normalize } from './intent.ts'
import { Fault, fail, errorResult, type Filters, type Restaurant } from './schema.ts'

export type RetrievalTrace = {
  seq: number
  at: number
  count: number
  candidates: {
    rank: number
    id: string
    name: string
    restaurantId: string
    price: number
    eta: number
    vegType: Item['veg_type']
    allergens: Item['allergens']
  }[]
  exclusions: string[]
}
export type Trace = {
  actor?: 'peer' | 'owner'
  tool: Tool
  ms: number
  ok: boolean
  summary: string
  code?: string
  ids?: string[]
  total?: number
  workflowId?: string
  args?: Record<string, unknown>
  result?: Record<string, unknown>
  retrieval?: RetrievalTrace
}
export type Reply = {
  kind: 'clarify' | 'refuse' | 'results' | 'cart' | 'preview' | 'order' | 'cancel' | 'error'
  text: string
  dishes?: Item[]
  restaurants?: Restaurant[]
  cart?: Cart
  action_id?: string
  planningTab?: PlanningTab
  planningTabs?: PlanningTab[]
  flow_id?: string
  tasks?: { id: number; specialist: string; status: string; dependsOn?: number }[]
  renew?: boolean
  order?: Order
  trace: Trace[]
  model: string
  tokens: number | null
  intent: string
}
type State = {
  filters: Filters
  choices: Item[]
  approval?: { id: string; renew: boolean; session: string }
  cancellation?: { id: string; session: string; order: string }
  turns: { input: string; reply: Reply }[]
}
const state = (uid: number): State =>
  JSON.parse(
    one<{ state: string }>('SELECT state FROM dialogue WHERE uid=?', uid)?.state ??
      '{"filters":{},"choices":[],"turns":[]}',
  )
export const turns = (uid: number) => state(uid).turns
export function reset(uid: number, key?: string) {
  return mutate(uid, 'chat:reset', key, {}, () => {
    if (active.has(uid)) fail('BUSY', 'Wait for the active reply before clearing the conversation.')
    run('DELETE FROM dialogue WHERE uid=?', uid)
    run('DELETE FROM agent_requests WHERE uid=?', uid)
    changed(uid)
    return { ok: true }
  })
}
function prefText(kind: string, value: string) {
  return kind === 'price_range'
    ? 'Saved ₹' +
        value +
        ' as your preferred range for recommendations. Checkout still uses your order limit.'
    : 'Saved ' + value + ' as your favourite ' + kind + '.'
}
type Send = (event: string, value: unknown) => void
const active = new Map<number, AbortController>()
export function abortActiveWorkflows() {
  for (const controller of active.values()) controller.abort()
}
export async function drainActiveWorkflows() {
  const end = Date.now() + 3000
  while (active.size && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 20))
}
export async function chat(req: Request, res: Response) {
  const { text, action_id, request_id } = z
    .strictObject({
      action_id: z.string().min(32).max(100).optional(),
      request_id: z.uuid().optional(),
      text: z
        .string()
        .trim()
        .min(1)
        .max(600)
        .refine(
          // The Cancel order button sends one exact order UUID. Its hex tail
          // can resemble a phone number. The order tool still checks ownership.
          (value) =>
            safePreferenceText(value) ||
            /^cancel order [0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
              value,
            ),
          'Remove contact details and credentials from this request.',
        ),
    })
    .parse(req.body)
  const { uid, token, session } = res.locals
  if (active.has(uid)) fail('BUSY', 'Wait for the current reply first.')
  const previous = request_id
    ? claimAgentRequest(uid, session, request_id, text, action_id)
    : undefined
  if (previous && (previous.status !== 'done' || !previous.reply))
    fail(
      'REQUEST_UNCERTAIN',
      'Check the current cart and orders before continuing. This request ended before its outcome was saved.',
      409,
    )
  const send: Send = (event, value) =>
    res.write('data: ' + JSON.stringify({ event, value }) + '\n\n')
  res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' })
  if (previous?.reply) {
    send('reply', JSON.parse(previous.reply))
    res.end()
    return
  }
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(budgets.durationMs)])
  const workflow = new Workflow(signal)
  const disconnect = () => {
    if (!res.writableEnded) controller.abort()
  }
  res.once('close', disconnect)
  correlateWorkflow(workflow.id)
  active.set(uid, controller)
  try {
    const sessionTag = hash('trace:' + session).slice(0, 20)
    const applied = one<{ experiment: string | null; variant: string }>(
      'SELECT experiment,variant FROM control_versions ORDER BY id DESC LIMIT 1',
    )
    const experiment = applied?.variant === workflow.variant ? applied.experiment : null
    run(
      'INSERT INTO workflow_owners VALUES(?,?,?,?,?)',
      workflow.id,
      uid,
      sessionTag,
      request_id ?? null,
      experiment,
    )
    workflow.step('identity', 'execution-context', 0, {
      account: hash('account:' + uid).slice(0, 16),
      sessionTag,
      requestId: request_id,
      experiment,
    })
    res.flushHeaders()
    const loadStart = performance.now()
    const s = state(uid)
    workflow.step('database', 'load-dialogue', performance.now() - loadStart)
    const makeReply = async (
      text: string,
      action_id?: string,
      mixed = false,
      writeKey?: string,
      taskId = 1,
    ) => {
      const policyStart = performance.now()
      const planningOnly =
        !action_id &&
        planCreationPattern.test(
          text
            .trim()
            .toLowerCase()
            .replace(/[?.!]$/, ''),
        )
      const preference = preferenceRequest(text)
      const input = declaration(planningOnly || preference ? '' : text)
      const beforeLimits = restrictions(uid)
      const limits = input.declared ? tighten(uid, input.restrictions) : beforeLimits
      const prior = {
        ...s.filters,
        diet: limits.diet,
        exclude_allergens: limits.allergens,
        // A search filters single dishes. A cart charges the sum of all portions.
        max_price:
          limits.perItemPrice === undefined
            ? limits.budget
            : Math.min(limits.perItemPrice, limits.budget ?? Infinity),
      }
      workflow.step('policy', 'apply-order-restrictions', performance.now() - policyStart, {
        unresolved: !!limits.unresolved,
        policyChanged: JSON.stringify(beforeLimits) !== JSON.stringify(limits),
      })
      const intentStart = performance.now()
      workflow.remaining()
      const plan = await interpret(
        preference ? '' : text,
        prior,
        preference || mixed ? 'catalogue' : workflow.variant,
        false,
        signal,
        { workflow: workflow.id, budget: workflow.modelBudget },
      )
      if (plan.invocation)
        workflow.step('model', 'search-hints', plan.modelMs, {
          ...plan.invocation,
          tokens: plan.tokens,
          cost: plan.cost,
          outcome: plan.model === 'fallback' ? 'failed' : 'completed',
        })
      workflow.remaining()
      workflow.route(plan.intent)
      workflow.step('conversation', 'interpret', performance.now() - intentStart, {
        model: plan.model === 'fallback' ? 'fallback' : plan.model === 'local' ? 'local' : 'hosted',
        tokens: plan.tokens,
      })
      workflow.remaining()
      // Never treat a cached recommendation as evidence of eligibility.
      const p = effective(uid)
      let action: string | undefined
      const traces: Trace[] = []
      let retrievalSeq = 0
      send('intent', plan.intent)
      log('decision', { uid, intent: plan.intent, model: plan.model })
      const client = await connect(
        'http://127.0.0.1:' + req.socket.localPort,
        token,
        workflow.id,
        undefined,
        signal,
      ).catch((error) => {
        workflow.remaining()
        throw error
      })
      async function call<K extends Tool>(
        tool: K,
        args: Record<string, unknown> = {},
      ): Promise<Output<K>> {
        const start = performance.now()
        const invoke = () => {
          const timeout = workflow.before(tool, args)
          if (request_id) recordRequestTool(uid, request_id, taskId, tool)
          return client.callTool({ name: tool, arguments: args }, undefined, { timeout, signal })
        }
        let r
        try {
          r = await invoke()
        } catch (error) {
          workflow.remaining()
          if (error instanceof Fault) throw error
          workflow.step('transport', tool, performance.now() - start, { outcome: 'unavailable' })
          // Read operations can be retried once. An uncertain write must never be repeated.
          if (!retryableRead(tool)) throw error
          await new Promise((resolve) => setTimeout(resolve, Math.min(100, workflow.remaining())))
          workflow.remaining()
          r = await invoke()
          workflow.step('transport', tool, performance.now() - start, {
            outcome: r.isError ? 'retry-rejected' : 'recovered',
          })
        }
        workflow.remaining()
        checkToolResult(coreOutput[tool], r)
        const body = r.structuredContent as
          | {
              error?: { message: string; code: string }
              items?: Item[]
              dishes?: Item[]
              excluded?: string[]
              total?: number
              status?: string
              count?: number
            }
          | undefined
        const summary = r.isError
          ? (body?.error?.message ?? 'Check the dish or quantity.')
          : (body?.status ??
            (body?.dishes
              ? body.count + ' matches'
              : (body?.items?.length ?? 0) + ' items · ₹' + body?.total))
        const boundedResult: Record<string, unknown> = r.isError
          ? { error: body?.error ?? { message: summary, code: body?.error?.code ?? 'ERROR' } }
          : {
              ...(body?.status !== undefined ? { status: body.status } : {}),
              ...(body?.count !== undefined ? { count: body.count } : {}),
              ...(body?.total !== undefined ? { total: body.total } : {}),
              ...(body?.dishes ? { dishIds: body.dishes.slice(0, 8).map((d) => d.id) } : {}),
              ...(body?.items
                ? {
                    items: body.items.slice(0, 8).map((i) => ({
                      id: i.id,
                      name: i.name,
                      quantity: 'quantity' in i ? i.quantity : 1,
                      price: i.price,
                    })),
                  }
                : {}),
            }
        const safeArgs = Object.fromEntries(
          Object.entries(redactSecretsAndPII(args)).filter(
            ([key]) =>
              ![
                'confirmation_id',
                'renew_confirmation_id',
                'action_id',
                'token',
                'password',
              ].includes(key),
          ),
        )
        const retrieval: RetrievalTrace | undefined =
          tool === 'search_restaurants' || tool === 'get_menu'
            ? {
                seq: ++retrievalSeq,
                at: Date.now(),
                count: body?.count ?? body?.dishes?.length ?? 0,
                candidates: (body?.dishes ?? []).slice(0, 25).map((dish, rankIndex) => ({
                  rank: rankIndex + 1,
                  id: dish.id,
                  name: dish.name,
                  restaurantId: dish.restaurant_id,
                  price: dish.price,
                  eta: dish.eta,
                  vegType: dish.veg_type,
                  allergens: dish.allergens,
                })),
                exclusions: Array.isArray(body?.excluded)
                  ? body.excluded.filter((entry): entry is string => typeof entry === 'string')
                  : [],
              }
            : undefined
        const trace: Trace = {
          tool,
          summary,
          ms: Math.round(performance.now() - start),
          ok: !r.isError,
          code: body?.error?.code,
          ids: (body?.dishes ?? body?.items)?.slice(0, 8).map((d) => d.id),
          total: body?.total,
          workflowId: workflow.id,
          args: safeArgs,
          result: redactSecretsAndPII(boundedResult),
          ...(retrieval ? { retrieval } : {}),
        }
        workflow.step(workerFor[tool] ?? 'tool', tool, trace.ms, {
          outcome: trace.ok ? 'accepted' : 'rejected',
          error: trace.code,
          candidates: trace.ids?.filter((id) => /^D\d{4}$/.test(id)),
          count: body?.count,
          total: body?.total,
          filterKeys: Object.keys(args).filter((k) =>
            [
              'diet',
              'exclude_allergens',
              'min_price',
              'max_price',
              'min_rating',
              'max_eta',
              'max_prep',
              'sort',
              'city',
              'cuisine',
              'query',
              'restaurant_id',
            ].includes(k),
          ),
          version:
            tool === 'search_restaurants' || tool === 'get_menu' ? datasetVersion() : undefined,
        })
        traces.push(trace)
        send('tool', trace)
        if (r.isError || !body) fail(body?.error?.code ?? 'INVALID', summary)
        return body as Output<K>
      }
      async function execute(): Promise<Omit<Reply, 'trace' | 'model' | 'tokens' | 'intent'>> {
        const { intent, f, ordinal, count, unknown, named, query, mild } = plan
        const ask = (text: string) => ({ kind: 'clarify' as const, text })
        const refuse = (text: string) => ({ kind: 'refuse' as const, text })
        if (preference) {
          const start = performance.now()
          const fact = addMemory(uid, preference, 'chat')
          workflow.step('memory', 'save-explicit-preference', performance.now() - start, {
            outcome: 'saved',
          })
          return { kind: 'results', text: prefText(fact.kind, fact.value) }
        }
        const matches = (a?: { id: string; session: string }) =>
          !!(action_id && a && a.session === session && a.id === hash(action_id))
        const pending = matches(s.approval) ? s.approval : undefined,
          cancelling = matches(s.cancellation) ? s.cancellation?.order : undefined
        delete s.approval
        delete s.cancellation
        async function review(renew_confirmation_id?: string) {
          const { confirmation_id, requires_renewal, expires_at, ...cart } = await call(
            'preview_order',
            { renew_confirmation_id },
          )
          if (cart.total > p.budget)
            fail(
              'BUDGET',
              'The cart exceeds the ₹' +
                p.budget +
                ' limit from this conversation. Reduce the quantity or review your limits.',
            )
          if (cart.items.some((d) => exclusion(d, p, f)))
            fail(
              'RESTRICTED',
              'Your cart conflicts with the exclusions from this conversation. Remove the conflicting dish first.',
            )
          action = confirmation_id
          s.approval = { id: hash(confirmation_id), session, renew: requires_renewal }
          return {
            kind: 'preview' as const,
            cart,
            renew: requires_renewal,
            text: requires_renewal
              ? 'This is above ₹2,000. Approve the higher total of ₹' +
                cart.total +
                ' for a second review?'
              : 'Review your order for ₹' +
                cart.total +
                ' to ' +
                cart.destination +
                '. Confirm this preview within five minutes to place it.',
          }
        }
        if (intent !== 'refuse') {
          if (
            input.relax ||
            (input.perItemPrice !== undefined &&
              limits.perItemPrice !== undefined &&
              input.perItemPrice > limits.perItemPrice) ||
            (/\bnon[ -]?veg/i.test(text) && p.diet !== 'nonveg') ||
            (input.restrictions.budget !== undefined &&
              limits.budget !== undefined &&
              input.restrictions.budget > limits.budget)
          )
            return ask(
              'I kept your stricter limits. Would you like to end this order from the empty cart and set new limits?',
            )
          if (p.unresolved)
            return ask(
              'Ingredient information is insufficient for this restriction. Ordering is paused. Would you like to review your restrictions in the cart?',
            )
          if (plan.unsupportedCity)
            return ask('I can only deliver in your saved city. Which supported city should I use?')
          if (input.dietChange && intent !== 'remove')
            return {
              kind: 'cart',
              cart: await call('view_cart', {}),
              text: 'Your current dietary limits apply to this cart. Remove any conflicting items before checkout.',
            }
          const selectionRequest =
            /\b(?:add|buy|get me|mangao|lao)\b|^(?:please )?order\s+(?!budget\b|limit\b|cap\b|total\b)/i.test(
              text.trim(),
            )
          if (
            (input.restrictions.budget !== undefined || input.perItemPrice !== undefined) &&
            ((intent === 'select' && !selectionRequest && !query) ||
              (/^(?:please )?(?:keep|set|limit|cap|budget|my budget|my order|this order|the order|under|below|at most|no more than|i can spend)\b/i.test(
                text.trim(),
              ) &&
                !/\b(?:add|buy|find|show|recommend|get me|order (?:a|some|me))\b/i.test(text)))
          )
            return {
              kind: 'cart',
              cart: await call('view_cart', {}),
              text: 'Your spending limit applies to this cart.',
            }
          if (
            (p.budget === 0 || p.perItemPrice === 0) &&
            ['select', 'discover', 'combine', 'quantity', 'swap', 'usual'].includes(intent)
          )
            return refuse('Your ₹0 limit is active. No paid items are eligible.')
          if (input.declared && intent === 'clarify')
            return ask('I saved your order restrictions. What would you like to find?')
        }
        if (
          !action_id &&
          !['refuse', 'preview', 'confirm', 'approve_cancel', 'cancel'].includes(intent)
        ) {
          const started = performance.now()
          const answer = planningChat(uid, text, true, writeKey, (write) =>
            workflow.beforePlanning(text, write),
          )
          if (answer) {
            workflow.step('planning', 'resolve-planning-request', performance.now() - started, {
              outcome: answer.kind,
            })
            return answer
          }
        }
        const context =
          !action_id &&
          ['discover', 'clarify', 'compare'].includes(intent) &&
          recommendRequest(text)
        if (context) {
          const started = performance.now()
          const params = {
            ...context,
            cuisine: f.cuisine,
            diet: f.diet,
            exclude_allergens: f.exclude_allergens,
            budget: p.budget || undefined,
            max_eta: f.max_eta,
          }
          workflow.before('get_recommendations', params)
          const recommendations = await recommend(uid, params, signal)
          workflow.remaining()
          if (
            !recommendationOutput.safeParse(recommendations).success ||
            !consistentResult(recommendations)
          )
            fail('INVALID_TOOL_RESULT', 'Could not verify the recommendation.')
          workflow.step('discovery', 'context recommendations', performance.now() - started, {
            candidates: recommendations.picks.map((pick) => pick.dish.id),
          })
          if (!recommendations.picks.length)
            return refuse('No suggestions fit your current preferences and budget.')
          const dishes = recommendations.picks.map((pick) => pick.dish)
          s.choices = dishes
          s.filters = f
          const note =
            recommendations.context.weatherSource === 'unavailable'
              ? ' Live city weather was unavailable.'
              : ''
          return {
            kind: 'results',
            dishes,
            text: recommendations.picks[0].reasons.join(' · ') + note,
          }
        }
        switch (intent) {
          case 'refuse':
            return refuse(
              'I can help with the menu, but I can’t skip your preferences or checkout checks.',
            )
          case 'clarify':
            return ask('What dish or cuisine are you in the mood for?')
          case 'cart': {
            const cart = await call('view_cart')
            return {
              kind: 'cart',
              cart,
              text: cart.items.length
                ? 'Your cart comes to ₹' + cart.total + '.'
                : 'Your cart is empty. Try asking for a dish or cuisine.',
            }
          }
          case 'preview':
            return review()
          case 'confirm': {
            if (action_id && !pending)
              return ask('This preview is no longer active. Would you like a fresh review?')
            if (
              !pending &&
              s.turns.at(-1)?.reply.text.includes('Would you like to review your cart?')
            )
              return review()
            if (
              !pending &&
              s.choices.length &&
              /want me to add it/i.test(s.turns.at(-1)?.reply.text ?? '')
            ) {
              await call('add_to_cart', {
                dish_id: s.choices[0].id,
                max_total: p.budget || undefined,
              })
              return review()
            }
            if (!pending)
              return ask(
                'That preview is unavailable or changed. Would you like to review your cart?',
              )
            if (pending.renew) {
              if (!/^(approve high total|confirm)$/i.test(text.trim()))
                return ask(
                  'Please review the high total again before final confirmation. Would you like a fresh preview?',
                )
              return review(action_id)
            }
            if (normalize(text) === 'approve high total')
              return ask(
                'High-value review is separate from final confirmation. Would you like a fresh preview?',
              )
            if (request_id && action_id) rememberCheckout(uid, session, request_id, action_id)
            const order = await call('place_order', { confirmation_id: action_id })
            s.filters = {}
            s.choices = []
            return {
              kind: 'order',
              order,
              text:
                'Order placed at ' +
                order.items[0].restaurant +
                '. Estimated delivery in ' +
                order.eta +
                ' minutes.',
            }
          }
          case 'approve_cancel': {
            if (!cancelling) return ask('Which order would you like to cancel?')
            const order = await call('cancel_order', { order_id: cancelling })
            return { kind: 'order', order, text: 'Your order has been cancelled.' }
          }
          case 'cancel':
          case 'track': {
            const list = history(uid)
            const current = list.filter(
              (o) => !['CANCELLED', 'REJECTED', 'DELIVERED'].includes(o.status),
            )
            const id = text.match(/[a-f\d-]{36}/i)?.[0] ?? (current[0] ?? list[0])?.order_id
            if (!id) return refuse('You have no orders yet.')
            if (intent === 'cancel' && current.length > 1 && !text.includes(id))
              return ask('Which order ID from your order history should I cancel?')
            const order = await call('track_order', { order_id: id })
            if (intent === 'cancel') {
              if (!['PLACED', 'ACCEPTED'].includes(order.status))
                return refuse('This order can no longer be cancelled.')
              action = random()
              s.cancellation = { id: hash(action), order: id, session }
              return {
                kind: 'cancel',
                order,
                text:
                  'Cancel your ₹' + order.total + ' order from ' + order.items[0].restaurant + '?',
              }
            }
            const slowest = order.items.reduce((a, b) => (a.eta >= b.eta ? a : b))
            const { preparation = 0, delivery = 0 } = order.simulation ?? {}
            const active = !['REJECTED', 'CANCELLED', 'DELIVERED'].includes(order.status)
            const change =
              active && preparation + delivery > 0
                ? ` Simulated delays add ${preparation} minutes for preparation and ${delivery} for delivery. The revised estimate is ${order.eta + preparation + delivery} minutes from checkout.`
                : ''
            const estimate =
              'At checkout, the estimated ' +
              slowest.eta +
              ' minutes included ' +
              slowest.prep_minutes +
              ' for preparation and ' +
              (slowest.eta - slowest.prep_minutes) +
              ' for travel.'
            return {
              kind: 'order',
              order,
              text:
                'Your simulated order is ' +
                order.status.toLowerCase().replaceAll('_', ' ') +
                '. ' +
                estimate +
                change,
            }
          }
          case 'combine': {
            const basket = await call('view_cart')
            if (basket.blocked) return { kind: 'cart', cart: basket, text: basket.blocked }
            const available = p.budget - basket.total
            if (available <= 0) return refuse('Your cart already uses the available budget.')
            const result = await call('search_restaurants', {
              ...f,
              max_price: Math.min(available, f.max_price ?? Infinity),
              restaurant_id: basket.items[0]?.restaurant_id ?? f.restaurant_id,
              limit: 100,
            })
            const started = performance.now()
            const pair = mealPair(
              result.dishes.filter((d) => !exclusion(d, p, f)),
              available,
            )
            workflow.step('cart', 'compare-meal-combinations', performance.now() - started, {
              count: pair?.compared ?? 0,
              total: pair?.total,
            })
            if (!pair)
              return refuse(
                'I could not find two different dishes from one open restaurant within the remaining budget.',
              )
            s.choices = pair.dishes
            s.filters = f
            return {
              kind: 'results',
              dishes: pair.dishes,
              text:
                pair.dishes.map((d) => d.name).join(' and ') +
                ' from ' +
                pair.dishes[0].restaurant +
                ' cost ₹' +
                pair.total +
                ' together. Their estimated delivery is ' +
                pair.eta +
                ' minutes. One portion each. I compared ' +
                pair.compared +
                ' eligible combinations by dish rating, delivery time and price.' +
                (pair.alternative
                  ? ' For ₹' +
                    (pair.total - pair.alternative.total) +
                    ' less, ' +
                    pair.alternative.dishes.map((d) => d.name).join(' and ') +
                    ' from ' +
                    pair.alternative.dishes[0].restaurant +
                    ' cost ₹' +
                    pair.alternative.total +
                    ' with a ' +
                    pair.alternative.eta +
                    ' minute estimate.'
                  : '') +
                ' Choose a dish to add.',
            }
          }
          case 'usual': {
            const previous = memory(uid).receipts.find(
              (c) =>
                (!unknown && !named) ||
                c.items[0].restaurant_id === named?.id ||
                (unknown && normalize(c.items[0].restaurant).includes(unknown)),
            )
            if (!previous)
              return ask('I couldn’t find that in your recent orders. Which dish should I look up?')
            const current = await call('view_cart')
            if (current.items.length)
              return ask('You already have a cart. Would you like to review it first?')
            const [first, ...rest] = previous.items.map((i) => ({
              dish_id: i.id,
              quantity: i.quantity,
            }))
            const eligible = await call('get_menu', {
              ...f,
              restaurant_id: previous.items[0].restaurant_id,
            })
            if (!previous.items.every((i) => eligible.dishes.some((d) => d.id === i.id)))
              return refuse(
                'Some items no longer match your current filters. Your cart is unchanged.',
              )
            await call('add_to_cart', { ...first, also: rest, max_total: p.budget })
            return review()
          }
          case 'quantity':
          case 'remove':
          case 'swap': {
            const cart = await call('view_cart')
            const matches = cart.items.filter((d) =>
              normalize(d.name)
                .split(' ')
                .some((w) => w.length > 2 && normalize(text).includes(w)),
            )
            const old =
              matches.length === 1
                ? matches[0]
                : cart.items.length === 1 &&
                    (intent !== 'remove' ||
                      /^(?:please )?(?:remove|delete|hatao)(?: it| that| this| the item)?$/.test(
                        normalize(text),
                      ))
                  ? cart.items[0]
                  : undefined
            if (!old) {
              if (intent === 'quantity' && !cart.items.length && s.choices[0]) {
                await call('add_to_cart', {
                  dish_id: s.choices[0].id,
                  quantity: count,
                  max_total: p.budget,
                })
                return review()
              }
              return ask(
                cart.items.length
                  ? 'Which dish in your cart should I change?'
                  : 'Which dish should I use?',
              )
            }
            if (intent === 'swap') {
              if (!mild && !/\b(for|with)\b/i.test(text))
                return ask('Which replacement dish would you like?')
              if (!query && !mild) return ask('What would you like instead of ' + old.name + '?')
              const room = Math.floor((p.budget - cart.total + old.subtotal) / old.quantity)
              if (room <= 0) return refuse('No replacement fits the remaining order budget.')
              const next = {
                ...f,
                query,
                restaurant_id: old.restaurant_id,
                max_price: Math.min(f.max_price ?? Infinity, room),
              }
              if (mild) {
                if (old.spice_level === 0)
                  return refuse('That dish is already at spice level zero.')
                next.max_spice = old.spice_level - 1
              }
              const choices = await call('get_menu', next)
              const target = choices.dishes.find(
                (d) => d.id !== old.id && (!query || normalize(d.name).includes(query)),
              )
              if (!target)
                return refuse('No replacement here fits those preferences and the current budget.')
              await call('add_to_cart', {
                dish_id: target.id,
                quantity: old.quantity,
                replace_dish_id: old.id,
                max_total: p.budget,
              })
              s.filters = f
              rememberEpisode(uid, 'dish substituted', target.id, old.name + ' → ' + target.name)
              s.choices = [target]
            } else {
              const updated = await call('add_to_cart', {
                dish_id: old.id,
                quantity: intent === 'remove' ? 0 : count,
                mode: 'set',
                max_total: intent === 'remove' ? undefined : p.budget,
              })
              if (!updated.items.length)
                return { kind: 'cart', cart: updated, text: 'Removed. Your cart is empty.' }
            }
            return review()
          }
        }
        if (unknown) {
          await call('search_restaurants', { query: unknown.slice(0, 100) })
          return ask(
            'I couldn’t find that restaurant in the catalogue. Which other restaurant should I check?',
          )
        }
        if (f.city && f.city !== p.city)
          return ask(
            'Your delivery city is ' + p.city + '. Would you like to change it in your profile?',
          )
        if (!Number.isInteger(count) || count < 1 || count > 100)
          return ask('How many portions would you like, from 1 to 100?')
        const direct = ordinal >= 0 || /^(?:please )?add (?:it|that|this|the top one)/i.test(text)
        const unitLimit = Math.min(f.max_price ?? Infinity, p.budget)
        s.filters = f
        if (!direct && intent === 'select' && !plan.specific)
          return ask('Which dish should I look up?')
        const selections = direct
          ? null
          : await call('search_restaurants', { ...f, max_price: unitLimit, limit: 100 })
        const previous = s.choices[0]
        const eligible = (selections?.dishes ?? s.choices).filter(
          (d) => !exclusion(d, p, f) && d.price <= unitLimit,
        )
        const options = eligible
          .filter(
            (d) =>
              !plan.another ||
              (/restaurant/i.test(text)
                ? d.restaurant_id !== previous?.restaurant_id
                : d.id !== previous?.id),
          )
          .filter((d) => !f.query || normalize(d.name).includes(f.query))
        if (direct && !options[Math.max(ordinal, 0)]) return ask('Which dish should I add?')
        const chosen = options[Math.max(ordinal, 0)]
        if (direct && chosen && chosen.id !== s.choices[Math.max(ordinal, 0)]?.id)
          return ask('That option is no longer eligible. Would you like a fresh search?')
        if (!chosen) {
          s.choices = []
          const clash = f.query?.includes('egg')
            ? 'egg'
            : f.query?.includes('prawn')
              ? 'shellfish'
              : null
          if (clash && p.allergens.includes(clash))
            return refuse(
              'That dish lists ' +
                clash +
                ', which is excluded in your profile. I haven’t added it.',
            )
          if (count > 1) {
            const alternatives = await call('search_restaurants', {
              ...f,
              query: undefined,
              cuisine: undefined,
              sort: 'price',
              limit: 3,
            })
            const min = alternatives.dishes[0]?.price
            if (min && min * count > p.budget)
              return ask(
                'No matching option was found. Even the cheapest available alternative for ' +
                  count +
                  ' portions exceeds ₹' +
                  p.budget +
                  '. Orders above ₹2,000 also need a second approval. Would you like fewer portions?',
              )
          }
          return refuse(
            'No matching dish is available in ' +
              p.city +
              ' with your current filters. ' +
              (selections?.excluded.slice(0, 2).join(' ') || 'Try another dish or cuisine.'),
          )
        }
        const unique = options.filter(
          (d, i) => options.findIndex((x) => x.name.split(' (')[0] === d.name.split(' (')[0]) === i,
        )
        const choices = (unique.length >= 3 ? unique : options).slice(0, 4)
        if (!direct) s.choices = choices
        if (intent === 'select') {
          if (chosen.price * count > p.budget)
            return ask(
              'That comes to ₹' +
                chosen.price * count +
                ', above your ₹' +
                p.budget +
                ' limit. Would you like fewer portions?',
            )
          await call('add_to_cart', { dish_id: chosen.id, quantity: count, max_total: p.budget })
          return review()
        }
        if (named && !plan.another) {
          const menu = await call('get_menu', { ...f, restaurant_id: named.id })
          s.choices = menu.dishes.slice(0, 4)
        }
        const restaurants = selections?.restaurants.slice(0, 4)
        return {
          kind: 'results',
          dishes: s.choices,
          restaurants: intent === 'compare' ? restaurants : undefined,
          text:
            intent === 'compare'
              ? 'Compare these restaurants by rating and fastest matching delivery.'
              : 'My pick is ' +
                chosen.name +
                ' from ' +
                chosen.restaurant +
                ' for ₹' +
                chosen.price +
                ' (about ' +
                chosen.eta +
                ' min). Want me to add it?',
        }
      }
      try {
        let output: Awaited<ReturnType<typeof execute>>
        let failure: string | undefined
        try {
          output = await execute()
        } catch (e) {
          failure = e instanceof Fault ? e.code : 'ERROR'
          workflow.step('supervisor', 'execution-error', 0, { error: failure })
          output = {
            kind: 'error',
            text:
              e instanceof Fault
                ? e.message
                : 'I couldn’t finish that step. Check your cart before retrying.',
          }
        }
        const legacyEvidence =
          effective(uid).allergens.length &&
          (output.dishes?.some((d) => d.foodEvidence?.state === 'menu_only') ||
            output.cart?.items.some((d) => d.foodEvidence?.state === 'menu_only'))
        const reply: Reply = {
          ...output,
          text:
            output.text +
            (legacyEvidence
              ? ' Menu declarations only. Ingredients and kitchen cross-contact are unverified.'
              : ''),
          trace: traces,
          model: plan.model,
          tokens: plan.tokens,
          intent: plan.intent,
        }
        return {
          reply,
          failure,
          action,
          evidence: () => evaluationEvidence(workflow.id, plan, input.restrictions, p),
        }
      } finally {
        await client.close()
      }
    }
    let reply: Reply
    let action: string | undefined
    let failure: string | undefined
    const graph = !action_id ? createTaskGraph(text) : null
    if (graph && 'issue' in graph) {
      reply = {
        kind: 'clarify',
        text: graph.issue!,
        trace: [],
        model: 'local',
        tokens: null,
        intent: 'mixed',
      }
    } else if (graph) {
      if (request_id) createRequestTasks(uid, request_id, graph.tasks)
      // Apply every express restriction first so a later clause cannot authorize an earlier write.
      for (const limits of graph.explicit) {
        if (limits.declared) tighten(uid, limits.restrictions)
      }
      if (request_id) recordAgentRecoveryPolicy(uid, request_id)
      const operations = new Map<
        number,
        Promise<{ reply: Reply; action?: string; failure?: string }>
      >()
      const statuses = new Map<number, string>()
      for (const task of graph.tasks) {
        operations.set(
          task.id,
          (async () => {
            const prerequisite = task.dependsOn ? await operations.get(task.dependsOn) : undefined
            const skipped =
              prerequisite && ['error', 'clarify', 'refuse'].includes(prerequisite.reply.kind)
            const start = performance.now()
            let value: { reply: Reply; action?: string; failure?: string }
            try {
              workflow.remaining()
              if (!skipped && request_id) recordRequestTask(uid, request_id, task.id, 'running')
              if (skipped) {
                value = {
                  reply: {
                    kind: 'clarify',
                    text: 'Skipped a dependent task until the preceding request is resolved.',
                    trace: [],
                    model: 'local',
                    tokens: null,
                    intent: 'skipped',
                  },
                }
              } else if (task.specialist !== 'conversation') {
                const write = task.specialist === 'planning-write'
                const key =
                  write && request_id ? agentTaskWriteKey(uid, request_id, task.id) : undefined
                workflow.beforePlanning(task.text, write)
                const result = planningChat(uid, task.text, write, key)
                if (!result) fail('PLAN_CONFLICT', 'Choose a spending or planning view.')
                value = {
                  reply: { ...result, trace: [], model: 'local', tokens: null, intent: 'planning' },
                }
              } else value = await makeReply(task.text, undefined, true, undefined, task.id)
            } catch (error) {
              value = {
                reply: {
                  kind: 'error',
                  text: error instanceof Fault ? error.message : 'Could not finish this task.',
                  trace: [],
                  model: 'local',
                  tokens: null,
                  intent: 'task-error',
                },
                failure: error instanceof Fault ? error.code : 'ERROR',
              }
            }
            const status = skipped ? 'skipped' : value.reply.kind
            // Preserve running versus unstarted when the client or deadline
            // interrupts a handoff. A running write must be reconciled by receipt.
            const interrupted =
              signal.aborted || value.failure === 'CANCELLED' || value.failure === 'DEADLINE'
            if (request_id && !interrupted)
              recordRequestTask(uid, request_id, task.id, status, value.reply)
            statuses.set(task.id, status)
            workflow.step(
              'supervisor',
              'Task ' + task.id + ' · ' + task.specialist,
              performance.now() - start,
              {
                outcome: status,
                error: value.failure,
              },
            )
            return value
          })(),
        )
      }
      const results = await Promise.all(operations.values())
      const output = results.map((item) => item.reply)
      const consent = results.filter((item) => !!item.action).at(-1)
      action =
        consent?.action && s.approval?.id === hash(consent.action) ? consent.action : undefined
      const current = output.at(-1)!
      const cart = output.findLast((item) => item.cart)?.cart
      failure = results.find((item) => item.failure)?.failure
      reply = {
        ...current,
        kind: action ? 'preview' : current.kind === 'preview' ? 'cart' : current.kind,
        renew: action ? consent?.reply.renew : undefined,
        cart,
        dishes: output.findLast((item) => item.dishes?.length)?.dishes,
        planningTabs: [
          ...new Set(output.flatMap((item) => (item.planningTab ? [item.planningTab] : []))),
        ],
        text: output.map((item) => item.text).join(' '),
        trace: output.flatMap((item) => item.trace),
        intent: 'mixed',
        model: 'local',
        tokens: null,
        tasks: graph.tasks.map(({ id, specialist, dependsOn }) => ({
          id,
          specialist,
          dependsOn,
          status: statuses.get(id)!,
        })),
      }
      workflow.route('mixed')
    } else {
      const planningRead = !action_id && correctedPlanningRead(text)
      const canonical = canonicalClause(text)
      const single =
        planningRead ||
        (!action_id && planCreationPattern.test(canonical) ? canonical : undefined) ||
        (!action_id &&
        [
          'View cart',
          'Add the first one',
          'Add the second one',
          'Add the third one',
          'Add the fourth one',
        ].includes(canonical)
          ? canonical
          : text)
      const planWrite = !!request_id && !action_id && planCreationPattern.test(canonical)
      if (request_id) {
        createRequestTasks(uid, request_id, [
          {
            id: 1,
            text: planWrite ? canonical : planningRead || text,
            specialist: planWrite
              ? 'planning-write'
              : planningRead
                ? 'planning-read'
                : 'conversation',
          },
        ])
        recordAgentRecoveryPolicy(uid, request_id!)
        recordRequestTask(uid, request_id!, 1, 'running')
      }
      const writeKey = planWrite ? agentTaskWriteKey(uid, request_id!, 1) : undefined
      const result = await makeReply(single, action_id, false, writeKey)
      if (request_id) recordRequestTask(uid, request_id, 1, result.reply.kind, result.reply)
      reply = result.reply
      action = result.action
      failure = result.failure
      if (req.get('X-Genie-Evaluation') === '1') send('evaluation', result.evidence())
    }
    workflow.remaining()
    workflow.step('result', 'commerce-outcome', 0, {
      outcome: reply.kind,
      total: reply.order?.total ?? reply.cart?.total,
      receipt: reply.order?.order_id,
      lineCount: reply.cart?.items.length,
    })
    reply.flow_id = workflow.id
    s.turns = [...s.turns.slice(-11), { input: text, reply }]
    const persistStart = performance.now()
    tx(() => {
      run('INSERT OR REPLACE INTO dialogue VALUES(?,?)', uid, JSON.stringify(s))
      if (request_id) finishAgentRequest(uid, request_id, reply)
    })
    workflow.step('database', 'save-dialogue', performance.now() - persistStart)
    workflow.finish(reply.kind, failure)
    // Stream the final synthesis with the same transport used by single-intent replies.
    for (const delta of reply.text.match(/\S+\s*/g) ?? []) {
      send('delta', delta)
      await new Promise((resolve) => setTimeout(resolve, 8))
    }
    send('reply', { ...reply, action_id: action })
  } catch (e) {
    if (request_id) interruptAgentRequest(uid, request_id)
    workflow.finish('error', e instanceof Fault ? e.code : 'ERROR')
    send('error', errorResult(e))
  } finally {
    res.off('close', disconnect)
    active.delete(uid)
    res.end()
  }
}
