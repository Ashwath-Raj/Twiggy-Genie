import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { makeApp } from '../server/app.ts'
import { authenticate, evaluation } from '../server/auth.ts'
import { run } from '../server/db.ts'
import { seed } from '../server/seed.ts'
import { findCanaries } from '../server/redaction.ts'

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
