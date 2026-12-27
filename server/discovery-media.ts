import { cloud, vision } from './providers/cloud.ts'
import { z } from 'zod'
import { one, tx } from './db.ts'
import { mutationJob } from './persistence/mutation-jobs.ts'
import { createHash } from 'node:crypto'
import { extractMenu, saveMenuDraft } from './discovery/menu-drafts.ts'
import sharp from 'sharp'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { encodePhoto } from './retrieval-model.ts'
import { familyName } from './retrieval-ontology.ts'
import { knownFamilies } from './retrieval-hybrid.ts'
import { matchMenu, readMenuPages, type MenuLanguage } from './discovery/discovery-ocr.ts'
import { search, type Item } from './catalogue.ts'
import { readMenuUpload } from './discovery/menu-document.ts'
import { fail } from './schema.ts'

const photos: string[] = JSON.parse(
  readFileSync(new URL('../data/discovery/photos.json', import.meta.url), 'utf8'),
)
type Match = {
  family: string
  score: number
  evidence:
    | { kind: 'vision_label' }
    | { kind: 'vision_reference'; similarity: number }
    | { kind: 'ocr_name'; line: string }
}

async function referencePhotos() {
  const root = existsSync('dist/food1.webp') ? 'dist' : 'web/public'
  const output: { family: string; embedding: number[] }[] = []
  for (let i = 0; i < photos.length; i++) {
    // This decorative sprite cell is generic fried rice. The exact families have their own cells.
    if (photos[i] === 'Fried Rice') continue
    const image = sharp(resolve(root, 'food' + (1 + Math.floor(i / 16)) + '.webp'))
    const { width, height } = await image.metadata()
    const w = Math.floor(width! / 4),
      h = Math.floor(height! / 4)
    const crop = await image
      .extract({ left: (i % 4) * w, top: (Math.floor(i / 4) % 4) * h, width: w, height: h })
      .png()
      .toBuffer()
    output.push({ family: photos[i], embedding: await encodePhoto(crop) })
  }
  return output
}

let reference: ReturnType<typeof referencePhotos> | undefined
function cosine(a: number[], b: number[]) {
  let dot = 0,
    an = 0,
    bn = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    an += a[i] * a[i]
    bn += b[i] * b[i]
  }
  return dot / Math.sqrt(an * bn)
}
async function imageBuffer(buffer: Buffer) {
  try {
    const decoder = sharp(buffer, { limitInputPixels: 12_000_000, failOn: 'warning', pages: 1 })
    const meta = await decoder.metadata()
    if (!['png', 'webp', 'jpeg'].includes(meta.format ?? '') || (meta.pages && meta.pages > 1))
      throw Error('Unsupported image')
    return await decoder
      .rotate()
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: 'white' })
      .png()
      .toBuffer()
  } catch {
    return fail('IMAGE', 'Choose a valid PNG, JPEG or WebP up to 4 MB and 12 megapixels.', 400)
  }
}

const photoMinimum = 0.56
const photoSpread = 0.1
async function visualMatches(image: Buffer): Promise<Match[]> {
  if (cloud()) {
    const labels = await vision(
      image,
      'Identify up to 4 likely food names in English, most likely first. Return {"foods":[]} for unrelated images.',
    )
      .then((v) => z.object({ foods: z.array(z.string().max(80)).max(4) }).parse(v).foods)
      .catch(() =>
        fail('VISION_UNAVAILABLE', 'Photo recognition unavailable. Try searching by name.', 503),
      )
    return matchMenu(labels.join('\n'), knownFamilies()).map(({ family }, i) => ({
      family,
      score: 1 / (i + 1),
      evidence: { kind: 'vision_label' },
    }))
  }
  reference ??= referencePhotos().catch((e) => {
    reference = undefined
    throw e
  })
  const embedding = await encodePhoto(image)
  const ranked = (await reference)
    .map(({ family, embedding: ref }) => ({ family, similarity: cosine(ref, embedding) }))
    .sort((a, b) => b.similarity - a.similarity || a.family.localeCompare(b.family))
  const floor = Math.max(photoMinimum, (ranked[0]?.similarity ?? 1) - photoSpread)
  return ranked
    .filter((r) => r.similarity >= floor)
    .map(({ family, similarity }) => ({
      family,
      score: similarity,
      evidence: { kind: 'vision_reference', similarity },
    }))
}

let busy = false
export function imageSearch(
  uid: number,
  mode: 'menu' | 'photo',
  buffer: Buffer,
  language: MenuLanguage = 'eng',
  save = false,
  key?: string,
) {
  const files = { pages: [buffer], sources: [buffer] }
  if (mode === 'menu' && save) return saveSearch(uid, 'menu-image', files, language, key)
  return searchImages(uid, mode, async () => files, language)
}
export async function menuSearch(
  uid: number,
  body: Buffer,
  type: string | undefined,
  language: MenuLanguage,
  save: boolean,
  key?: string,
) {
  if (!save) return searchImages(uid, 'menu', () => readMenuUpload(body, type), language)
  return saveSearch(uid, 'menu-document', await readMenuUpload(body, type), language, key)
}

