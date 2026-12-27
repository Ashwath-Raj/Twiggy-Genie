import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const manifest = JSON.parse(await readFile(new URL('../data/discovery/models.json', import.meta.url), 'utf8'))
const directory = process.env.DISCOVERY_MODELS || 'var/discovery-model'
for (const file of manifest) {
  const target = join(directory, file.path)
  const valid = (bytes) => bytes.length === file.bytes && createHash('sha256').update(bytes).digest('hex') === file.sha256
  if (await readFile(target).then(valid, () => false)) continue
  await mkdir(dirname(target), {recursive: true})
  const tmp = target + '.' + process.pid
  try {
    let buffer
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        // Only immutable OCR objects have a second transport. Both must match
        // the pinned byte count and digest before replacing the installed file.
        const mirror = file.url.replace(
          /^https:\/\/raw\.githubusercontent\.com\/tesseract-ocr\/tessdata_fast\/([a-f0-9]{40})\//,
          'https://cdn.jsdelivr.net/gh/tesseract-ocr/tessdata_fast@$1/',
        )
        const result = await fetch(attempt === 1 ? mirror : file.url, {signal: AbortSignal.timeout(120000)})
        if (!result.ok) throw Error('HTTP ' + result.status)
        buffer = Buffer.from(await result.arrayBuffer())
        if (!valid(buffer)) throw Error('checksum mismatch')
        break
      } catch (error) {
        if (attempt === 2) throw Error('Failed to obtain ' + file.path + ': ' + error.message)
        await new Promise(resolve => setTimeout(resolve, 2000 * (attempt + 1)))
      }
    }
    await writeFile(tmp, buffer)
    await rename(tmp, target)
    console.log('Installed', file.path)
  } finally {
    await rm(tmp, { force: true })
  }
}
