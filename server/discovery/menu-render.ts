import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, sep } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'
import { AnnotationMode, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

const directory = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
const asset = (segment: string) => join(directory, segment) + sep
const file = process.argv[2]
const output = process.argv[3]
const pageLimit = Number(process.argv[4])
const edge = 1600

const job = getDocument({
  data: new Uint8Array(await readFile(file)),
  cMapUrl: asset('cmaps'),
  standardFontDataUrl: asset('standard_fonts'),
  wasmUrl: asset('wasm'),
  useWorkerFetch: false,
  useSystemFonts: false,
  enableXfa: false,
  stopAtErrors: true,
  maxImageSize: 32_000_000,
  canvasMaxAreaInBytes: 32_000_000,
  verbosity: 0,
})
try {
  const document = await job.promise
  if (document.numPages < 1 || document.numPages > pageLimit) {
    process.stdout.write('PAGE_LIMIT')
  } else {
    for (let index = 1; index <= document.numPages; index++) {
      const page = await document.getPage(index)
      const dimensions = page.getViewport({ scale: 1 })
      const largest = Math.max(dimensions.width, dimensions.height)
      if (!Number.isFinite(largest) || largest <= 0) throw Error('Invalid PDF page dimensions.')
      const viewport = page.getViewport({ scale: edge / largest })
      const canvas = createCanvas(
        Math.max(1, Math.ceil(viewport.width)),
        Math.max(1, Math.ceil(viewport.height)),
      )
      // The Node canvas implements the rendering operations used by PDF.js.
      await page.render({
        canvas: canvas as unknown as Parameters<typeof page.render>[0]['canvas'],
        viewport,
        annotationMode: AnnotationMode.ENABLE,
        background: 'white',
      }).promise
      await writeFile(join(output, 'page-' + index + '.png'), await canvas.encode('png'), {
        mode: 0o600,
        flag: 'wx',
      })
      page.cleanup()
    }
    process.stdout.write(String(document.numPages))
  }
} finally {
  await job.destroy()
}
