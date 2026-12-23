import express, { type Express } from 'express'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { fail } from './schema.ts'

const language = z.enum(['en-IN', 'hi-IN'])
const directory = (lang: z.infer<typeof language>) =>
  resolve(
    lang === 'hi-IN'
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
export async function transcribe(bytes: Buffer, lang: z.infer<typeof language>) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 8000 || bytes.length % 2 || bytes.length > 960000)
    fail('AUDIO', 'Record between a quarter second and 30 seconds.', 400)
  if (busy) fail('VOICE_BUSY', 'The transcriber is busy. Try again shortly.', 429)
  busy = true
  try {
    const pcm = new Float32Array(bytes.length / 2)
    let power = 0
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = bytes.readInt16LE(i * 2) / 32768
      power += pcm[i] * pcm[i]
    }
    if (power / pcm.length < 0.000001) fail('SILENCE', 'No speech detected. Record again.', 400)
    const selected =
      models.get(lang) ??
      load(lang).catch((e) => {
        models.delete(lang)
        throw e
      })
    models.set(lang, selected)
    const asr = await selected
    // Keep familiar catalogue spellings editable even when the user mixes Hindi and English.
    const result = await asr(pcm, { language: 'english', task: 'transcribe', max_new_tokens: 96 })
    const text = (Array.isArray(result) ? result[0].text : result.text).trim()
    if (!text) fail('SILENCE', 'No speech detected. Record again.', 400)
    return {
      text,
      language: lang,
      translated: false,
      script: lang === 'hi-IN' ? 'romanized' : 'latin',
    }
  } finally {
    busy = false
  }
}
export function synthesize(text: string, lang: z.infer<typeof language>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // Genie replies are English even when the request was translated.
    const locale = lang === 'hi-IN' && /[\u0900-\u097f]/u.test(text) ? 'hi' : 'en-in'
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
export function mountVoice(app: Express) {
  app.use(
    '/api/voice',
    rateLimit({ windowMs: 60000, limit: 40, standardHeaders: 'draft-7', legacyHeaders: false }),
  )
  app.post(
    '/api/voice/transcribe',
    express.raw({ type: 'application/octet-stream', limit: 960000 }),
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
}
