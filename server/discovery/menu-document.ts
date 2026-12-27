import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { fail, Fault } from '../schema.ts'

const execute = promisify(execFile)
const maxPages = 5
const imageTypes = ['image/png', 'image/jpeg', 'image/webp']

export async function readMenuUpload(body: Buffer, contentType?: string) {
  if (!Buffer.isBuffer(body) || !contentType)
    fail('MENU_UPLOAD', 'Upload menu images or a PDF.', 415)
  let form: FormData
  try {
    form = await new Response(new Uint8Array(body), {
      headers: { 'Content-Type': contentType },
    }).formData()
  } catch {
    fail('MENU_UPLOAD', 'The upload could not be read.', 400)
  }
  const files = form.getAll('page')
  if (!files.length || files.length > maxPages || files.some((file) => typeof file === 'string'))
    fail('MENU_UPLOAD', 'Choose one PDF or up to five ordered menu images.', 400)
  const input = files as File[]
  if (input.some((file) => !file.size || file.size > 4 * 1024 * 1024))
    fail('MENU_UPLOAD', 'Each input file must be under 4 MB.', 400)
  if (input.length === 1 && input[0].type === 'application/pdf') {
    const document = Buffer.from(await input[0].arrayBuffer())
    return { pages: await rasterize(document), sources: [document] }
  }
  if (input.some((file) => !imageTypes.includes(file.type)))
    fail('MENU_UPLOAD', 'Use PNG, JPEG or WebP images, or upload one PDF on its own.', 415)
  const sources = await Promise.all(
    input.map(async (file) => Buffer.from(await file.arrayBuffer())),
  )
  return { pages: sources, sources }
}

async function rasterize(document: Buffer) {
  if (document.subarray(0, 5).toString() !== '%PDF-')
    fail('MENU_PDF', 'Choose a valid PDF document.', 400)
  const scratch = await mkdtemp(join(tmpdir(), 'twiggy-menu-'))
  try {
    const filename = join(scratch, 'menu.pdf')
    await writeFile(filename, document, { mode: 0o600 })
    const options = {
      timeout: 12_000,
      maxBuffer: 128 * 1024,
      // PDF.js uses embedded and bundled fonts. Do not consult a home directory or host fonts.
      env: { PATH: process.env.PATH, LC_ALL: 'C', DISABLE_SYSTEM_FONTS_LOAD: '1' },
    }
    const renderer = fileURLToPath(new URL('./menu-render.ts', import.meta.url))
    const { stdout } = await execute(
      process.execPath,
      [renderer, filename, scratch, String(maxPages)],
      options,
    )
    if (stdout.trim() === 'PAGE_LIMIT')
      fail('MENU_PDF', 'Choose a PDF with one to five pages.', 400)
    const pages = Number(stdout.trim())
    if (!Number.isInteger(pages) || pages < 1 || pages > maxPages)
      fail('MENU_PDF', 'The PDF could not be read.', 400)
    const files = (await readdir(scratch)).filter((file) => /^page-\d+\.png$/.test(file)).sort()
    if (files.length !== pages) fail('MENU_PDF', 'Some PDF pages could not be read.', 400)
    return await Promise.all(files.map((file) => readFile(join(scratch, file))))
  } catch (error) {
    if (error instanceof Fault) throw error
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      fail('MENU_PDF_SETUP', 'PDF tools are unavailable. Upload menu images instead.', 503)
    fail('MENU_PDF', 'The PDF could not be read. Try an unlocked PDF or upload images.', 400)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}
