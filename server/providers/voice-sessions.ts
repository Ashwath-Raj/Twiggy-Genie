import { randomUUID } from 'node:crypto'
import { errorResult, fail } from '../schema.ts'

export const voiceByteLimit = 960_000
export const voiceChunkLimit = 64_000
export const voiceLanguages = ['en-IN', 'hi-IN', 'auto'] as const
export type VoiceLanguage = (typeof voiceLanguages)[number]
export type Transcript = {
  text: string
  rawText: string
  alternate?: string
  language: VoiceLanguage
  translated: false
  script: string
}

export type SpeechAdapter = {
  supportsPartial: boolean
  available(language: VoiceLanguage): boolean
  recognize(bytes: Buffer, language: VoiceLanguage): Promise<Transcript>
}

const sessionTTL = 75_000
const bytesPerMs = 32
export function containsSpeech(bytes: Buffer) {
  let power = 0
  for (let i = 0; i < bytes.length; i += 2) power += (bytes.readInt16LE(i) / 32768) ** 2
  return power / (bytes.length / 2) >= 0.000001
}
type Capture = {
  id: string
  owner: string
  language: VoiceLanguage
  expiry: number
  chunks: Buffer[]
  count: number
  bytes: number
  voiced: number
  lastPreview: number
  state: 'receiving' | 'processing' | 'done' | 'failed'
  preview?: Promise<void>
  partial?: Transcript
  result?: Transcript
  error?: ReturnType<typeof errorResult>
}

export function voiceSessions(adapter: SpeechAdapter, clock = Date.now) {
  const captures = new Map<string, Capture>()
  const discard = (capture: Capture) => {
    capture.chunks = []
    captures.delete(capture.id)
  }
  const prune = () => {
    for (const capture of captures.values()) if (capture.expiry <= clock()) discard(capture)
  }
  function get(owner: string, id: string) {
    prune()
    const capture = captures.get(id)
    if (!capture || capture.owner !== owner)
      fail('VOICE_SESSION', 'Recording expired or was cancelled.', 404)
    return capture
  }
  const summary = (capture: Capture) => ({
    id: capture.id,
    state: capture.state,
    count: capture.count,
    voicedMs: Math.floor(capture.voiced / bytesPerMs),
    durationMs: Math.floor(capture.bytes / bytesPerMs),
    supportsPartial: adapter.supportsPartial,
    partial: capture.partial,
    transcript: capture.result,
    error: capture.error,
  })
  return {
    prune,
    start(owner: string, language: VoiceLanguage) {
      prune()
      if (!adapter.available(language))
        fail('VOICE_SETUP', 'Speech is unavailable for this language.', 503)
      for (const capture of captures.values()) if (capture.owner === owner) discard(capture)
      if (captures.size >= 12)
        fail('VOICE_BUSY', 'The voice service is busy. Try again shortly.', 429)
      const capture: Capture = {
        id: randomUUID(),
        owner,
        language,
        expiry: clock() + sessionTTL,
        chunks: [],
        count: 0,
        bytes: 0,
        voiced: 0,
        lastPreview: 0,
        state: 'receiving',
      }
      captures.set(capture.id, capture)
      return summary(capture)
    },
    push(owner: string, id: string, index: number, bytes: Buffer) {
      const capture = get(owner, id)
      if (capture.state !== 'receiving')
        fail('VOICE_SESSION', 'This recording has already stopped.')
      if (
        !Buffer.isBuffer(bytes) ||
        !bytes.length ||
        bytes.length % 2 ||
        bytes.length > voiceChunkLimit
      )
        fail('AUDIO', 'Send a nonempty chunk of 16-bit PCM audio.', 400)
      if (index < capture.count && capture.chunks[index].equals(bytes)) return summary(capture)
      if (index !== capture.count) fail('CHUNK_ORDER', 'Retry the expected audio chunk.')
      if (capture.bytes + bytes.length > voiceByteLimit)
        fail('AUDIO', 'Recording reached the 30-second limit.', 400)
      capture.expiry = clock() + sessionTTL
      capture.chunks.push(bytes)
      capture.count++
      capture.bytes += bytes.length
      if (containsSpeech(bytes)) capture.voiced += bytes.length
      if (
        adapter.supportsPartial &&
        !capture.preview &&
        capture.voiced >= 16_000 &&
        capture.bytes - capture.lastPreview >= 128_000
      ) {
        const audio = Buffer.concat(capture.chunks)
        capture.lastPreview = capture.bytes
        capture.preview = Promise.resolve()
          .then(() => adapter.recognize(audio, capture.language))
          .then(
            (partial) => {
              if (captures.get(id) === capture && capture.state === 'receiving')
                capture.partial = partial
            },
            () => {},
          )
          .finally(() => {
            capture.preview = undefined
          })
      }
      return summary(capture)
    },
    finish(owner: string, id: string, count: number) {
      const capture = get(owner, id)
      if (count !== capture.count) fail('CHUNK_ORDER', 'Some recording chunks did not arrive.')
      if (capture.state !== 'receiving') return summary(capture)
      if (capture.bytes < 8_000)
        fail('AUDIO', 'Record at least a quarter second before submitting.', 400)
      if (!capture.voiced) fail('SILENCE', 'No speech detected. Record again.', 400)
      capture.state = 'processing'
      capture.expiry = clock() + sessionTTL
      const audio = Buffer.concat(capture.chunks)
      capture.chunks = []
      void (async () => {
        try {
          await capture.preview
          if (captures.get(id) !== capture) return
          capture.result = await adapter.recognize(audio, capture.language)
          capture.state = 'done'
        } catch (error) {
          capture.error = errorResult(error)
          capture.state = 'failed'
        } finally {
          capture.partial = undefined
          capture.expiry = clock() + sessionTTL
        }
      })()
      return summary(capture)
    },
    status(owner: string, id: string) {
      return summary(get(owner, id))
    },
    cancel(owner: string, id: string) {
      discard(get(owner, id))
    },
  }
}
