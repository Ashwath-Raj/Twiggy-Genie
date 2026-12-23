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
const valid = (file, bytes, checksums) =>
  createHash('sha256').update(bytes).digest('hex') === checksums[file]
async function install(model, revision, checksums, directory) {
  for (const file of Object.keys(checksums)) {
    const dest = directory + '/' + file
    if (
      await readFile(dest)
        .then((b) => valid(file, b, checksums))
        .catch(() => false)
    )
      continue
    await mkdir(dirname(dest), { recursive: true })
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await fetch(
          'https://huggingface.co/' +
            model +
            '/resolve/' +
            revision +
            '/' +
            file +
            '?download=true',
          { signal: AbortSignal.timeout(180000) },
        )
        if (!r.ok) throw Error('HTTP ' + r.status)
        const bytes = Buffer.from(await r.arrayBuffer())
        if (!valid(file, bytes, checksums)) throw Error('Unexpected model file ' + file)
        await writeFile(dest + '.' + process.pid + '.tmp', bytes)
        await rename(dest + '.' + process.pid + '.tmp', dest)
        break
      } catch (e) {
        if (attempt === 3) throw e
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)))
      }
    }
  }
  console.log(model + ' ready at ' + revision)
}
await install(model, revision, sha, 'var/voice-model')
await install(
  'Xenova/whisper-small',
  '2d67713f236afa48a18992566e7647f6ca848e13',
  {
    'config.json': '5a6429d21d7a3379dd0861b74510f9f7076f32b563bffc9fcb072482d55ab3be',
    'generation_config.json': '0b7407a4e53a677f826e03c75d409e6f830663932bf43dda3b08c5efa2223279',
    'preprocessor_config.json': 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d',
    'tokenizer_config.json': '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce',
    'tokenizer.json': '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566',
    'onnx/encoder_model_quantized.onnx':
      '969f5ac12974340386bf7a02ea6626003e5e2dee396ffc6ab0eec282bf55ba06',
    'onnx/decoder_model_merged_quantized.onnx':
      'fcfc6100dc7339e7507e10f8b274350be7c4f8d8b575f0293f94cc0e156d6d24',
  },
  'var/voice-small',
)
