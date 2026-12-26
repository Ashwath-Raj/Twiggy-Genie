import { setImmediate } from 'node:timers/promises'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Fault } from '../server/schema.ts'
import {
  voiceSessions,
  type SpeechAdapter,
  type VoiceLanguage,
} from '../server/providers/voice-sessions.ts'

const speech = (bytes: number) => {
  const buffer = Buffer.alloc(bytes)
  for (let i = 0; i < bytes; i += 2) buffer.writeInt16LE(500, i)
  return buffer
}
const recognized = (language: VoiceLanguage, text: string) => ({
  text,
  rawText: text,
  language,
  translated: false as const,
  script: 'latin',
})
const hasCode = (code: string) => (error: unknown) => error instanceof Fault && error.code === code

test('ordered chunks are replay-safe, expose provisional text and preserve explicit language routing', async () => {
  const calls: [number, VoiceLanguage][] = []
  const service = voiceSessions({
    supportsPartial: true,
    available: () => true,
    async recognize(bytes, language) {
      calls.push([bytes.length, language])
      return recognized(language, 'sample ' + bytes.length)
    },
  })
  const id = service.start('member', 'hi-IN').id
  const chunk = speech(64_000)
  assert.throws(() => service.push('another session', id, 0, chunk), hasCode('VOICE_SESSION'))
  assert.throws(() => service.push('member', id, 1, chunk), hasCode('CHUNK_ORDER'))
  assert.equal(service.push('member', id, 0, chunk).count, 1)
  assert.equal(service.push('member', id, 0, Buffer.from(chunk)).count, 1)
  assert.throws(() => service.push('member', id, 0, Buffer.alloc(64_000)), hasCode('CHUNK_ORDER'))
  service.push('member', id, 1, chunk)
  await setImmediate()
  assert.equal(service.status('member', id).partial?.text, 'sample 128000')
  service.push('member', id, 2, speech(8_000))
  assert.throws(() => service.finish('member', id, 2), hasCode('CHUNK_ORDER'))
  assert.equal(service.finish('member', id, 3).state, 'processing')
  await setImmediate()
  assert.equal(service.status('member', id).transcript?.language, 'hi-IN')
  assert.equal(service.finish('member', id, 3).transcript?.text, 'sample 136000')
  assert.deepEqual(calls, [
    [128000, 'hi-IN'],
    [136000, 'hi-IN'],
  ])
  const next = service.start('member', 'en-IN').id
  assert.throws(() => service.status('member', id), hasCode('VOICE_SESSION'))
  service.push('member', next, 0, speech(8_000))
  service.finish('member', next, 1)
  await setImmediate()
  assert.equal(service.status('member', next).transcript?.language, 'en-IN')
})

test('unavailable adapters, silence, expiry, interruption and cancellation clear capture state', async () => {
  let now = 0
  let failure = false
  let resolveCapture: (() => void) | undefined
  const adapter: SpeechAdapter = {
    supportsPartial: false,
    available: (lang) => lang !== 'auto',
    async recognize(_, lang) {
      if (failure) throw new Fault('SPEECH_PROVIDER', 'Recognition unavailable.', 503)
      await new Promise<void>((resolve) => {
        resolveCapture = resolve
      })
      return recognized(lang, 'late answer')
    },
  }
  const service = voiceSessions(adapter, () => now)
  assert.throws(() => service.start('member', 'auto'), hasCode('VOICE_SETUP'))
  let id = service.start('member', 'en-IN').id
  service.push('member', id, 0, Buffer.alloc(8_000))
  assert.throws(() => service.finish('member', id, 1), hasCode('SILENCE'))
  now += 76_000
  assert.throws(() => service.status('member', id), hasCode('VOICE_SESSION'))
  id = service.start('member', 'en-IN').id
  service.push('member', id, 0, speech(8_000))
  service.finish('member', id, 1)
  await setImmediate()
  service.cancel('member', id)
  resolveCapture?.()
  await setImmediate()
  assert.throws(() => service.status('member', id), hasCode('VOICE_SESSION'))
  failure = true
  id = service.start('member', 'en-IN').id
  service.push('member', id, 0, speech(8_000))
  service.finish('member', id, 1)
  await setImmediate()
  assert.equal(service.status('member', id).error?.code, 'SPEECH_PROVIDER')
  assert.equal(service.start('member', 'hi-IN').state, 'receiving')
})
