import { apiRaw, request } from './api'
import type {
  voiceSessions,
  VoiceLanguage,
  Transcript,
} from '../server/providers/voice-sessions.ts'
export type Language = VoiceLanguage
type CaptureState = ReturnType<ReturnType<typeof voiceSessions>['status']>
export async function transcribeAudio(audio: Blob, lang: Language, signal: AbortSignal) {
  if (!audio.size || audio.size > 8 * 1024 * 1024) throw Error('Choose an audio clip under 8 MB.')
  signal.throwIfAborted()
  const context = new AudioContext()
  try {
    let source: AudioBuffer
    try {
      source = await context.decodeAudioData(await audio.arrayBuffer())
    } catch {
      throw Error('This audio file could not be decoded. Try a WAV or MP3 clip.')
    }
    signal.throwIfAborted()
    if (!Number.isFinite(source.duration) || source.duration < 0.25 || source.duration > 30.05)
      throw Error('Choose audio between a quarter second and 30 seconds.')
    const offline = new OfflineAudioContext(
      1,
      Math.min(480000, Math.ceil(source.duration * 16000)),
      16000,
    )
    const input = offline.createBufferSource()
    input.buffer = source
    input.connect(offline.destination)
    input.start()
    const samples = (await offline.startRendering()).getChannelData(0)
    signal.throwIfAborted()
    const pcm = new DataView(new ArrayBuffer(samples.length * 2))
    samples.forEach((v, i) =>
      pcm.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, v)) * 32767), true),
    )
    const response = await apiRaw('voice/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'X-Speech-Language': lang },
      signal,
      body: pcm.buffer,
    })
    const result: Transcript = await response.json()
    return result
  } finally {
    await context.close()
  }
}

export async function recordVoice(
  done: (audio: Blob) => void,
  failed: (error: Error) => void,
  signal: AbortSignal,
) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const release = () => stream.getTracks().forEach((t) => t.stop())
  if (signal.aborted) {
    release()
    signal.throwIfAborted()
  }
  try {
    const recorder = new MediaRecorder(stream)
    const chunks: Blob[] = []
    let failedCapture = false
    const stop = () => {
      if (recorder.state !== 'inactive') recorder.stop()
    }
    const cancel = () => {
      stop()
      release()
    }
    const timer = window.setTimeout(stop, 28000)
    const cleanup = () => {
      clearTimeout(timer)
      release()
      signal.removeEventListener('abort', cancel)
    }
    signal.addEventListener('abort', cancel, { once: true })
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data)
    }
    recorder.onstop = () => {
      cleanup()
      if (!signal.aborted && !failedCapture) done(new Blob(chunks, { type: recorder.mimeType }))
    }
    recorder.onerror = () => {
      failedCapture = true
      cleanup()
      if (!signal.aborted)
        failed(Error('Recording was interrupted. Try again or use an audio file.'))
    }
    try {
      recorder.start()
    } catch (e) {
      cleanup()
      throw e
    }
    return stop
  } catch (e) {
    release()
    throw e
  }
}

export async function streamVoice(
  lang: Language,
  handlers: {
    complete(result: Transcript): void
    partial(text: string): void
    processing(): void
    failed(error: unknown): void
  },
  signal: AbortSignal,
) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } })
  let context: AudioContext | undefined
  let device: AudioWorkletNode | undefined
  let path: string | undefined
  let timer: number | undefined
  let polling: number | undefined
  let finished = false
  let stopRequested = false
  const cleanupCapture = () => {
    clearTimeout(timer)
    stream.getTracks().forEach((track) => track.stop())
    device?.disconnect()
    if (context && context.state !== 'closed') void context.close().catch(() => {})
  }
  function cleanup() {
    finished = true
    cleanupCapture()
    clearInterval(polling)
    signal.removeEventListener('abort', cleanup)
    if (path) void request(path, undefined, 'DELETE').catch(() => {})
  }
  signal.addEventListener('abort', cleanup, { once: true })
  function failed(error: unknown) {
    if (finished) return
    cleanup()
    handlers.failed(error)
  }
  try {
    signal.throwIfAborted()
    context = new AudioContext({ sampleRate: 16000 })
    if (context.sampleRate !== 16000 || !context.audioWorklet)
      throw Error('Microphone streaming is unavailable in this browser. Use an audio file.')
    await context.audioWorklet.addModule('/pcm-capture.js')
    const started = await request('voice/sessions', { language: lang }, 'POST', signal)
    const capture: CaptureState = await started.json()
    path = 'voice/sessions/' + capture.id
    signal.throwIfAborted()
    const source = context.createMediaStreamSource(stream)
    device = new AudioWorkletNode(context, 'twiggy-pcm-capture', { channelCount: 1 })
    const node = device
    let count = 0
    let uploads = Promise.resolve()
    let checking = false
    let stoppedAt = 0
    async function poll() {
      if (checking || finished) return
      checking = true
      try {
        if (stoppedAt && performance.now() - stoppedAt > 45_000)
          throw Error('Transcription timed out. Record again or use an audio file.')
        const response = await request(path!, undefined, 'GET', signal)
        const status: CaptureState = await response.json()
        if (finished) return
        if (status.state === 'failed')
          throw Error(status.error?.message ?? 'Speech recognition failed.')
        if (status.transcript) {
          cleanup()
          handlers.complete(status.transcript)
        } else if (status.partial && !stopRequested) handlers.partial(status.partial.text)
      } catch (error) {
        failed(error)
      } finally {
        checking = false
      }
    }
    node.port.onmessage = ({ data }) => {
      if (finished) return
      if (data === 'stopped') {
        cleanupCapture()
        handlers.processing()
        stoppedAt = performance.now()
        void uploads
          .then(async () => {
            if (finished) return
            await request(path + '/finish', { count }, 'POST', signal)
            await poll()
          })
          .catch(failed)
        return
      }
      if (!(data instanceof ArrayBuffer)) return
      const sequence = count++
      const send = async () => {
        if (finished) return
        const upload = () =>
          apiRaw(path + '/chunks/' + sequence, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: data,
            signal: AbortSignal.any([signal, AbortSignal.timeout(6_000)]),
          })
        try {
          await upload()
        } catch (error) {
          if (finished || signal.aborted) throw error
          await upload()
        }
      }
      uploads = uploads.then(send).catch(failed)
    }
    node.onprocessorerror = () => failed(Error('The microphone stream stopped. Try again.'))
    stream.getAudioTracks()[0]?.addEventListener(
      'ended',
      () => {
        if (!stopRequested) failed(Error('The microphone was disconnected. Try again.'))
      },
      { once: true },
    )
    const stop = () => {
      if (finished || stopRequested) return
      stopRequested = true
      clearTimeout(timer)
      node.port.postMessage('stop')
      timer = window.setTimeout(() => failed(Error('The microphone stopped responding.')), 2000)
    }
    source.connect(node)
    node.connect(context.destination)
    await context.resume()
    signal.throwIfAborted()
    if (capture.supportsPartial) polling = window.setInterval(() => void poll(), 850)
    else
      polling = window.setInterval(() => {
        if (stoppedAt) void poll()
      }, 850)
    timer = window.setTimeout(stop, 28000)
    return stop
  } catch (error) {
    cleanup()
    throw error
  }
}