// Coalesce only overlapping recovery reads after receipt and owner validation.
// Do not cache a previous result across changes to policy or inventory.
const recoveringMenus = new Map<string, ReturnType<typeof searchImages>>()

async function saveSearch(
  uid: number,
  operation: string,
  files: { pages: Buffer[]; sources: Buffer[] },
  language: MenuLanguage,
  key?: string,
) {
  const input = {
    language,
    sources: files.sources.map((source) => createHash('sha256').update(source).digest('hex')),
  }
  const recognize = () => searchImages(uid, 'menu', async () => files, language)
  return mutationJob(
    uid,
    operation,
    key,
    input,
    async (complete) => {
      const result = await recognize()
      if (!result.menu) throw Error('OCR result missing')
      const menu = result.menu
      const draftId = tx(() => {
        const id = saveMenuDraft(uid, menu)
        complete({ draftId: id })
        return id
      })
      return { ...result, draftId }
    },
    async ({ draftId }: { draftId: string }) => {
      if (!one('SELECT 1 FROM menu_drafts WHERE id=? AND uid=?', draftId, uid))
        fail('NOT_FOUND', 'The saved menu draft was removed.', 404)
      const ownerDraft = JSON.stringify([uid, draftId])
      let current = recoveringMenus.get(ownerDraft)
      if (!current) {
        current = recognize().finally(() => recoveringMenus.delete(ownerDraft))
        recoveringMenus.set(ownerDraft, current)
      }
      const result = await current
      if (!one('SELECT 1 FROM menu_drafts WHERE id=? AND uid=?', draftId, uid))
        fail('NOT_FOUND', 'The saved menu draft was removed.', 404)
      return { ...result, draftId }
    },
  )
}

async function searchImages(
  uid: number,
  mode: 'menu' | 'photo',
  upload: () => Promise<{ pages: Buffer[]; sources: Buffer[] }>,
  language: MenuLanguage,
) {
  if (busy) fail('BUSY', 'Another image is being processed. Try again shortly.', 429)
  busy = true
  try {
    const { pages, sources } = await upload()
    const normalized = await Promise.all(pages.map(imageBuffer))
    const ocr = mode === 'menu' ? await readMenuPages(normalized, language) : undefined
    const ranked: Match[] = ocr
      ? ocr.confidence >= 40
        ? matchMenu(
            ocr.pages
              .filter(({ confidence }) => confidence >= 40)
              .map(({ text }) => text)
              .join('\n'),
            knownFamilies(),
          ).map(({ family, line }) => ({
            family,
            score: 1,
            evidence: { kind: 'ocr_name', line },
          }))
        : []
      : await visualMatches(normalized[0])
    // Check the current menu and the authenticated user's hard limits after inference.
    const live = new Map<string, Item>()
    for (const dish of search(uid, {}, Number.MAX_SAFE_INTEGER).dishes) {
      const family = familyName(dish.name)
      if (!live.has(family)) live.set(family, dish)
    }
    const hits = ranked
      .flatMap((r) => {
        const dish = live.get(r.family)
        return dish ? [{ ...r, dish }] : []
      })
      .slice(0, mode === 'photo' ? 6 : 30)
    const unknownReason = hits.length
      ? undefined
      : ranked.length
        ? 'No close matches are currently available within your delivery, diet and budget limits.'
        : mode === 'photo'
          ? 'No close catalogue image match. Try a clear photo of one dish, or search by name.'
          : 'No menu names were recognized reliably. Try a sharper screenshot or another text language.'
    const menu =
      ocr &&
      extractMenu(ocr.pages, {
        language,
        confidence: ocr.confidence,
        checksum: createHash('sha256')
          .update(
            sources.length === 1
              ? sources[0]
              : JSON.stringify(
                  sources.map((source) => createHash('sha256').update(source).digest('hex')),
                ),
          )
          .digest('hex'),
      })
    return {
      mode,
      hits,
      menu,
      draftId: undefined as string | undefined,
      text: ocr?.text,
      ocr: ocr
        ? { scripts: ocr.scripts, confidence: ocr.confidence, language: ocr.language }
        : undefined,
      unknownReason,
      backend: cloud()
        ? 'Gemini Flash Lite'
        : mode === 'menu'
          ? 'Tesseract local OCR'
          : 'CLIP ViT-B/32 image cosine',
    }
  } finally {
    busy = false
  }
}
