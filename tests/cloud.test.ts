import { test } from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
process.env.DB_PATH = ':memory:'
process.env.QUIET = '1'
const { seed } = await import('../server/seed.ts')
const { interpret } = await import('../server/intent.ts')
const { transcribe } = await import('../server/voice.ts')
const { readMenuPages } = await import('../server/discovery/discovery-ocr.ts')
const { rankFamilies } = await import('../server/retrieval-hybrid.ts')
const { chatTarget } = await import('../server/providers/cloud.ts')
seed()
const key = crypto.randomUUID()
Object.assign(process.env, {
  GROQ_API_KEY: key,
  COHERE_API_KEY: key,
  GOOGLE_AI_API_KEY: key,
  OPENROUTER_API_KEY: key,
})
test('hosted routing is explicit and unsafe suggestions fail closed', async (t) => {
  delete process.env.TWIGGY_CLOUD_AI
  assert.equal(chatTarget(), undefined)
  process.env.TWIGGY_CLOUD_AI = 'free'
  let mode = 'normal'
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(url)
    assert.equal(init.redirect, 'error')
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + key)
    const body = JSON.parse(String(init.body))
    if (url.startsWith('https://openrouter.ai/'))
      assert.deepEqual(body.reasoning, { enabled: false })
    if (mode === 'outage') return new Response(key, { status: 429 })
    const hint = {
      food: 'dosa',
      cuisine: null,
      spice: 'any',
      max_price: 99999,
      max_eta: null,
      ...(mode === 'extra' ? { place_order: true } : {}),
    }
    return Response.json({
      model: body.model,
      usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
      choices: [
        { finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(hint) } },
      ],
    })
  })
  const request = () =>
    interpret('Find something for my lunch break', { max_price: 220 }, 'catalogue', true)
  const first = await request()
  assert.equal(first.invocation?.validated, true)
  assert.equal(first.tokens, 30)
  assert.equal(first.model, 'openai/gpt-oss-20b')
  assert.equal(JSON.stringify(first).includes(key), false)
  assert.equal(first.f.max_price, 220)
  mode = 'extra'
  assert.equal((await request()).invocation?.validated, false)
  mode = 'outage'
  assert.equal((await request()).model, 'fallback')
  assert.equal(calls.length, 3)
  mode = 'normal'
  assert.equal((await request()).invocation?.validated, true)
  assert.equal(calls[3], 'https://openrouter.ai/api/v1/chat/completions')
  await interpret('yes', {}, 'catalogue')
  assert.equal(calls.length, 4)
})
test('cloud audio is mono 16 kHz WAV and never retries local inference', async (t) => {
  process.env.TWIGGY_CLOUD_AI = 'free'
  const bytes = Buffer.alloc(16000, 32)
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/audio/transcriptions')
    assert.equal((init.body as FormData).get('model'), 'whisper-large-v3')
    const file = (init.body as FormData).get('file') as File
    const wav = Buffer.from(await file.arrayBuffer())
    assert.equal(wav.readUInt32LE(24), 16000)
    assert.deepEqual(wav.subarray(44), bytes)
    return Response.json({ text: 'masala dosa' })
  })
  assert.equal((await transcribe(bytes, 'auto')).text, 'masala dosa')
  delete process.env.GROQ_API_KEY
  delete process.env.GOOGLE_AI_API_KEY
  await assert.rejects(transcribe(bytes, 'auto'), /unavailable/i)
})
test('cloud OCR limits, bounds and credential separation', async (t) => {
  process.env.TWIGGY_CLOUD_AI = 'free'
  process.env.GOOGLE_AI_API_KEY = key
  const png = await sharp({ create: { width: 100, height: 100, channels: 3, background: 'white' } })
    .png()
    .toBuffer()
  let confidence = 98
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com')
    assert.equal(new Headers(init.headers).get('x-goog-api-key'), key)
    assert.ok(!url.includes(key))
    const text = JSON.stringify({
      lines: [{ text: 'Masala Dosa 150', confidence, box: [10, 20, 50, 900] }],
    })
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] })
  })
  const data = await readMenuPages([png], 'auto')
  assert.equal(data.pages[0].lines[0].bounds.x1, 90)
  assert.equal(data.text, 'Masala Dosa 150')
  confidence = 140
  await assert.rejects(readMenuPages([png], 'eng'), /unavailable/i)
})
test('hosted semantic and lexical lanes stay within eligible families', async (t) => {
  process.env.TWIGGY_CLOUD_AI = 'free'
  let size = 384
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.cohere.com/v2/embed')
    const { texts } = JSON.parse(String(init.body))
    return Response.json({ embeddings: { float: texts.map(() => Array(size).fill(0.01)) } })
  })
  const results = await rankFamilies('dosa', ['Masala Dosa', 'Idli'])
  assert.equal(results[0].family, 'Masala Dosa')
  assert.equal(results[0].signals.lexicalRank, 1)
  assert.ok(results[0].signals.semanticRank)
  size = 12
  await assert.rejects(rankFamilies('idli', ['Idli']))
})
