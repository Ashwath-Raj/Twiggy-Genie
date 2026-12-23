import { resolve } from 'node:path'
import { createWorker, OEM, PSM } from 'tesseract.js'
import { z } from 'zod'
import { normalizeTerms, translate } from './retrieval-ontology.ts'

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

export async function readMenu(image: Buffer, language: MenuLanguage) {
  const worker = await createWorker(language === 'auto' ? languages : [language], OEM.LSTM_ONLY, {
    langPath,
    gzip: false,
    cacheMethod: 'none',
  })
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT })
    const { data } = await worker.recognize(image)
    const text = data.text.slice(0, 3000)
    return {
      text,
      language,
      scripts: recognizedScripts(text),
      confidence: Math.round(data.confidence),
    }
  } finally {
    await worker.terminate()
  }
}
