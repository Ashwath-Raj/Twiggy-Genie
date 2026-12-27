import { cloud, speech } from './providers/cloud.ts'
import express, { type Express } from 'express'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { knownFamilies } from './retrieval-hybrid.ts'
import { matchMenu } from './discovery/discovery-ocr.ts'
import { translate } from './retrieval-ontology.ts'
import {
  voiceLanguages,
  voiceSessions,
  voiceByteLimit,
  voiceChunkLimit,
  containsSpeech,
  type SpeechAdapter,
  type Transcript,
} from './providers/voice-sessions.ts'
import { fail } from './schema.ts'

const language = z.enum(voiceLanguages)
const directory = (lang: z.infer<typeof language>) =>
  resolve(
    lang !== 'en-IN'
      ? process.env.VOICE_HINGLISH_MODEL_DIR || 'var/voice-small'
      : process.env.VOICE_MODEL_DIR || 'var/voice-model',
  )
async function load(lang: z.infer<typeof language>) {
  const { pipeline } = await import('@huggingface/transformers')
  const local = directory(lang)
  if (!existsSync(local + '/onnx/encoder_model_quantized.onnx'))
    fail('VOICE_SETUP', 'The local speech model is unavailable. Use keyboard input.', 503)
  return pipeline('automatic-speech-recognition', local, {
    device: 'cpu',
    dtype: 'q8',
    local_files_only: true,
    session_options: { intraOpNumThreads: 2, interOpNumThreads: 1 },
  })
}
const models = new Map<string, ReturnType<typeof load>>()
let busy = false
export async function transcribe(
  bytes: Buffer,
  lang: z.infer<typeof language>,
): Promise<Transcript> {
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length < 8000 ||
    bytes.length % 2 ||
    bytes.length > voiceByteLimit
  )
    fail('AUDIO', 'Record between a quarter second and 30 seconds.', 400)
  if (!containsSpeech(bytes)) fail('SILENCE', 'No speech detected. Record again.', 400)
  if (busy) fail('VOICE_BUSY', 'The transcriber is busy. Try again shortly.', 429)
  busy = true
  try {
    if (cloud()) {
      const rawText = await speech(bytes, lang).catch(() =>
        fail('VOICE_UNAVAILABLE', 'Speech recognition unavailable. Please type your request.', 503),
      )
      const roman = /[\u0900-\u0d7f]/u.test(rawText)
      return {
        rawText,
        text: roman ? translate(rawText) : rawText,
        language: lang,
        translated: false,
        script: roman ? 'romanized' : 'latin',
      }
    }
    const pcm = new Float32Array(bytes.length / 2)
    for (let i = 0; i < pcm.length; i++) pcm[i] = bytes.readInt16LE(i * 2) / 32768
    const model = directory(lang)
    const selected =
      models.get(model) ??
      load(lang).catch((e) => {
        models.delete(model)
        throw e
      })
    models.set(model, selected)
    const asr = await selected
    const decode = async (language?: string) => {
      const output = await asr(pcm, { language, task: 'transcribe', max_new_tokens: 96 })
      return (Array.isArray(output) ? output[0].text : output.text).trim()
    }
    // In this runtime leaving the language unset forces English. In bilingual
    // mode actually decode both readings. A catalogue hit can order the drafts,
    // but it is never a purchase decision or a claim about language certainty.
    const primary = await decode(lang === 'hi-IN' ? 'hindi' : 'english')
    const render = (raw: string) => (/[\u0900-\u0d7f]/u.test(raw) ? translate(raw) : raw)
    let rawText = primary
    let text = render(primary)
    let alternate: string | undefined
    if (lang !== 'en-IN') {
      const families = knownFamilies()
      const matched = matchMenu(text, families).length
      if (lang === 'auto' || !matched) {
        const secondary = await decode(lang === 'auto' ? 'hindi' : 'english')
        const other = render(secondary)
        if (other && other.toLowerCase() !== text.toLowerCase()) {
          if (!text || matchMenu(other, families).length > matched) {
            alternate = text || undefined
            text = other
            if (lang === 'auto' || !primary) rawText = secondary
          } else if (lang === 'auto') alternate = other
        }
      }
    }
    if (!text) fail('SILENCE', 'No speech detected. Record again.', 400)
    return {
      text,
      rawText,
      alternate,
      language: lang,
      translated: false,
      script: /[\u0900-\u0d7f]/u.test(rawText) || lang === 'hi-IN' ? 'romanized' : 'latin',
    }
  } finally {
    busy = false
  }
}
export function synthesize(text: string, lang: z.infer<typeof language>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // Genie replies are English even when the request was translated.
    const locale = lang !== 'en-IN' && /[\u0900-\u097f]/u.test(text) ? 'hi' : 'en-in'
    const processHandle = execFile(
      process.env.ESPEAK_BIN || 'espeak-ng',
      ['--stdin', '--stdout', '-v', locale, '-s', locale === 'hi' ? '130' : '160'],
      { encoding: 'buffer', timeout: 8000, maxBuffer: 8 * 1024 * 1024 },
      (e, stdout) => {
        if (e) return reject(Error('Local speech synthesis unavailable'))
        // eSpeak streams unknown lengths. Supply actual PCM lengths for browser decoders.
        const data = stdout.indexOf('data', 12)
        if (data < 0) return reject(Error('Invalid speech audio'))
        stdout.writeUInt32LE(stdout.length - 8, 4)
        stdout.writeUInt32LE(stdout.length - data - 8, data + 4)
        resolve(stdout)
      },
    )
    processHandle.stdin?.on('error', () => {})
    processHandle.stdin?.end(text)
  })
}
const whisper: SpeechAdapter = {
  supportsPartial: true,
  available: (lang) =>
    cloud()
      ? !!(process.env.GROQ_API_KEY || process.env.GOOGLE_AI_API_KEY)
      : existsSync(directory(lang) + '/onnx/encoder_model_quantized.onnx'),
  recognize: transcribe,
}
const voiceCapture = voiceSessions(whisper)
setInterval(voiceCapture.prune, 15_000).unref()

