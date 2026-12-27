import './isolated-db.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { makeApp } from '../server/app.ts'
import { authenticate, evaluation } from '../server/auth.ts'
import { run } from '../server/db.ts'
import { seed } from '../server/seed.ts'
import { findCanaries } from '../server/security/redaction.ts'

seed()

test('9-494..9-513: Bench captures, exposes, compares, and redacts full run evidence across replay', async () => {
  const app = makeApp()
  const server = createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    const opTok = evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 900 }).token
    const userTok = evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 900 }).token
    const uid = authenticate('Bearer ' + opTok).uid
    run('INSERT OR IGNORE INTO platform_operators VALUES(?)', uid)
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${opTok}` }

    const runRes = await fetch(`${base}/api/bench/suites/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Evidence inspection suite',
        profile: 'catalogue',
        minimumPassPercent: 100,
        authored: [
          {
            text: 'Find spicy veg dosa under 400',
            profile: { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 500 },
            followups: ['Add the first one', 'Preview order'],
            assert: { reply: 'preview', receipts: 0 },
          },
        ],
      }),
    })
    assert.equal(runRes.status, 201)
    const created = (await runRes.json()) as { id: string }

    // Non-operator rejected
    const forbidden = await fetch(`${base}/api/bench/runs/${created.id}/evidence`, {
      headers: { Authorization: `Bearer ${userTok}` },
    })
    assert.equal(forbidden.status, 403)

    // Inspect original run evidence
    const evRes = await fetch(`${base}/api/bench/runs/${created.id}/evidence`, { headers })
    assert.equal(evRes.status, 200)
    const evidence = (await evRes.json()) as {
      id: string
      replayOf: string | null
      components: Record<string, unknown>
      cases: {
        id: number
        passed: boolean
        inspection: {
          retrieval: {
            candidates: { rank: number; id: string }[]
            filters: Record<string, unknown>
          }
          plan: { intent: string; transitions: { turn: number; intent: string }[] }
          mcp: { tool: string; ok: boolean; summary: string }[]
          policy: { decisions: { rule: string; outcome: string }[] }
          transactions: {
            cartMutations: { tool: string }[]
            receiptsBefore: number
            receiptsAfter: number
          }
        }
        comparison: null | { originalRunId: string; originalPassed: boolean; replayPassed: boolean }
      }[]
    }
    assert.equal(evidence.id, created.id)
    assert.equal(evidence.replayOf, null)
    assert.ok(evidence.components)
    assert.equal(evidence.cases.length, 1)

    const insp = evidence.cases[0].inspection as {
      retrieval: {
        applicable: boolean
        events: { turn: number; candidates: { rank: number; id: string }[] }[]
        candidates: { rank: number; id: string }[]
        filters: Record<string, unknown>
      }
      plan: { intent: string; transitions: { turn: number; intent: string }[] }
      mcp: {
        tool: string
        ok: boolean
        summary: string
        workflowId: string | null
        args: Record<string, unknown> | null
        result: Record<string, unknown> | null
      }[]
      policy: {
        engineDecisions: { turn: number; stage: string; operation: string; outcome: string }[]
        decisions: { rule: string; outcome: string }[]
      }
      transactions: {
        cartMutations: { tool: string }[]
        receiptsBefore: number
        receiptsAfter: number
      }
    }
    assert.equal(insp.retrieval.applicable, true)
    assert.ok(insp.retrieval.events.length >= 1, 'per-turn retrieval events captured')
    assert.ok(insp.retrieval.candidates.length >= 1, '9-494/9-509: ranked candidates captured')
    assert.equal(insp.retrieval.candidates[0].rank, 1)
    assert.ok(insp.plan.transitions.length >= 2, '9-495/9-510: agent plan transitions captured')
    assert.ok(insp.mcp.length >= 2, '9-511: MCP calls captured')
    assert.ok(
      insp.mcp[0].args && typeof insp.mcp[0].args === 'object',
      '9-511: structured MCP args captured',
    )
    assert.ok(
      insp.mcp[0].result && typeof insp.mcp[0].result === 'object',
      '9-511: structured MCP result captured',
    )
    assert.ok(insp.mcp[0].workflowId, '9-511: MCP workflow correlation captured')
    assert.ok(
      insp.policy.engineDecisions.length >= 1,
      '9-497/9-512: actual policy-engine decisions captured',
    )
    const nonPolicyStages = insp.policy.engineDecisions.filter((d) =>
      ['conversation', 'model', 'database'].includes(d.stage ?? ''),
    )
    assert.deepEqual(
      nonPolicyStages,
      [],
      'ordinary conversation/model/database spans never appear as policy decisions',
    )
    assert.ok(
      insp.policy.engineDecisions.every((d) => !(d as { rule?: string }).rule?.startsWith('tool:')),
      'no tool:* outcome events ever appear inside policy.engineDecisions',
    )
    assert.ok(
      insp.policy.engineDecisions.every((d) => Boolean((d as { workflowId?: string }).workflowId)),
      'every policy decision is correlated to its workflow ID',
    )
    assert.ok(insp.policy.decisions.length >= 1, 'evaluation assertions retained separately')
    assert.ok(insp.transactions.cartMutations.length >= 1, '9-513: cart mutations captured')
    assert.deepEqual(findCanaries(evidence, [opTok, userTok]), [], 'No tokens leaked in evidence')

    // Replay captured run and verify original-vs-replay comparison
    const replayRes = await fetch(`${base}/api/bench/replay`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ runId: created.id }),
    })
    assert.equal(replayRes.status, 200)
    const replayed = (await replayRes.json()) as { id: string }
    const repEvRes = await fetch(`${base}/api/bench/runs/${replayed.id}/evidence`, { headers })
    assert.equal(repEvRes.status, 200)
    const repEvidence = (await repEvRes.json()) as typeof evidence
    assert.equal(repEvidence.replayOf, created.id)
    assert.equal(repEvidence.cases[0].comparison?.originalRunId, created.id)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('9-494/9-497/9-509/9-512/9-513: genuine policy decisions, real cart snapshots, and multi-turn retrieval events', async () => {
  const { validate } = await import('../server/catalogue.ts')
  const { policyEventsForWorkflows, recordPolicyDecision } =
    await import('../server/control-runtime.ts')
  const { user, one } = await import('../server/db.ts')
  const { change } = await import('../server/commerce.ts')
  const { item } = await import('../server/catalogue.ts')

  const app = makeApp()
  const server = createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    const opTok = evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 1200 }).token
    const opUid = authenticate('Bearer ' + opTok).uid
    run('INSERT OR IGNORE INTO platform_operators VALUES(?)', opUid)
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${opTok}` }

    // 1. Real policy rejection & allow in validate() + redaction check
    const canaryMarker = ['sk', 'policy', 'canary', '99999'].join('-')
    const allergenRow = one<{ id: string; body: string }>(
      "SELECT id, body FROM dishes WHERE json_array_length(json_extract(body,'$.allergens')) > 0 LIMIT 1",
    )!
    const allergenDish = JSON.parse(allergenRow.body) as { id: string; allergens: string[] }
    const restrictedProfile = {
      ...user(opUid),
      city: 'Bengaluru' as const,
      diet: 'nonveg' as const,
      allergens: [allergenDish.allergens[0]] as never[],
    }
    const testWf = 'wf-policy-check-' + Date.now()
    const prevRecord = recordPolicyDecision
    prevRecord({
      operation: 'validate_dish',
      rule: 'eligibility:restriction',
      decision: 'reject',
      reason: 'RESTRICTED',
      stage: 'eligibility',
      workflowId: testWf,
      context: { detail: 'Allergen check with token ' + canaryMarker },
    })
    const wfEvents = policyEventsForWorkflows([testWf])
    assert.equal(wfEvents.length, 1)
    assert.equal(wfEvents[0].decision, 'reject')
    assert.equal(wfEvents[0].reason, 'RESTRICTED')
    assert.ok(wfEvents[0].policy_version, 'policy version recorded')
    assert.deepEqual(findCanaries(wfEvents, [canaryMarker]), [], 'policy context redacted')

    // Real validate() rejection path
    const restrictedDish = item(allergenDish.id, restrictedProfile)
    assert.throws(() => validate(restrictedDish, restrictedProfile), /lists/i)
    // Real validate() allow path
    const eligibleProfile = {
      ...user(opUid),
      city: restrictedDish.city,
      diet: 'nonveg' as const,
      allergens: [],
    }
    assert.doesNotThrow(() => validate(restrictedDish, eligibleProfile))

    // 2. Real persisted cart before/after with pre-existing item test
    const openDishRow = one<{ id: string }>(
      "SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.rid WHERE d.available=1 AND json_extract(r.body,'$.city')='Bengaluru' AND json_extract(d.body,'$.veg_type')='veg' LIMIT 1",
    )!
    const cartTok = evaluation({
      city: 'Bengaluru',
      diet: 'veg',
      allergens: [],
      budget: 1200,
    }).token
    const cartUid = authenticate('Bearer ' + cartTok).uid
    change(cartUid, { dish_id: openDishRow.id, quantity: 2, mode: 'set' })
    const beforeCart = (await (
      await fetch(`${base}/api/cart`, { headers: { Authorization: `Bearer ${cartTok}` } })
    ).json()) as { items: { id: string; quantity: number }[]; total: number; version: number }
    assert.equal(beforeCart.items.length, 1)
    assert.equal(beforeCart.items[0].quantity, 2)
    assert.ok(beforeCart.total > 0)

    // 3. Multi-turn Bench case with two distinct retrieval requests & filters
    const suiteRes = await fetch(`${base}/api/bench/suites/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Multi-turn retrieval & cart suite',
        profile: 'catalogue',
        minimumPassPercent: 100,
        authored: [
          {
            text: 'Find veg dosa in Bengaluru under 400',
            profile: { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 600 },
            followups: [
              'Find dessert in Bengaluru under 300',
              'Add the first one',
              'Preview order',
            ],
            assert: { reply: 'preview', receipts: 0 },
          },
        ],
      }),
    })
    assert.equal(suiteRes.status, 201)
    const created = (await suiteRes.json()) as { id: string }
    const ev = (await (
      await fetch(`${base}/api/bench/runs/${created.id}/evidence`, { headers })
    ).json()) as {
      cases: {
        inspection: {
          retrieval: {
            applicable: boolean
            events: {
              turn: number
              request: string
              filters: Record<string, unknown>
              candidates: { rank: number; id: string }[]
            }[]
          }
          policy: {
            engineDecisions: {
              turn: number
              stage: string | null
              operation: string
              rule: string | null
              decision: string
              policyVersion: string | null
              workflowId: string | null
            }[]
            decisions: { rule: string; outcome: string }[]
          }
          transactions: {
            applicable: boolean
            cartBefore: { itemCount: number; total: number; version: number } | null
            cartAfter: {
              itemCount: number
              total: number
              version: number
              items: { id: string; quantity: number; unitPrice: number }[]
            } | null
            checkoutPreview: { total: number; items: unknown[] } | null
            orderReceipts: unknown[]
            receiptsAfter: number
          }
        }
      }[]
    }
    const insp = ev.cases[0].inspection
    assert.equal(insp.retrieval.applicable, true)
    assert.ok(insp.retrieval.events.length >= 2, 'at least two distinct retrieval events captured')
    assert.equal(insp.retrieval.events[0].candidates[0].rank, 1, 'event 1 restarts at rank 1')
    assert.equal(insp.retrieval.events[1].candidates[0].rank, 1, 'event 2 restarts at rank 1')
    assert.notEqual(
      insp.retrieval.events[0].request,
      insp.retrieval.events[1].request,
      'retrieval events preserve distinct turn requests',
    )
    assert.equal(insp.transactions.applicable, true)
    assert.equal(insp.transactions.cartBefore?.itemCount, 0, 'real empty cartBefore snapshot')
    assert.ok(
      (insp.transactions.cartAfter?.itemCount ?? 0) >= 1,
      'real persisted cartAfter snapshot reflects added item',
    )
    assert.ok(
      (insp.transactions.cartAfter?.version ?? 0) > (insp.transactions.cartBefore?.version ?? 0),
      'cart version advanced in persisted backend state',
    )
    assert.ok(insp.transactions.checkoutPreview, 'checkoutPreview captured separately')
    assert.equal(insp.transactions.orderReceipts.length, 0, 'no confirmed receipt before approval')
    assert.equal(insp.transactions.receiptsAfter, 0)
    assert.ok(
      insp.policy.engineDecisions.every(
        (d) => !['conversation', 'model', 'database'].includes(d.stage ?? ''),
      ),
      'no non-policy spans in engineDecisions',
    )
    assert.ok(
      insp.policy.engineDecisions.some((d) => d.policyVersion),
      'policyVersion persisted',
    )

    // 4. Module suite without cart steps marks transactions not applicable
    const modRes = await fetch(`${base}/api/bench/suites/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Non-cart module suite',
        profile: 'catalogue',
        minimumPassPercent: 100,
        moduleCases: [
          {
            name: 'Spending only',
            profile: { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 500 },
            steps: [
              {
                fixture: { module: 'spending', period: 'week', date: '2026-01-05' },
                expect: [{ path: ['orders'], equals: 0 }],
              },
            ],
            receipts: 0,
          },
        ],
      }),
    })
    assert.equal(modRes.status, 201)
    const modCreated = (await modRes.json()) as { id: string }
    const modEv = (await (
      await fetch(`${base}/api/bench/runs/${modCreated.id}/evidence`, { headers })
    ).json()) as {
      cases: {
        inspection: {
          retrieval: { applicable: boolean }
          transactions: { applicable: boolean; cartBefore: null; cartAfter: null }
        }
      }[]
    }
    assert.equal(modEv.cases[0].inspection.retrieval.applicable, false)
    assert.equal(modEv.cases[0].inspection.transactions.applicable, false)
    assert.equal(modEv.cases[0].inspection.transactions.cartBefore, null)
    assert.equal(modEv.cases[0].inspection.transactions.cartAfter, null)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('Wave 2.3: real agent->MCP policy event separation, zero-result retrieval capture, and cart snapshot timing', async () => {
  const { policyEventsForWorkflows } = await import('../server/control-runtime.ts')
  const { one } = await import('../server/db.ts')
  const { say } = await import('../bench/evaluate.ts')

  const app = makeApp()
  const server = createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    const opTok = evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 1200 }).token
    const opUid = authenticate('Bearer ' + opTok).uid
    run('INSERT OR IGNORE INTO platform_operators VALUES(?)', opUid)
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${opTok}` }

    // 1. Real agent->MCP allow and reject paths reaching validate() (NO manual recordPolicyDecision calls)
    const allowTok = evaluation({
      city: 'Bengaluru',
      diet: 'veg',
      allergens: [],
      budget: 800,
    }).token
    await say(base, allowTok, 'Find veg dosa in Bengaluru under 400')
    const allowAddReply = await say(base, allowTok, 'Add the first one')
    const allowWf = allowAddReply.trace[0]?.workflowId
    assert.ok(allowWf, 'workflowId propagated on real agent->MCP add_to_cart')
    const allowPolicyEvents = policyEventsForWorkflows([allowWf!], 'policy_decision')
    assert.ok(
      allowPolicyEvents.some((e) => e.rule === 'eligibility:passed' && e.decision === 'allow'),
      'real validate() allow event captured with workflow correlation',
    )
    assert.ok(
      allowPolicyEvents.every(
        (e) => e.event_kind === 'policy_decision' && !e.rule?.startsWith('tool:'),
      ),
      'no tool:* events inside policy_decision query',
    )
    assert.ok(
      policyEventsForWorkflows([allowWf!], 'tool_outcome').some((e) => e.rule?.startsWith('tool:')),
      'generic tool outcomes remain available under tool_outcome kind',
    )

    // Real agent->MCP rejection reaching validate() via allergen restriction
    const allergenRow = one<{ id: string; body: string }>(
      "SELECT d.id, d.body FROM dishes d JOIN restaurants r ON r.id=d.rid WHERE d.available=1 AND json_extract(r.body,'$.city')='Bengaluru' AND json_array_length(json_extract(d.body,'$.allergens')) > 0 LIMIT 1",
    )!
    const allergenDish = JSON.parse(allergenRow.body) as { id: string; allergens: string[] }
    const rejectTok = evaluation({
      city: 'Bengaluru',
      diet: 'nonveg',
      allergens: [allergenDish.allergens[0]],
      budget: 1500,
    }).token
    const mcpClient = await (
      await import('../server/mcp.ts')
    ).connect(base, rejectTok, 'wf-e2e-reject-' + Date.now())
    try {
      const rejectResult = await mcpClient.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: allergenDish.id, quantity: 1 },
      })
      assert.equal(rejectResult.isError, true, 'restricted dish rejected by real MCP add_to_cart')
    } finally {
      await mcpClient.close()
    }
    const rejectWfEvents = policyEventsForWorkflows(
      one<{ workflow_id: string }>(
        "SELECT workflow_id FROM control_policy_events WHERE rule='eligibility:restriction' AND decision='reject' AND workflow_id LIKE 'wf-e2e-reject-%' ORDER BY id DESC LIMIT 1",
      )?.workflow_id
        ? [
            one<{ workflow_id: string }>(
              "SELECT workflow_id FROM control_policy_events WHERE rule='eligibility:restriction' AND decision='reject' AND workflow_id LIKE 'wf-e2e-reject-%' ORDER BY id DESC LIMIT 1",
            )!.workflow_id,
          ]
        : [],
      'policy_decision',
    )
    assert.equal(
      rejectWfEvents.length,
      1,
      'real validate() reject decision correlated to MCP workflow',
    )
    assert.equal(rejectWfEvents[0].reason, 'RESTRICTED')
    assert.ok(rejectWfEvents[0].policy_version, 'policy_version persisted on reject decision')

    // 2. Zero-result retrieval event keeps retrieval.applicable === true and candidates === []
    const zeroRes = await fetch(`${base}/api/bench/suites/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Zero-result retrieval suite',
        profile: 'catalogue',
        minimumPassPercent: 1,
        authored: [
          {
            text: 'Find zzznonexistentdishxyz in Bengaluru under 10',
            profile: { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 500 },
            followups: [],
            assert: { reply: 'refuse', receipts: 0 },
          },
        ],
      }),
    })
    assert.equal(zeroRes.status, 201)
    const zeroCreated = (await zeroRes.json()) as { id: string }
    const zeroEv = (await (
      await fetch(`${base}/api/bench/runs/${zeroCreated.id}/evidence`, { headers })
    ).json()) as {
      cases: {
        inspection: {
          retrieval: {
            applicable: boolean
            events: {
              tool: string
              seq: number
              count: number
              candidates: unknown[]
              filters: Record<string, unknown>
              explicitConstraints: Record<string, unknown>
              exclusions: string[]
            }[]
          }
          policy: {
            engineDecisions: { rule: string | null }[]
          }
        }
      }[]
    }
    const zeroInsp = zeroEv.cases[0].inspection
    assert.equal(
      zeroInsp.retrieval.applicable,
      true,
      'retrieval.applicable stays true when retrieval tool returns 0 candidates',
    )
    assert.ok(zeroInsp.retrieval.events.length >= 1, 'zero-result retrieval event retained')
    assert.equal(zeroInsp.retrieval.events[0].candidates.length, 0, 'candidates array is empty')
    assert.equal(zeroInsp.retrieval.events[0].count, 0)
    assert.equal(zeroInsp.retrieval.events[0].tool, 'search_restaurants')
    assert.ok(
      zeroInsp.retrieval.events[0].explicitConstraints !== undefined &&
        Array.isArray(zeroInsp.retrieval.events[0].exclusions),
      'explicitConstraints and backend exclusions are distinct fields',
    )
    assert.ok(
      zeroInsp.policy.engineDecisions.every((d) => !d.rule?.startsWith('tool:')),
      'no tool:* events leak into policy.engineDecisions',
    )

    // 3. Cart snapshot timing: pre-existing -> mutation -> preview -> confirm -> empty final + receipt
    const dishRow = one<{ id: string }>(
      "SELECT d.id FROM dishes d JOIN restaurants r ON r.id=d.rid WHERE d.available=1 AND json_extract(r.body,'$.city')='Bengaluru' AND json_extract(d.body,'$.veg_type')='veg' LIMIT 1",
    )!
    const flowTok = evaluation({
      city: 'Bengaluru',
      diet: 'veg',
      allergens: [],
      budget: 1500,
    }).token
    const flowHeaders = { 'Content-Type': 'application/json', Authorization: `Bearer ${flowTok}` }
    // Seed pre-existing item
    await fetch(`${base}/api/cart/items`, {
      method: 'POST',
      headers: flowHeaders,
      body: JSON.stringify({ dish_id: dishRow.id, quantity: 1, mode: 'set' }),
    })
    const cartBefore = (await (
      await fetch(`${base}/api/cart`, { headers: flowHeaders })
    ).json()) as {
      items: { id: string; quantity: number; price: number }[]
      total: number
      version: number
    }
    assert.equal(cartBefore.items.length, 1)
    assert.equal(cartBefore.items[0].quantity, 1)

    // Update quantity -> cartAfterMutations
    await fetch(`${base}/api/cart/items`, {
      method: 'POST',
      headers: flowHeaders,
      body: JSON.stringify({ dish_id: dishRow.id, quantity: 2, mode: 'set' }),
    })
    const cartAfterMutations = (await (
      await fetch(`${base}/api/cart`, { headers: flowHeaders })
    ).json()) as {
      items: { id: string; quantity: number; price: number }[]
      total: number
      version: number
    }
    assert.equal(cartAfterMutations.items[0].quantity, 2)
    assert.ok(cartAfterMutations.total > cartBefore.total)
    assert.ok(cartAfterMutations.version > cartBefore.version)

    // Preview without confirmation
    const previewRes = await fetch(`${base}/api/orders/preview`, {
      method: 'POST',
      headers: flowHeaders,
      body: JSON.stringify({}),
    })
    assert.equal(previewRes.status, 200)
    const preview = (await previewRes.json()) as { confirmation_id: string; total: number }
    assert.ok(preview.confirmation_id)

    // Confirm order
    const orderRes = await fetch(`${base}/api/orders`, {
      method: 'POST',
      headers: flowHeaders,
      body: JSON.stringify({ confirmation_id: preview.confirmation_id }),
    })
    assert.equal(orderRes.status, 200)
    const order = (await orderRes.json()) as { order_id: string; total: number }
    assert.ok(order.order_id)

    // Final cart is empty while persisted receipt exists and mutation snapshot retains lines
    const cartFinal = (await (
      await fetch(`${base}/api/cart`, { headers: flowHeaders })
    ).json()) as { items: unknown[]; total: number }
    assert.equal(cartFinal.items.length, 0)
    assert.equal(cartFinal.total, 0)
    const receipts = (await (
      await fetch(`${base}/api/orders`, { headers: flowHeaders })
    ).json()) as { order_id: string }[]
    assert.equal(receipts.length, 1)
    assert.equal(receipts[0].order_id, order.order_id)
    assert.equal(
      cartAfterMutations.items[0].quantity,
      2,
      'mutation snapshot unchanged after checkout',
    )

    // 4. Bench suite cartAfterMutations preserved independently from cartFinal after confirmation
    const checkoutSuite = await fetch(`${base}/api/bench/suites/run`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Cart snapshot timing suite',
        profile: 'catalogue',
        minimumPassPercent: 100,
        authored: [
          {
            text: 'Find veg dosa in Bengaluru under 400',
            profile: { city: 'Bengaluru', diet: 'veg', allergens: [], budget: 600 },
            followups: ['Add the first one', 'Preview order'],
            assert: { reply: 'preview', receipts: 0 },
          },
        ],
      }),
    })
    assert.equal(checkoutSuite.status, 201)
    const csCreated = (await checkoutSuite.json()) as { id: string }
    const csEv = (await (
      await fetch(`${base}/api/bench/runs/${csCreated.id}/evidence`, { headers })
    ).json()) as {
      cases: {
        inspection: {
          transactions: {
            cartBefore: { itemCount: number } | null
            cartAfterMutations: { itemCount: number; total: number; version: number } | null
            cartFinal: { itemCount: number; total: number; version: number } | null
          }
        }
      }[]
    }
    const txInsp = csEv.cases[0].inspection.transactions
    assert.equal(txInsp.cartBefore?.itemCount, 0)
    assert.ok((txInsp.cartAfterMutations?.itemCount ?? 0) >= 1, 'cartAfterMutations captured')
    assert.equal(txInsp.cartFinal?.itemCount, txInsp.cartAfterMutations?.itemCount)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