export function voicePlayer() {
  let version = 0,
    chain = Promise.resolve(),
    audio: HTMLAudioElement | undefined,
    finish: (() => void) | undefined
  const stop = () => {
    version++
    audio?.pause()
    finish?.()
    window.speechSynthesis?.cancel()
    chain = Promise.resolve()
  }
  const say = (value: string, lang: Language, failed: (e: unknown) => void) => {
    const text = value.trim()
    if (!text) return
    const generation = version
    chain = chain
      .then(async () => {
        if (generation !== version) return
        const response = await apiRaw('voice/speak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: text.slice(0, 1500), lang }),
        })
        const blob = await response.blob()
        if (generation !== version) return
        const url = URL.createObjectURL(blob)
        try {
          await new Promise<void>((resolve, reject) => {
            const a = new Audio(url)
            audio = a
            finish = resolve
            a.onended = resolve as () => void
            a.onerror = () => reject(Error('Audio playback failed.'))
            a.play().catch(reject)
          })
        } finally {
          URL.revokeObjectURL(url)
          if (generation === version) {
            audio = undefined
            finish = undefined
          }
        }
      })
      .catch((e) => {
        if (generation === version) failed(e)
      })
  }
  const sayStream = (value: string, lang: Language, failed: (e: unknown) => void) => {
    const text = value.trim()
    if (!text) return
    const generation = version
    chain = chain
      .then(async () => {
        if (generation !== version) return
        const response = await apiRaw('voice/speak/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: text.slice(0, 1500), lang }),
        })
        if (!response.body) throw Error('Streaming speech unavailable.')
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        const playWavBase64 = async (audioBase64: string) => {
          const binary = atob(audioBase64)
          const bytes = new Uint8Array(binary.length)
          for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
          const blob = new Blob([bytes], { type: 'audio/wav' })
          const url = URL.createObjectURL(blob)
          try {
            await new Promise<void>((resolve, reject) => {
              const a = new Audio(url)
              audio = a
              finish = resolve
              a.onended = resolve as () => void
              a.onerror = () => reject(Error('Audio playback failed.'))
              a.play().catch(reject)
            })
          } finally {
            URL.revokeObjectURL(url)
            if (generation === version) {
              audio = undefined
              finish = undefined
            }
          }
        }
        try {
          while (generation === version) {
            const { value: chunk, done } = await reader.read()
            if (done) break
            buffer += decoder.decode(chunk, { stream: true })
            const lines = buffer.split('\n')
            buffer = lines.pop() ?? ''
            for (const line of lines) {
              if (!line.trim() || generation !== version) continue
              const event = JSON.parse(line) as {
                type: string
                audioBase64?: string
                message?: string
              }
              if (event.type === 'segment' && event.audioBase64) {
                await playWavBase64(event.audioBase64)
              } else if (event.type === 'error') {
                failed(Error(event.message ?? 'Speech segment unavailable.'))
              }
            }
          }
        } finally {
          await reader.cancel().catch(() => {})
        }
      })
      .catch((e) => {
        if (generation === version) failed(e)
      })
  }
  return { stop, say, sayStream }
}
