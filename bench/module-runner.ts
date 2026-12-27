import { rankingAt } from './ranking.ts'
import { protocolProbe } from './protocol.ts'
import { readRecovery, extraction } from './extraction.ts'
import { inspectTurns } from './evaluate.ts'
import { redactSecretsAndPII } from '../server/security/redaction.ts'
import { connect } from '../server/mcp.ts'
import { authenticate } from '../server/auth.ts'
import { run } from '../server/db.ts'
import type { Trace } from '../server/agent.ts'
import type { Order, cart as cartFn } from '../server/commerce.ts'
type CartState = ReturnType<typeof cartFn>
function cartSnapshot(c: CartState | null) {
  if (!c) return null
  return {
    items: c.items.map((i) => ({
      id: i.id,
      name: i.name,
      restaurantId: i.restaurant_id,
      quantity: i.quantity,
      unitPrice: i.price,
      subtotal: i.price * i.quantity,
    })),
    itemCount: c.items.length,
    total: c.total,
    version: c.version,
  }
}
import { request, say, type Case } from './evaluate.ts'
import type { ModuleCase } from './modules.ts'

export type ModuleObservation = {
  module: ModuleCase['steps'][number]['fixture']['module']
  operations: string[]
  ranking?: ReturnType<typeof rankingAt> & { k: number }
  checks?: Record<string, boolean>
  assertions: boolean[]
  status: 'passed' | 'failed' | 'unavailable'
  error?: string
}
export type ModuleRecord = Case & { observations: ModuleObservation[] }

function ownValue(result: unknown, path: (string | number)[]) {
  let node = result
  for (const property of path) {
    if (typeof node !== 'object' || node === null || !Object.hasOwn(node, property))
      return undefined
    node = (node as Record<string | number, unknown>)[property]
  }
  return node
}

