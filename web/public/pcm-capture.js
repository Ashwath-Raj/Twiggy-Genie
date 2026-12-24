class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.allocate()
    this.stopped = false
    this.port.onmessage = ({ data }) => {
      if (data !== 'stop' || this.stopped) return
      this.stopped = true
      this.flush()
      this.port.postMessage('stopped')
    }
  }

  allocate() {
    this.chunk = new DataView(new ArrayBuffer(32_000))
    this.written = 0
  }

  flush() {
    if (!this.written) return
    const samples = this.chunk.buffer.slice(0, this.written)
    this.port.postMessage(samples, [samples])
    this.allocate()
  }

  process(inputs) {
    if (this.stopped) return false
    const channel = inputs[0]?.[0]
    if (!channel) return true
    for (const sample of channel) {
      this.chunk.setInt16(this.written, Math.round(Math.max(-1, Math.min(1, sample)) * 32767), true)
      this.written += 2
      if (this.written === this.chunk.byteLength) this.flush()
    }
    return true
  }
}

registerProcessor('twiggy-pcm-capture', PcmCapture)
