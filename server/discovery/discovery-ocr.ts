import { cloud, vision } from '../providers/cloud.ts'
import { fail } from '../schema.ts'
import { type MenuLine, type MenuPage } from './menu-layout.ts'
import sharp from 'sharp'
import { resolve } from 'node:path'
import { createWorker, OEM, PSM, type Line } from 'tesseract.js'
import { z } from 'zod'
import { normalizeTerms, translate } from '../retrieval-ontology.ts'

export const menuLanguage = z.enum(['auto', 'eng', 'hin', 'tam', 'kan', 'tel', 'mar', 'ben'])
export type MenuLanguage = z.infer<typeof menuLanguage>
const languages = ['eng', 'hin', 'tam', 'kan', 'tel', 'mar', 'ben']
const langPath = resolve(process.env.DISCOVERY_MODELS || 'var/discovery-model', 'ocr')

const scripts = [
  ['Devanagari', /\p{Script=Devanagari}/gu],
  ['Tamil', /\p{Script=Tamil}/gu],
  ['Kannada', /\p{Script=Kannada}/gu],
  ['Telugu', /\p{Script=Telugu}/gu],
  ['Bengali', /\p{Script=Bengali}/gu],
  ['Latin', /\p{Script=Latin}/gu],
] as const

export function recognizedScripts(text: string) {
  return scripts.flatMap(([script, pattern]) =>
    (text.match(pattern)?.length ?? 0) >= 3 ? [script] : [],
  )
}

export function matchMenu(text: string, families: string[]) {
  const terms = families
    .map((family) => ({ family, plain: normalizeTerms(family), translated: translate(family) }))
    .sort((a, b) => b.plain.length - a.plain.length || a.family.localeCompare(b.family))
  const matched = new Map<string, string>()
  const contains = (line: string, term: string) => !!term && line.includes(' ' + term + ' ')
  for (const line of text.split(/\r?\n/)) {
    let plain = ' ' + normalizeTerms(line) + ' '
    let translated = ' ' + translate(line) + ' '
    for (const term of terms) {
      if (!contains(plain, term.plain) && !contains(translated, term.translated)) continue
      if (!matched.has(term.family)) matched.set(term.family, line.trim().slice(0, 160))
      // Consume each matched phrase from the line. Prevent a shorter family name
      // from echoing inside a distinct longer menu entry.
      plain = plain.replaceAll(' ' + term.plain + ' ', ' ')
      translated = translated.replaceAll(' ' + term.translated + ' ', ' ')
    }
  }
  return [...matched].map(([family, line]) => ({ family, line }))
}