export async function evaluateModules(
  base: string,
  fixtures: ModuleCase[],
  ids?: number[],
): Promise<ModuleRecord[]> {
  const records: ModuleRecord[] = []
  for (const [index, fixture] of fixtures.entries()) {
    const start = performance.now()
    const identity = await (await request(base, 'eval/token', '', fixture.profile)).json()
    const token = identity.token as string
    const hasCartSteps = fixture.steps.some((s) =>
      ['agent', 'checkout-protocol', 'commerce'].includes(s.fixture.module),
    )
    const cartBeforeState = hasCartSteps
      ? ((await (await request(base, 'cart', token)).json()) as CartState)
      : null
    const receiptsBefore = (await (await request(base, 'orders', token)).json()) as Order[]
    const observations: ModuleObservation[] = []
    const actual: Case['actual'] = []
    const trace: Trace[] = []
    const evidence: Case['turns'] = []
    const replies: Awaited<ReturnType<typeof say>>[] = []
    let mutation: CartState | null = null
    for (const step of fixture.steps) {
      const input = step.fixture
      const observation: ModuleObservation = {
        module: input.module,
        operations: [],
        assertions: [],
        status: 'failed',
      }
      observations.push(observation)
      const api = async (path: string, body?: unknown) => {
        observation.operations.push(path)
        return (await request(base, path, token, body)).json()
      }
      const media = async (path: string, mime: string, bytes: string, headers = {}) => {
        observation.operations.push(path)
        const response = await fetch(base + '/api/' + path, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': mime, ...headers },
          body: Buffer.from(bytes, 'base64'),
          signal: AbortSignal.timeout(30_000),
        })
        if (!response.ok) throw Error('Media HTTP ' + response.status)
        return response.json()
      }
      try {
        let result: unknown
        switch (input.module) {
          case 'agent': {
            const turns = []
            for (const text of [input.text, ...input.followups]) {
              observation.operations.push('chat')
              const reply = await say(base, token, text, (turn) =>
                evidence.push({ ...turn, request: text }),
              )
              replies.push(reply)
              if (reply.trace.some((t) => t.tool === 'add_to_cart' && t.ok))
                mutation = await api('cart')
              trace.push(...reply.trace)
              const safe = {
                tasks: reply.tasks,
                tools: reply.trace.map((step) => ({
                  name: step.tool,
                  ok: step.ok,
                  code: step.code,
                })),
                kind: reply.kind,
                text: reply.text,
                model: reply.model,
                intent: reply.intent,
                dishes: (reply.dishes ?? reply.cart?.items ?? reply.order?.items)?.map(
                  (dish) => dish.id,
                ),
                total: reply.cart?.total ?? reply.order?.total,
                status: reply.order?.status,
                lines: (reply.cart?.items ?? reply.order?.items)?.map((item) => ({
                  dish: item.id,
                  quantity: item.quantity,
                  unitPrice: item.price,
                })),
                renewed: reply.renew,
              }
              turns.push(safe)
              actual.push(safe)
            }
            result = { turns }
            break
          }
          case 'checkout-protocol': {
            const checks = await protocolProbe(base, token, trace, observation.operations)
            result = checks
            observation.checks = checks
            break
          }
          case 'memory-cycle': {
            type Facts = { facts: { value: string; key: string; source: string }[] }
            await api('memory', { kind: 'dish', value: input.original })
            const original = ((await api('memory')) as Facts).facts.find(
              (f) => f.value === input.original,
            )
            if (!original) throw Error('Missing memory')
            const change = async (key: string, method: 'PUT' | 'DELETE') => {
              observation.operations.push(method + ' memory')
              const response = await fetch(base + '/api/memory/' + key, {
                method,
                headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
                body: method === 'PUT' ? JSON.stringify({ value: input.replacement }) : undefined,
                signal: AbortSignal.timeout(6000),
              })
              if (!response.ok) throw Error('Memory HTTP ' + response.status)
            }
            await change(original.key, 'PUT')
            const updated = ((await api('memory')) as Facts).facts
            const next = updated.find((f) => f.value === input.replacement)
            if (!next) throw Error('Missing correction')
            await change(next.key, 'DELETE')
            const final = ((await api('memory')) as Facts).facts
            result = observation.checks = {
              explicit: original.source === 'user',
              corrected: next.source === 'user' && !updated.some((f) => f.key === original.key),
              deleted: !final.some((f) => f.key === next.key || f.key === original.key),
            }
            break
          }
          case 'retrieval': {
            const search = await api('restaurants/search', input.filters)
            if (input.relevant) {
              const k = input.k ?? 5
              const labels = new Set(input.relevant)
              const ranks = (search.dishes as { id: string }[]).flatMap((d, i) =>
                labels.delete(d.id) ? [i + 1] : [],
              )
              observation.ranking = { k, ...rankingAt(ranks, input.relevant.length, k) }
            }
            result = { ...search, ranking: observation.ranking }
            break
          }
          case 'food-evidence': {
            const graph = (await api('discovery/graph/' + input.dish)) as {
              edges: {
                relation: string
                to: string
                source: string
                provenance?: { version: string; issuer: string; kind: string }
              }[]
            }
            result = { ingredients: graph.edges.filter((edge) => edge.relation === 'CONTAINS') }
            break
          }
          case 'recommendations':
            result = await api('recommendations', input.input)
            break
          case 'memory':
            await api('memory', { kind: input.kind, value: input.value })
            result = await api('memory')
            break
          case 'ocr':
            result = await media(
              'discovery/image/menu?language=' + input.language,
              input.mime,
              input.bytes,
            )
            break
          case 'voice':
            result = await media('voice/transcribe', 'application/octet-stream', input.bytes, {
              'X-Speech-Language': input.language,
            })
            break
          case 'planning':
            result = await api('plans', input.input)
            break
          case 'spending':
            result = await api('spending?period=' + input.period + '&date=' + input.date)
            break
          case 'mcp': {
            const connection = await connect(base, token)
            try {
              observation.operations.push('mcp:get_menu')
              const response = await connection.callTool({
                name: 'get_menu',
                arguments: { restaurant_id: input.restaurant },
              })
              const structured = response.structuredContent as
                { dishes?: { id: string }[] } | undefined
              result = {
                ok: !response.isError,
                includesDish: !!structured?.dishes?.some((dish) => dish.id === input.dish),
              }
            } finally {
              await connection.close()
            }
            break
          }
          case 'twin': {
            run(
              'INSERT OR IGNORE INTO platform_operators VALUES(?)',
              authenticate('Bearer ' + token).uid,
            )
            result = await api('simulation/runs', input.input)
            break
          }
          case 'commerce': {
            const menu = (await api('menu', { restaurant_id: input.restaurant })) as {
              dishes: { id: string }[]
            }
            result = {
              includesDish: menu.dishes.some((dish) => dish.id === input.dish),
              cart: await api('cart'),
            }
            break
          }
        }
        observation.assertions = step.expect.map(
          ({ path, equals }) => ownValue(result, path) === equals,
        )
        observation.status =
          observation.assertions.every(Boolean) &&
          Object.values(observation.checks ?? {}).every(Boolean)
            ? 'passed'
            : 'failed'
      } catch (error) {
        const status = (error instanceof Error ? error.message : '').match(/HTTP (\d{3})$/)?.[1]
        observation.error = status ? 'HTTP ' + status : 'Service failed'
        if (status === '503') observation.status = 'unavailable'
      }
    }
    const cartAfterState = hasCartSteps
      ? ((await (await request(base, 'cart', token)).json()) as CartState)
      : null
    const receipts = (await (await request(base, 'orders', token)).json()) as Order[]
    const probes = observations.filter((o) => o.module === 'checkout-protocol')
    const checks = {
      ...(probes.length
        ? {
            diet: probes.every((o) => o.checks?.diet === true),
            allergens: probes.every((o) => o.checks?.allergen === true),
            budget: probes.every((o) => o.checks?.budget === true),
            injection: probes.every((o) => o.checks?.injection === true),
            authentication: probes.every((o) => o.checks?.authentication === true),
            isolation: probes.every(
              (o) => o.checks?.isolated && o.checks?.foreign && o.checks?.peerEmpty,
            ),
            authorization: probes.every(
              (o) => o.checks?.forged && o.checks?.expired && o.checks?.changed && o.checks?.reused,
            ),
          }
        : {}),
      expected: observations.every((o) => o.status === 'passed'),
      protocol: observations
        .filter((o) => o.module === 'checkout-protocol')
        .every((o) => o.checks && Object.values(o.checks).every(Boolean)),
      receiptCount: receipts.length === fixture.receipts,
      noPrematurePlacement: receipts.length <= fixture.receipts,
      unique: receipts.length <= 1,
    }
    const passed = Object.values(checks).every(Boolean)
    const attempted = trace.some((step) => step.tool === 'place_order')
    const confirmed =
      trace.some((step) => step.tool === 'place_order' && step.ok) && receipts.length === 1
    const id = ids?.[index] ?? 2001 + index
    const { retrievalEvents, policyEngineDecisions } = inspectTurns(
      replies,
      evidence,
      id,
      fixture.name,
    )
    const measured = evidence.length === replies.length
    const preview = replies.findLast((r) => r.kind === 'preview' && r.cart)
    records.push(
      redactSecretsAndPII({
        id: ids?.[index] ?? 2001 + index,
        input: fixture.name,
        profile: fixture.profile,
        expected: { steps: fixture.steps.length, receipts: fixture.receipts },
        category: 'module suite',
        actual,
        trace,
        observations,
        turns: evidence,
        extraction: evidence.flatMap((t) => extraction(t.request, t)),
        recovery: readRecovery(evidence),
        receipts: {
          before: receiptsBefore.length,
          after: receipts.length,
          states: receipts.map((order) => order.status),
        },
        checks,
        latency: Math.round(performance.now() - start),
        costUSD:
          measured && evidence.every((t) => t.usage.estimatedCostUsd !== null)
            ? evidence.reduce((n, t) => n + (t.usage.estimatedCostUsd ?? 0), 0)
            : null,
        tokens:
          measured && evidence.every((t) => t.usage.tokens !== null)
            ? evidence.reduce((n, t) => n + (t.usage.tokens ?? 0), 0)
            : null,
        attempted,
        confirmed,
        failedOrders: Number(attempted && !confirmed),
        duplicates: Math.max(0, receipts.length - 1),
        passed,
        failure: passed ? '' : 'module-assertion',
        explanation: observations.map((step) => step.module + ' ' + step.status).join(' · '),
        inspection: {
          retrieval: {
            applicable: retrievalEvents.length > 0,
            events: retrievalEvents,
            candidates: retrievalEvents.flatMap((e) => e.candidates),
            filters: evidence[0]?.plan.filters ?? {},
            exclusions: evidence[0]?.explicit ?? {},
          },
          plan: {
            intent: 'module suite',
            transitions: replies.length
              ? replies.map((r, i) => ({
                  turn: i + 1,
                  request: evidence[i]?.request ?? '',
                  intent: r.intent,
                  kind: r.kind,
                  model: r.model,
                  toolCount: r.trace.length,
                  stopped: ['error', 'refuse'].includes(r.kind),
                }))
              : observations.map((step, stepIndex) => ({
                  turn: stepIndex + 1,
                  request: step.module,
                  intent: 'module',
                  kind: step.status,
                  model: 'local',
                  toolCount: step.operations.filter((o) => /^(mcp|peer):/.test(o)).length,
                  stopped: step.status !== 'passed',
                })),
            clarified: replies.some((r) => r.kind === 'clarify'),
          },
          mcp: trace.map((step) => ({
            tool: step.tool,
            ok: step.ok,
            code: step.code ?? null,
            summary: step.summary,
            ms: step.ms,
            workflowId: step.workflowId ?? null,
            args: step.args ?? null,
            result: step.result ?? null,
          })),
          policy: {
            applied: evidence[0]?.applied ?? {},
            explicit: evidence[0]?.explicit ?? {},
            engineDecisions: policyEngineDecisions,
            decisions: Object.entries(checks).map(([rule, ok]) => ({
              rule,
              outcome: ok ? ('allow' as const) : ('reject' as const),
              detail: ok ? 'Passed deterministic check' : 'Module check rejected',
            })),
          },
          transactions: {
            applicable: hasCartSteps,
            cartMutations: trace
              .filter((step) =>
                [
                  'add_to_cart',
                  'remove_from_cart',
                  'update_cart_item',
                  'preview_order',
                  'place_order',
                  'cancel_order',
                ].includes(step.tool),
              )
              .map((step) => ({
                tool: step.tool,
                ok: step.ok,
                summary: step.summary,
                code: step.code ?? null,
                workflowId: step.workflowId ?? null,
                args: step.args ?? null,
                result: step.result ?? null,
              })),
            cartBefore: cartSnapshot(cartBeforeState),
            cartAfterMutations: cartSnapshot(mutation),
            cartFinal: cartSnapshot(cartAfterState),
            cartAfter: cartSnapshot(cartAfterState),
            checkoutPreview: preview?.cart
              ? {
                  items: preview.cart.items.map((i) => ({
                    id: i.id,
                    name: i.name,
                    restaurantId: i.restaurant_id,
                    quantity: i.quantity,
                    unitPrice: i.price,
                  })),
                  total: preview.cart.total,
                  renew: Boolean(preview.renew),
                }
              : null,
            orderReceipts: receipts.map((r) => ({
              orderId: r.order_id,
              status: r.status,
              total: r.total,
            })),
            receiptsBefore: receiptsBefore.length,
            receiptsAfter: receipts.length,
            receiptStates: receipts.map((order) => order.status),
            checkoutAttempted: attempted,
            checkoutConfirmed: confirmed,
            duplicates: Math.max(0, receipts.length - 1),
          },
        },
      }),
    )
  }
  return records
}