export function splitSpeakableSegments(input: string, maxSegmentChars = 180): string[] {
  if (!Number.isSafeInteger(maxSegmentChars) || maxSegmentChars < 1)
    throw new RangeError('Invalid segment length')
  const cleaned = input.replace(/\s+/g, ' ').trim()
  if (!cleaned) return []
  const sentences = cleaned.split(/(?<=[.!?।])\s+/)
  const segments: string[] = []
  let current = ''
  for (const sentence of sentences) {
    if (!sentence) continue
    if (sentence.length > maxSegmentChars) {
      if (current) {
        segments.push(current)
        current = ''
      }
      const words = sentence.split(' ')
      for (const word of words) {
        if ((current + ' ' + word).trim().length > maxSegmentChars) {
          if (current) segments.push(current)
          // Keep long unbroken text intact across chunks, including surrogate pairs.
          const chars = Array.from(word)
          while (chars.length > maxSegmentChars)
            segments.push(chars.splice(0, maxSegmentChars).join(''))
          current = chars.join('')
        } else {
          current = (current + ' ' + word).trim()
        }
      }
      continue
    }
    if ((current + ' ' + sentence).trim().length > maxSegmentChars) {
      if (current) segments.push(current)
      current = sentence
    } else {
      current = (current + ' ' + sentence).trim()
    }
  }
  if (current) segments.push(current)
  return segments
}

export function mountVoice(app: Express) {
  // 30-second sessions upload one chunk per second and can poll for partial updates.
  app.use(
    '/api/voice/sessions',
    rateLimit({
      windowMs: 60_000,
      limit: 180,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      keyGenerator: (_req, res) => String(res.locals.session),
    }),
  )
  app.post('/api/voice/sessions', (req, res) => {
    const config = z.strictObject({ language }).parse(req.body)
    res.status(201).json(voiceCapture.start(res.locals.session, config.language))
  })
  app.get('/api/voice/sessions/:id', (req, res) =>
    res.json(voiceCapture.status(res.locals.session, z.uuid().parse(req.params.id))),
  )
  app.put(
    '/api/voice/sessions/:id/chunks/:sequence',
    express.raw({ type: 'application/octet-stream', limit: voiceChunkLimit }),
    (req, res) =>
      res.json(
        voiceCapture.push(
          res.locals.session,
          z.uuid().parse(req.params.id),
          z.coerce.number().int().min(0).max(63).parse(req.params.sequence),
          req.body,
        ),
      ),
  )
  app.post('/api/voice/sessions/:id/finish', (req, res) => {
    const { count } = z.strictObject({ count: z.int().min(0).max(64) }).parse(req.body)
    res.json(voiceCapture.finish(res.locals.session, z.uuid().parse(req.params.id), count))
  })
  app.delete('/api/voice/sessions/:id', (req, res) => {
    voiceCapture.cancel(res.locals.session, z.uuid().parse(req.params.id))
    res.json({ ok: true })
  })
  app.use(
    '/api/voice',
    rateLimit({ windowMs: 60000, limit: 40, standardHeaders: 'draft-7', legacyHeaders: false }),
  )
  app.post(
    '/api/voice/transcribe',
    express.raw({ type: 'application/octet-stream', limit: voiceByteLimit }),
    async (req, res) => {
      res.json(await transcribe(req.body, language.parse(req.get('X-Speech-Language') || 'en-IN')))
    },
  )
  app.post('/api/voice/speak', async (req, res) => {
    const { text, lang } = z
      .strictObject({ text: z.string().trim().min(1).max(1500), lang: language })
      .parse(req.body)
    try {
      res.type('audio/wav').send(await synthesize(text, lang))
    } catch {
      fail('VOICE_SETUP', 'Local speech output is unavailable.', 503)
    }
  })
  app.post('/api/voice/speak/stream', async (req, res) => {
    const { text, lang } = z
      .strictObject({ text: z.string().trim().min(1).max(1500), lang: language })
      .parse(req.body)
    const segments = splitSpeakableSegments(text)
    let aborted = false
    res.once('close', () => {
      aborted = true
    })
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('X-Accel-Buffering', 'no')
    res.flushHeaders()
    let delivered = 0
    for (let index = 0; index < segments.length; index++) {
      if (aborted) break
      const segment = segments[index]
      try {
        const audio = await synthesize(segment, lang)
        if (aborted) break
        delivered++
        res.write(
          JSON.stringify({
            type: 'segment',
            index,
            text: segment,
            mimeType: 'audio/wav',
            audioBase64: audio.toString('base64'),
          }) + '\n',
        )
      } catch {
        if (!aborted) {
          res.write(
            JSON.stringify({
              type: 'error',
              index,
              message: 'Local speech segment unavailable.',
            }) + '\n',
          )
        }
      }
    }
    if (!aborted) {
      res.write(JSON.stringify({ type: 'done', count: delivered }) + '\n')
      res.end()
    }
  })
}
