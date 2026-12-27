// Consent is single-use even when the transport has an idempotency key.
// Only forked synthetic processes terminate. Never run on a user database.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
const [protocol, phase, folder] = process.argv.slice(2)
if (!protocol) {
  const file = fileURLToPath(import.meta.url)
  for (const mode of ['http', 'mcp', 'http-renew', 'mcp-renew', 'selection']) {
    for (const point of ['before-receipt', 'before-commit', 'after-commit']) {
      const root = mkdtempSync(join(tmpdir(), 'twiggy-consent-'))
      try {
        for (const stage of [point, 'retry', 'restart']) {
          const p = spawnSync(process.execPath, [file, mode, stage, root], {
            encoding: 'utf8',
            timeout: 60000,
            env: { ORIGINAL_PHASE: point, PATH: process.env.PATH, HOME: root, QUIET: '1' },
          })
          if (stage === point) {
            assert.equal(p.signal, 'SIGKILL', p.stderr.slice(-700))
            assert.equal(p.stdout.trim(), 'boundary ' + point)
          } else assert.equal(p.status, 0, p.stderr.slice(-700))
        }
        console.log(
          JSON.stringify({
            build: process.env.BUILD_REVISION,
            protocol: mode,
            point,
            signal: 'SIGKILL',
            receipt: 'one',
            restarts: 2,
            orders: 0,
            passed: true,
          }),
        )
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    }
  }
} else {
  assert.match(folder, /\/twiggy-consent-[A-Za-z0-9]+$/)
  process.env.DB_PATH = join(folder, 'shop.sqlite')
  const file = join(folder, 'fixture')
  const { makeApp } = await import('../server/app.ts')
  const { db, one, hash } = await import('../server/db.ts')
  const { evaluation, authenticate } = await import('../server/auth.ts')
  const { seed } = await import('../server/seed.ts')
  const { cart, change, preview } = await import('../server/commerce.ts')
  const task = await import('../server/runtime/agent-requests.ts')
  const selection = protocol === 'selection'
  const mcp = protocol.startsWith('mcp')
  const renewal = protocol.endsWith('-renew')
  const inject = !['retry', 'restart'].includes(phase)
  const app = makeApp().listen(0, '127.0.0.1')
  await once(app, 'listening')
  const base = 'http://127.0.0.1:' + app.address().port
  if (inject) {
    seed()
    const { token } = evaluation({ city: 'Bengaluru', diet: 'veg', allergens: [], budget: 99999 })
    const { uid, session } = authenticate('Bearer ' + token)
    const key = crypto.randomUUID()
    let args = {}
    if (selection) {
      task.claimAgentRequest(uid, session, key, 'Find dosa then Add the first one')
      task.createRequestTasks(uid, key, [
        { id: 1, text: 'Find dosa', specialist: 'conversation' },
        { id: 2, text: 'Add the first one', specialist: 'conversation', dependsOn: 1 },
      ])
      task.recordAgentRecoveryPolicy(uid, key)
      task.interruptAgentRequest(uid, key)
      task.correctWorkflowTask(uid, session, key, 1, 'मुझे R001 का मेनू दिखाओ', 0)
      task.correctWorkflowTask(uid, session, key, 2, 'dusra wala add karo', 0)
      const saved = task.resumeAgentReads(uid, session, key)
      const choice = saved.tasks[1].selected
      assert.ok(choice)
      args = { action: 'prepare-selection', confirm: true, review: choice.review, revision: 1 }
      writeFileSync(
        file,
        JSON.stringify({
          token,
          key,
          args,
          dish: choice.id,
          price: choice.price,
          prior: saved.tasks[0],
        }),
        { mode: 0o600 },
      )
    } else {
      const c = change(uid, { mode: 'add', dish_id: 'D0001', quantity: renewal ? 40 : 1 })
      if (renewal) {
        assert.ok(c.total > 2000)
        args.renew_confirmation_id = preview(uid, session).confirmation_id
      }
      writeFileSync(
        file,
        JSON.stringify({ token, key, args, prior: c.total, version: c.version }),
        { mode: 0o600 },
      )
    }
  }
  const state = JSON.parse(readFileSync(file))
  const { args, token, key } = state
  const { uid, session } = authenticate('Bearer ' + token)
  const route = selection
    ? '/api/chat/requests/' + key + '/tasks/2'
    : mcp
      ? '/mcp'
      : '/api/orders/preview'
  const wire = mcp
    ? {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'preview_order', arguments: args },
      }
    : args
  const invoke = async () => {
    const res = await fetch(base + route, {
      method: selection ? 'PATCH' : 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(!selection ? { 'idempotency-key': key } : {}),
      },
      body: JSON.stringify(wire),
    })
    const data = await res.json()
    return mcp ? data.result.structuredContent : data
  }
  function read(committed) {
    assert.equal(one('SELECT count(*) n FROM orders').n, 0)
    if (selection) {
      const saved = task.agentRequestProgress(uid, session, key)
      assert.deepEqual(JSON.parse(JSON.stringify(saved.tasks[0])), state.prior)
      assert.equal(saved.tasks[1].status, committed ? 'cart' : 'pending')
      assert.equal(saved.tasks[1].revision, 1)
      assert.equal(one('SELECT count(*) n FROM confirmations').n, 0)
      assert.equal(one('SELECT count(*) n FROM agent_task_revisions').n, 2)
      assert.equal(one('SELECT count(*) n FROM mutation_receipts').n, 0)
      if (committed) assert.equal(saved.tasks[1].outcome.prepared, args.review)
      const c = cart(uid)
      assert.equal(c.total, committed ? state.price : 0)
      assert.deepEqual(
        c.items.map((d) => [d.id, d.quantity]),
        committed ? [[state.dish, 1]] : [],
      )
      return
    }
    const c = cart(uid)
    assert.equal(c.total, state.prior)
    assert.equal(c.version, state.version)
    assert.equal(one('SELECT count(*) n FROM mutation_receipts').n, Number(committed))
    assert.equal(one('SELECT count(*) n FROM confirmations').n, Number(committed || renewal))
    const ticket = one('SELECT * FROM confirmations')
    if (!committed) {
      if (renewal) assert.equal(ticket.hash, hash(args.renew_confirmation_id))
      return
    }
    assert.equal(ticket.uid, uid)
    assert.equal(ticket.session, session)
    assert.equal(ticket.version, c.version)
    assert.equal(ticket.renewed, Number(renewal))
    assert.equal(ticket.expires - ticket.issued, 300000)
    if (renewal) assert.notEqual(ticket.hash, hash(args.renew_confirmation_id))
    const row = one('SELECT * FROM mutation_receipts')
    assert.equal(row.scope, 'order:preview')
    assert.equal(row.uid, uid)
    assert.equal(row.key_hash, hash(key))
    assert.equal(
      row.body_hash,
      hash(JSON.stringify({ session, renew: args.renew_confirmation_id })),
    )
    assert.deepEqual(JSON.parse(row.response), { issued: true })
    return ticket.hash
  }
  if (inject) {
    const stop = () => {
      writeSync(1, 'boundary ' + phase + '\n')
      process.kill(process.pid, 'SIGKILL')
    }
    let armed = false
    const prepare = db.prepare.bind(db)
    db.prepare = (sql) => {
      const stmt = prepare(sql)
      if (
        selection
          ? sql.startsWith('UPDATE agent_request_tasks SET status=')
          : sql.trim().startsWith('INSERT INTO mutation_receipts')
      ) {
        const run = stmt.run.bind(stmt)
        stmt.run = (...args) => {
          assert.ok(db.isTransaction)
          if (phase === 'before-receipt') stop()
          armed = true
          return run(...args)
        }
      }
      return stmt
    }
    const exec = db.exec.bind(db)
    db.exec = (sql) => {
      if (armed && sql === 'COMMIT' && phase === 'before-commit') stop()
      exec(sql)
      if (armed && sql === 'COMMIT' && phase === 'after-commit') stop()
    }
    await invoke()
    assert.fail('crash injection missed')
  } else {
    const committed = selection
      ? one('SELECT status FROM agent_request_tasks WHERE id=2').status === 'cart'
      : !!one('SELECT 1 FROM mutation_receipts')
    if (phase === 'retry') assert.equal(committed, process.env.ORIGINAL_PHASE === 'after-commit')
    else assert.ok(committed)
    const earlier = read(committed)
    const pair = await Promise.all([invoke(), invoke()])
    const current = read(true)
    if (selection) assert.deepEqual(pair[0], pair[1])
    else {
      const fresh = pair.filter((r) => r.confirmation_id)
      assert.equal(fresh.length, committed ? 0 : 1)
      if (fresh.length) assert.equal(hash(fresh[0].confirmation_id), current)
      if (earlier) assert.equal(current, earlier)
      assert.equal(
        pair.filter((r) => r.error?.code === 'PREVIEW_ALREADY_ISSUED').length,
        committed ? 2 : 1,
      )
    }
    assert.equal(one('PRAGMA integrity_check').integrity_check, 'ok')
    assert.equal(one('PRAGMA foreign_key_check'), undefined)
  }
  app.closeAllConnections()
  app.close()
  db.close()
}
