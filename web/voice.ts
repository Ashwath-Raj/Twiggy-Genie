import { apiRaw } from './api'
export type Language = 'en-IN' | 'hi-IN'
export async function recordVoice(
  lang: Language,
  done: (text: string) => void,
  failed: (message: string) => void,
  ended: () => void,
) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  let recorder: MediaRecorder
  try {
    recorder = new MediaRecorder(stream)
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop())
    throw e
  }
  const chunks: Blob[] = []
  const stop = () => {
    if (recorder.state !== 'inactive') recorder.stop()
  }
  const timer = window.setTimeout(stop, 29000)
  recorder.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data)
  }
  recorder.onstop = async () => {
    clearTimeout(timer)
    stream.getTracks().forEach((t) => t.stop())
    const context = new AudioContext()
    try {
      const source = await context.decodeAudioData(
        await new Blob(chunks, { type: recorder.mimeType }).arrayBuffer(),
      )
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
      const pcm = new ArrayBuffer(samples.length * 2),
        view = new DataView(pcm)
      samples.forEach((v, i) =>
        view.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, v)) * 32767), true),
      )
      const r = await apiRaw('voice/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Speech-Language': lang },
        body: pcm,
      })
      done((await r.json()).text)
    } catch (e) {
      failed(e instanceof Error ? e.message : 'Could not transcribe this recording.')
    } finally {
      await context.close()
      ended()
    }
  }
  try {
    recorder.start()
  } catch (e) {
    clearTimeout(timer)
    stream.getTracks().forEach((t) => t.stop())
    throw e
  }
  return stop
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
