import { apiRaw } from './api'
export type Language = 'en-IN' | 'hi-IN'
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
    const result: { text: string } = await response.json()
    return result.text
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
  return { stop, say }
}
