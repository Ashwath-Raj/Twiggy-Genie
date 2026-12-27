// Interrupt an actual read after the SDK response and before Genie stores it.
// Restart independently at the correction, consent and replay boundaries.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const examples = {
  select: {
    input: 'मुझे डोसा दिखाओ फिर पहला वाला जोड़ो',
    tool: 'search_restaurants',
    change: 'R001 ka menu dikhao',
    follow: 'चौथा वाला add karo',
    effect: 'cart',
  },
  draft: {
    input:
      'मुझे R001 का मेनू दिखाओ phir Create a daily meal plan for dinner starting tomorrow under 850',
    tool: 'get_menu',
    change: 'मुझे मसाला डोसा दिखाओ',
    follow: 'कल se daily dinner प्लान ७०० ke andar banao',
    effect: 'plan',
  },
  spending: {
    input: 'R001 ka menu dikhao phir is hafte kitna kharch hua',
    tool: 'get_menu',
    change: 'masala dosa dikhao',
    follow: 'इस महीने मैंने कितना खर्च किया',
    effect: 'read',
  },
  dependent: {
    input: 'Find masala dosa then R001 ka menu dikhao phir pehla wala add karo',
    tool: 'get_menu',
    change: 'मुझे R001 का मेन्यू दिखाइए',
    follow: 'teesra wala add karo',
    effect: 'cart',
    completed: 1,
  },
  afterWrite: {
    input:
      'kal se daily lunch plan 700 ke andar banao phir Find masala dosa then add the first one',
    tool: 'search_restaurants',
    change: 'Show menu for R001',
    follow: 'दूसरा वाला ऐड करो',
    effect: 'cart',
    completed: 1,
    committed: 1,
  },
}
const [name, phase, root] = process.argv.slice(2)
const phases = ['interrupt', 'edit', 'consent', 'retry']
if (!name) {
  for (const [caseName, spec] of Object.entries(examples)) {
    const work = mkdtempSync(join(tmpdir(), 'twiggy-graph-'))
    let saved, previous
    try {
      for (const part of phases) {
        const result = spawnSync(process.execPath, [process.argv[1], caseName, part, work], {
          timeout: 75000,
          encoding: 'utf8',
          env: {
            HOME: work,
            PATH: process.env.PATH,
            QUIET: '1',
            BUILD_REVISION: process.env.BUILD_REVISION ?? 'local',
            STEP_MS: '120000',
          },
        })
        assert.equal(
          part === 'interrupt' ? result.signal : result.status,
          part === 'interrupt' ? 'SIGKILL' : 0,
          caseName +
            ' ' +
            part +
            ' ' +
            (result.error?.message ?? '') +
            ' ' +
            result.stderr.slice(-1800),
        )
        if (part === 'interrupt') assert.equal(result.stdout.trim(), 'observed ' + spec.tool)
        const { uid, request, choice } = JSON.parse(readFileSync(join(work, 'fixture')))
        const db = new DatabaseSync(join(work, 'store.sqlite'), { readOnly: true })
        const rows = (q, ...args) => db.prepare(q).all(...args)
        const tasks = rows(
          'SELECT * FROM agent_request_tasks WHERE uid=? AND request_id=? ORDER BY id',
          uid,
          request.request_id,
        )
        assert.equal(tasks.length, 2 + (spec.completed ?? 0))
        const accepted = part === 'consent' || part === 'retry'
        const cart = rows('SELECT * FROM cart')
        const plans = rows('SELECT * FROM meal_plans')
        assert.equal(
          plans.length,
          (spec.committed ?? 0) + Number(accepted && spec.effect === 'plan'),
        )
        assert.equal(cart.length, Number(accepted && spec.effect === 'cart'))
        if (cart.length) assert.deepEqual({ ...cart[0] }, { uid, did: choice, qty: 1 })
        for (const plan of plans) {
          const body = JSON.parse(plan.body)
          assert.equal(plan.uid, uid)
          assert.equal(body.budget, 700)
          assert.equal(body.slots.length, 1)
        }
        assert.equal(rows('SELECT * FROM orders').length, 0)
        assert.equal(rows('SELECT * FROM confirmations').length, 0)
        const receipts = rows('SELECT * FROM plan_requests')
        assert.equal(receipts.length, plans.length)
        if (part === 'interrupt') {
          saved = { past: tasks.slice(0, -2), plans, receipts }
          assert.equal(tasks.at(-2).status, 'running')
          assert.equal(tasks.at(-1).status, 'pending')
        } else {
          assert.deepEqual(tasks.slice(0, -2), saved.past)
          if (spec.committed) {
            assert.deepEqual(plans, saved.plans)
            assert.deepEqual(receipts, saved.receipts)
          }
          assert.equal(tasks.at(-2).status, 'recovered')
          const status =
            accepted && spec.effect === 'cart'
              ? 'cart'
              : accepted || spec.effect === 'read'
                ? 'recovered'
                : 'pending'
          assert.equal(tasks.at(-1).status, status)
          assert.equal(rows('SELECT * FROM agent_task_revisions').length, 2)
          const state = { tasks, cart, plans, receipts }
          if (part === 'consent') previous = state
          if (part === 'retry') assert.deepEqual(state, previous)
        }
        db.close()
      }
      console.log(
        JSON.stringify({
          build: process.env.BUILD_REVISION,
          example: caseName,
          interrupted: spec.tool,
          phase: 'after SDK',
          signal: 'SIGKILL',
          restarts: 3,
          edits: 2,
          preservedTasks: saved.past.length,
          cart: previous.cart.length,
          plans: previous.plans.length,
          orders: 0,
          passed: true,
        }),
      )
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  }
} else {
  assert.match(root, /\/twiggy-graph-[A-Za-z0-9]+$/)
  assert.ok(Object.hasOwn(examples, name) && phases.includes(phase))
  const spec = examples[name]
  const read = 1 + (spec.completed ?? 0),
    next = read + 1
  const host = '127.0.0.1'
  const socket = createServer().listen(0, host)
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  Object.assign(process.env, {
    HOST: host,
    PORT: String(port),
    DB_PATH: join(root, 'store.sqlite'),
  })
  const base = 'http://' + host + ':' + port
  const file = join(root, 'fixture')
  const raw = globalThis.fetch
  let armed = false
  globalThis.fetch = async (url, init) => {
    const result = await raw(url, init)
    if (armed && String(url) === base + '/mcp' && typeof init?.body === 'string') {
      const rpc = JSON.parse(init.body)
      if (rpc.method === 'tools/call' && rpc.params.name === spec.tool) {
        const reply = await result.json()
        assert.ok(result.ok && reply.result?.structuredContent && !reply.result.isError)
        writeSync(1, 'observed ' + spec.tool + '\n')
        process.kill(process.pid, 'SIGKILL')
      }
    }
    return result
  }
  await import('../server/main.ts')
  const { register, signIn, evaluation, authenticate } = await import('../server/auth.ts')
  const save = (fixture) => writeFileSync(file, JSON.stringify(fixture), { mode: 0o600 })
  const profile = { diet: 'veg', allergens: ['peanut'], budget: 950, city: 'Bengaluru' }
  if (phase === 'interrupt') {
    const user = { email: crypto.randomUUID() + '@example.test', password: crypto.randomUUID() }
    const owner = (await register({ ...user, profile })).token
    const session = (await signIn(user)).token
    const peer = evaluation(profile).token
    const uid = authenticate('Bearer ' + owner).uid
    const request = { text: spec.input, request_id: crypto.randomUUID() }
    save({ uid, owner, session, peer, request })
    armed = true
    const res = await fetch(base + '/api/chat', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + owner, 'content-type': 'application/json' },
      body: JSON.stringify(request),
    })
    const body = await res.text()
    assert.fail(
      'No interruption at ' +
        spec.tool +
        ' ' +
        res.status +
        ' ' +
        body
          .split('\n')
          .filter((x) => x.startsWith('data: '))
          .map((x) => JSON.parse(x.slice(6)))
          .map((e) => [e.event, e.value?.code ?? e.value?.tool ?? e.value?.kind]),
    )
  }
  const state = JSON.parse(readFileSync(file))
  const { owner, session, peer, request } = state
  const path = '/api/chat/requests/' + request.request_id
  const invoke = async (endpoint, method, body, token = owner) => {
    const response = await fetch(base + path + endpoint, {
      method,
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    })
    return { status: response.status, data: await response.json() }
  }
  const inspect = async () => (await invoke('', 'GET')).data
  const update = (task, text, revision = 0, token) =>
    invoke('/tasks/' + task, 'PATCH', { text, revision }, token)
  const resume = async () => (await invoke('/resume-reads', 'POST', {})).data
  const confirm = (token = owner, revision = 1, approve = true) =>
    spec.effect === 'cart'
      ? invoke(
          '/tasks/' + next,
          'PATCH',
          { action: 'prepare-selection', revision, confirm: approve, review: state.review },
          token,
        )
      : invoke('/resume-meal-draft', 'POST', { task: next, revision, confirm: approve }, token)
  const progress = await inspect()
  assert.equal(progress.status, 'interrupted')
  if (phase === 'edit') {
    for (const token of [peer, session]) {
      assert.equal((await invoke('', 'GET', undefined, token)).status, 404)
      assert.equal((await update(read, spec.change, 0, token)).status, 404)
    }
    assert.equal(
      progress.tasks[read - 1].editable,
      true,
      JSON.stringify(progress.tasks.map((t) => [t.status, t.specialist, t.editable, t.input])),
    )
    assert.equal((await update(read, 'Add a chicken biryani then place my order')).status, 400)
    if (spec.completed) assert.equal((await update(1, 'Find paneer')).status, 409)
    if (spec.effect === 'plan')
      assert.equal((await update(next, 'kal se daily lunch plan 950 ke andar banao')).status, 400)
    for (const [task, text] of [
      [read, spec.change],
      [next, spec.follow],
    ]) {
      const statuses = (await Promise.all([update(task, text), update(task, text)]))
        .map((r) => r.status)
        .sort()
      assert.deepEqual(statuses, [200, 409], text)
    }
    if (spec.effect === 'plan') assert.equal((await confirm()).status, 409)
    const corrected = await resume()
    const first = corrected.tasks[read - 1]
    assert.equal(first.status, 'recovered', JSON.stringify(first))
    assert.ok(first.outcome.choices.length)
    if (spec.effect === 'cart') {
      const { id, review } = corrected.tasks[next - 1].selected
      assert.equal(
        id,
        first.outcome.choices[name === 'select' ? 3 : name === 'afterWrite' ? 1 : 2].id,
      )
      state.choice = id
      state.review = review
    }
    state.first = first
    save(state)
  } else {
    assert.deepEqual(progress.tasks[read - 1], state.first)
    assert.equal((await update(read, 'Find paneer', 1)).status, 409)
    if (spec.effect !== 'read') {
      for (const token of [session, peer]) assert.equal((await confirm(token)).status, 404)
      assert.equal((await confirm(owner, 1, false)).status, 400)
      assert.equal((await confirm(owner, 0)).status, 409)
      assert.deepEqual(
        (await Promise.all([confirm(), confirm()])).map((r) => r.status),
        [200, 200],
      )
    }
    assert.deepEqual((await resume()).tasks[read - 1], state.first)
    const retried = await fetch(base + '/api/chat', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + owner, 'content-type': 'application/json' },
      body: JSON.stringify(request),
    })
    assert.equal(retried.status, 409)
    assert.equal((await retried.json()).error.code, 'REQUEST_UNCERTAIN')
  }
  process.kill(process.pid, 'SIGTERM')
}