function OCRLines(line: Line, block: number, width: number): MenuLine[] {
  const words = line.words.filter((word) => word.text.trim()).sort((a, b) => a.bbox.x0 - b.bbox.x0)
  if (!words.length)
    return [
      { text: line.text.trim(), confidence: Math.round(line.confidence), bounds: line.bbox, block },
    ]
  const sizes = words
    .map((word) => (word.bbox.x1 - word.bbox.x0) / Math.max(1, word.text.length))
    .sort((a, b) => a - b)
  const space = Math.max(width * 0.07, sizes[Math.floor(sizes.length / 2)] * 5)
  const runs = [[words[0]]]
  for (let i = 1; i < words.length; i++) {
    if (words[i].bbox.x0 - words[i - 1].bbox.x1 >= space) runs.push([])
    runs.at(-1)!.push(words[i])
  }
  return runs.map((run) => {
    const priceStart = run.findLastIndex((word) => /\p{Nd}/u.test(word.text))
    const pricePrefix =
      priceStart > 0 && /^(?:₹|[a-z]{2,3}|\$|€|£)\.?$/iu.test(run[priceStart - 1].text)
    const boundary =
      pricePrefix && /^(?:₹|Rs\.?|INR|USD|EUR|GBP|\$|€|£)$/iu.test(run[priceStart - 1].text)
        ? priceStart - 1
        : priceStart
    const score = (list: Line['words']) =>
      Math.round(Math.min(...list.map((word) => word.confidence)))
    return {
      text: run
        .map((word) => word.text)
        .join(' ')
        .slice(0, 300),
      confidence: score(run),
      nameConfidence: boundary > 0 ? score(run.slice(0, boundary)) : undefined,
      priceConfidence: boundary > 0 ? score(run.slice(boundary)) : undefined,
      bounds: {
        x0: run[0].bbox.x0,
        x1: run.at(-1)!.bbox.x1,
        y0: Math.min(...run.map((word) => word.bbox.y0)),
        y1: Math.max(...run.map((word) => word.bbox.y1)),
      },
      block,
    }
  })
}
export async function readMenuPages(images: Buffer[], language: MenuLanguage) {
  if (cloud()) {
    const pages: MenuPage[] = []
    const coordinate = z.number().min(0).max(1000)
    const schema = z.object({
      lines: z
        .array(
          z.object({
            text: z.string().trim().min(1).max(300),
            confidence: z.number().int().min(0).max(100),
            box: z.tuple([coordinate, coordinate, coordinate, coordinate]),
          }),
        )
        .max(240),
    })
    for (const image of images) {
      const { width, height } = await sharp(image).metadata()
      const data = await vision(
        image,
        'Transcribe menu in original script, language hint ' +
          language +
          '. Keep dish and price together. Return {"lines":[{"text":"verbatim row","confidence":0,"box":[top,left,bottom,right]}]}. Estimate confidence 0-100, coordinates normalized 0-1000. No inferred items.',
      )
        .then((v) => schema.parse(v))
        .catch(() =>
          fail('OCR_UNAVAILABLE', 'Menu recognition unavailable. Please try later.', 503),
        )
      const lines = data.lines.flatMap(
        ({ text, confidence, box: [top, left, bottom, right] }, block) =>
          right > left && bottom > top
            ? [
                {
                  text,
                  confidence,
                  block,
                  bounds: {
                    x0: Math.round((left * width) / 1000),
                    y0: Math.round((top * height) / 1000),
                    x1: Math.round((right * width) / 1000),
                    y1: Math.round((bottom * height) / 1000),
                  },
                },
              ]
            : [],
      )
      pages.push({
        page: pages.length + 1,
        width,
        height,
        lines,
        text: lines
          .filter((l) => l.confidence >= 40)
          .map((l) => l.text)
          .join('\n')
          .slice(0, 6000),
        confidence: Math.round(
          lines.reduce((n, l) => n + l.confidence, 0) / Math.max(1, lines.length),
        ),
      })
    }
    const text = pages.map((p) => p.text).join('\n\n')
    return {
      pages,
      text,
      language,
      scripts: recognizedScripts(text),
      confidence: Math.round(pages.reduce((s, p) => s + p.confidence, 0) / pages.length),
    }
  }
  const recognitionLanguages =
    language === 'auto' ? languages : language === 'eng' ? ['eng'] : [language, 'eng']
  const worker = await createWorker(recognitionLanguages, OEM.LSTM_ONLY, {
    langPath,
    gzip: false,
    cacheMethod: 'none',
  })
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO })
    const pages: MenuPage[] = []
    for (const [index, image] of images.entries()) {
      const { width, height } = await sharp(image).metadata()
      const { data } = await worker.recognize(image, {}, { blocks: true, text: true })
      pages.push({
        page: index + 1,
        width,
        height,
        text: data.text.slice(0, 6000),
        confidence: Math.round(data.confidence),
        lines: (data.blocks ?? [])
          .flatMap((block, i) =>
            block.paragraphs.flatMap((paragraph) =>
              paragraph.lines.flatMap((line) => OCRLines(line, i, width)),
            ),
          )
          .filter((line) => line.text)
          .slice(0, 240),
      })
    }
    const text = pages.map((page) => page.text).join('\n\n')
    return {
      text,
      language,
      pages,
      scripts: recognizedScripts(text),
      confidence: Math.round(pages.reduce((sum, page) => sum + page.confidence, 0) / pages.length),
    }
  } finally {
    await worker.terminate()
  }
}
