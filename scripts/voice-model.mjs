import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { dirname } from 'node:path'
const revision = '5332fcc35e32a33b86612b9a57a89be7906102b1'
const model = 'Xenova/whisper-tiny'
const sha = {
  'config.json': '2b2e4e519084e0ea028b19b153f95202735a971870d6844aa26e559edd292e94',
  'generation_config.json': '68ac791fcb4999461a313472125042934656240ba1cba7d1c2627fcbb19ac24c',
  'preprocessor_config.json': 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d',
  'tokenizer.json': '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566',
  'tokenizer_config.json': '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce',
  'onnx/encoder_model_quantized.onnx':
    'fd9d995b9dcb0520f0dbf6cf68651af639fc385f594d9d876e69ca2802dc438e',
  'onnx/decoder_model_merged_quantized.onnx':
    '6c0c125986b007d2e3734bec84c18bda0152071b90b87fadac6d7764499927a0',
}
const valid = (file, bytes) => createHash('sha256').update(bytes).digest('hex') === sha[file]
for (const file of Object.keys(sha)) {
  const dest = 'var/voice-model/' + file
  if (
    await readFile(dest)
      .then((b) => valid(file, b))
      .catch(() => false)
  )
    continue
  await mkdir(dirname(dest), { recursive: true })
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(
        'https://huggingface.co/' + model + '/resolve/' + revision + '/' + file + '?download=true',
        { signal: AbortSignal.timeout(180000) },
      )
      if (!r.ok) throw Error('HTTP ' + r.status)
      const bytes = Buffer.from(await r.arrayBuffer())
      if (!valid(file, bytes)) throw Error('Unexpected model file ' + file)
      await writeFile(dest + '.' + process.pid + '.tmp', bytes)
      await rename(dest + '.' + process.pid + '.tmp', dest)
      break
    } catch (e) {
      if (attempt === 3) throw e
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
    }
  }
}
console.log('Whisper Tiny multilingual model ready at ' + revision)
