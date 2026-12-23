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
        const result = await fetch(file.url, {signal: AbortSignal.timeout(120000)})
        if (!result.ok) throw Error('HTTP ' + result.status)
        buffer = Buffer.from(await result.arrayBuffer())
        if (!valid(buffer)) throw Error('checksum mismatch')
        break
      } catch (error) {
        if (attempt === 2) throw Error('Failed to obtain ' + file.path + ': ' + error.message)
      }
    }
    await writeFile(tmp, buffer)
    await rename(tmp, target)
    console.log('Installed', file.path)
  } finally {
    await rm(tmp, { force: true })
  }
}
