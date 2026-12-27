// Only synthetic loopback invocations. Observe the serving process from a
// separate SQLite connection before shutdown, after recovery and after retry.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as wait } from 'node:timers/promises'

const host = '127.0.0.1'
async function open(server) {
  server.listen(0, host)
  await once(server, 'listening')
  return server.address().port
}
async function exercise(signal) {
  const root = mkdtempSync(join(tmpdir(), 'twiggy-model-interrupt-'))
  const file = join(root, 'shop.sqlite')
  const key = randomUUID()
  const id = randomUUID()
  const input = 'Find something for my lunch break'
  const payload = { request_id: id, text: input }
  const disposable = createServer()
  const port = await open(disposable)
  await new Promise((resolve) => disposable.close(resolve))
  let calls = 0,
    disconnected = false
  const provider = createServer((req, res) => {
    assert.equal(req.url, '/v1/responses')
    assert.equal(req.headers.authorization, 'Bearer ' + key)
    req.resume()
    res.on('close', () => {
      disconnected = true
    })
    calls++
  })
  const local = await open(provider)
  const base = 'http://' + host + ':' + port + '/api/'
  let child, stopped, db
  async function start() {
    child = spawn(process.execPath, ['server/main.ts'], {
      stdio: ['ignore', 'ignore', 'inherit'],
      env: {
        PATH: process.env.PATH,
        HOME: root,
        DB_PATH: file,
        QUIET: '1',
        HOST: host,
        PORT: String(port),
        OPENAI_BASE_URL: 'http://' + host + ':' + local + '/v1',
        OPENAI_API_KEY: key,
        OPENAI_MODEL: 'interrupt-probe',
        BUILD_REVISION: process.env.BUILD_REVISION ?? 'local',
      },
    })
    stopped = once(child, 'exit')
    for (let attempt = 0; attempt < 250; attempt++) {
      assert.equal(child.exitCode, null)
      try {
        if (
          (
            await fetch('http://' + host + ':' + port + '/ready', {
              signal: AbortSignal.timeout(800),
            })
          ).ok
        )
          return
      } catch {}
      await wait(100)
    }
    assert.fail('Serving process not ready')
  }
  async function stop(mode) {
    child.kill(mode)
    const result = await Promise.race([
      stopped,
      wait(30000, null, { ref: false }).then(() => {
        throw Error('shutdown timeout')
      }),
    ])
    assert.deepEqual(result, mode === 'SIGKILL' ? [null, 'SIGKILL'] : [0, null])
  }
  const post = (path, body, token) =>
    fetch(base + path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(body),
    })
  try {
    await start()
    const { token } = await (
      await post('eval/token', {
        diet: 'veg',
        city: 'Bengaluru',
        allergens: ['peanut'],
        budget: 700,
      })
    ).json()
    assert.ok(token)
    const pending = post('chat', payload, token)
      .then((r) => r.text())
      .catch(() => null)
    db = new DatabaseSync(file, { readOnly: true })
    const read = () => {
      const rows = db
        .prepare(
          'SELECT m.id,m.workflow,m.details,o.uid,o.session_tag,r.status,f.reason FROM model_invocations m JOIN workflow_owners o ON o.flow=m.workflow JOIN control_flows f ON f.id=o.flow JOIN agent_requests r ON r.uid=o.uid AND r.id=o.request_id WHERE o.request_id=?',
        )
        .all(id)
      assert.equal(rows.length, 1)
      const row = rows[0]
      for (const secret of [input, key, token]) assert.ok(!JSON.stringify(row).includes(secret))
      const model = JSON.parse(row.details)
      assert.equal(model.invocationId, row.id)
      assert.equal(model.retries, 0)
      assert.equal(model.tokens, null)
      assert.equal(model.cost, null)
      assert.equal(model.validated, false)
      assert.equal(model.fallback, false)
      assert.equal(model.model, 'interrupt-probe')
      assert.equal(model.provider, 'configured')
      assert.match(model.promptVersion, /^[a-f0-9]{64}$/)
      assert.ok(row.uid > 0 && row.workflow && row.session_tag)
      return { ...row, model }
    }
    for (let attempt = 0; attempt < 150 && !calls; attempt++) await wait(25)
    assert.equal(calls, 1)
    const active = read()
    assert.equal(active.status, 'running')
    assert.equal(active.model.failureReason, 'IN_FLIGHT')
    await stop(signal)
    await pending
    for (let attempt = 0; attempt < 100 && !disconnected; attempt++) await wait(20)
    assert.ok(disconnected)
    if (signal === 'SIGKILL') assert.equal(read().model.failureReason, 'IN_FLIGHT')
    await start()
    const recovered = read()
    assert.equal(recovered.id, active.id)
    assert.equal(recovered.status, 'interrupted')
    assert.equal(recovered.reason, signal === 'SIGKILL' ? 'PROCESS_INTERRUPTED' : 'CANCELLED')
    assert.equal(recovered.model.failureReason, signal === 'SIGKILL' ? 'INTERRUPTED' : 'CANCELLED')
    assert.ok(recovered.model.endedAt >= active.model.startedAt)
    const retry = await post('chat', payload, token)
    assert.equal(retry.status, 409)
    assert.equal((await retry.json()).error.code, 'REQUEST_UNCERTAIN')
    assert.deepEqual(read(), recovered)
    assert.equal(calls, 1)
    for (const table of ['cart', 'orders', 'confirmations', 'meal_plans', 'model_invocations']) {
      assert.equal(
        db.prepare('SELECT count(*) n FROM ' + table).get().n,
        table === 'model_invocations' ? 1 : 0,
      )
    }
    await stop('SIGTERM')
    console.log(
      'PASS',
      signal,
      'one correlated model invocation',
      recovered.model.failureReason,
      'provider disconnected, usage unknown, no replay or late effects',
    )
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await stopped
    }
    db?.close()
    provider.closeAllConnections()
    provider.close()
    rmSync(root, { recursive: true, force: true })
  }
}
for (const mode of ['SIGTERM', 'SIGKILL']) await exercise(mode)
