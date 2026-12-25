import { translate } from './retrieval-ontology.ts'
import { all } from './db.ts'

// Fit a small character n-gram index to the validated vocabulary, once per
// process. Only search candidates can come from the approximate matcher.
const concepts: Record<string, string> = {
  'rice bowl': 'rice',
  'street snack': 'chaat',
  'chocolate dessert': 'chocolate brownie',
  'pani poori': 'pani puri',
  'gol gappe': 'pani puri',
  golgappa: 'pani puri',
  'curried cottage cheese': 'paneer',
  'cottage cheese': 'paneer',
  'south indian crepe': 'dosa',
  'crispy crepe': 'dosa',
  'dum biriyani': 'biryani',
  biriyani: 'biryani',
  'indian pancakes': 'dosa',
  'crunchy snack': 'bhel puri',
  'comfort food': 'khichdi',
  'something crunchy': 'bhel puri',
  'lentil curry': 'dal makhani',
  'sweet tooth': 'gulab jamun',
}
function features(text: string) {
  const bag = new Set<string>()
  for (const word of text.split(/\s+/)) {
    const s = '^' + word + '$'
    for (let i = 2; i < s.length; i++) bag.add(s.slice(i - 2, i + 1))
  }
  return bag
}
function fit() {
  const names = all<{ name: string }>(
    "SELECT DISTINCT json_extract(body,'$.name') name FROM dishes",
  )
  const labels = [...new Set(names.map((r) => r.name.split(' (')[0].toLowerCase()))].sort(
    (a, b) => b.length - a.length,
  )
  const candidates = [...labels, ...Object.keys(concepts)].map((term) => ({
    term,
    grams: features(term),
  }))
  const weights = new Map<string, number>()
  for (const { grams } of candidates)
    for (const key of grams) weights.set(key, (weights.get(key) ?? 0) + 1)
  const weight = (g: string) => Math.log((candidates.length + 1) / (weights.get(g) ?? 1)) + 1
  function norm(s: Set<string>) {
    return Math.sqrt([...s].reduce((n, g) => n + weight(g) ** 2, 0))
  }
  const entries = candidates.map((c) => ({ ...c, norm: norm(c.grams) }))
  return (text: string, approximate: boolean) => {
    const clean = text
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    const exact = entries.find((e) => (' ' + clean + ' ').includes(' ' + e.term + ' '))
    if (exact) return concepts[exact.term] ?? exact.term
    if (!approximate) return
    const input = features(
      clean.replace(/\b(i|a|an|please|some|want|find|me|show|for|like|the)\b/g, ''),
    )
    let score = 0.61,
      result: string | undefined
    const size = norm(input)
    for (const entry of entries) {
      const overlap = [...input].reduce((n, g) => n + (entry.grams.has(g) ? weight(g) ** 2 : 0), 0)
      const cosine = overlap / (size * entry.norm)
      if (cosine > score) {
        score = cosine
        result = concepts[entry.term] ?? entry.term
      }
    }
    return result
  }
}
let index: ReturnType<typeof fit> | undefined
export function dishTerm(text: string, approximate = false) {
  index ??= fit()
  const translated = translate(text)
  return (
    index(text, approximate) ??
    index(translated, approximate) ??
    ((translated !== text.toLowerCase().trim() &&
      /\b(dosa|idli|biryani|paneer|rice|fish|prawn|noodles|egg|thali|khichdi|paratha)\b/.exec(
        translated,
      )?.[0]) ||
      undefined)
  )
}
