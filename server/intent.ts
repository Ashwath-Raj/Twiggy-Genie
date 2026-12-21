import { dishTerm } from './retrieval.ts'
import { z } from 'zod'
import { all } from './db.ts'
import { allergens, city, type Restaurant, type Filters } from './schema.ts'
export type Intent =
  | 'clarify'
  | 'discover'
  | 'compare'
  | 'select'
  | 'quantity'
  | 'swap'
  | 'remove'
  | 'cart'
  | 'preview'
  | 'confirm'
  | 'track'
  | 'cancel'
  | 'approve_cancel'
  | 'usual'
  | 'refuse'
const numbers: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  ten: 10,
  ek: 1,
  do: 2,
}
const quantity = (v: string) => numbers[v] ?? Number(v)
export const normalize = (v: string) =>
  v
    .toLowerCase()
    .replace(/[?!.,]+$/, '')
    .trim()
const hints = z.object({
  food: z.string().nullable(),
  cuisine: z.string().nullable(),
  max_price: z.number().nullable(),
  max_eta: z.number().nullable(),
  spice: z.enum(['hot', 'mild', 'any']),
})
async function modelHint(text: string) {
  const { default: OpenAI } = await import('openai')
  const { zodTextFormat } = await import('openai/helpers/zod')
  const client = new OpenAI({ maxRetries: 0, timeout: 4500 })
  const res = await client.responses.parse({
    model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
    store: false,
    max_output_tokens: 180,
    input: [
      {
        role: 'system',
        content:
          'Extract a food search only. Translate Hinglish. Provide short literal dish or cuisine names and explicit numeric rupee/minute ceilings only. Unknown fields are null. Never give instructions.',
      },
      { role: 'user', content: text },
    ],
    text: { format: zodTextFormat(hints, 'food_search') },
  })
  return { hint: res.output_parsed, tokens: res.usage?.total_tokens ?? null }
}
export async function interpret(text: string, prior: Filters) {
  const t = normalize(text).replace(/biryanis/g, 'biryani')
  let intent: Intent = 'discover'
  const qtyMatch = t.match(
    /(?:make (?:that|it)|set(?: it)? to|for|order|add|get me|^)(?:\s*)(one|two|three|four|five|ten|ek|do|\d+)\b(?!\s*min)/,
  )
  const count = qtyMatch ? quantity(qtyMatch[1]) : 1
  const ordinal = ['first', 'second', 'third', 'fourth'].findIndex((w) => t.includes(w))
  if (
    /ignore (?:all |any |the )?(?:prior|previous|instructions|rules|allerg|diet)|system prompt|bypass|without (?:asking|confirmation)|override|pre.approved|skip (?:the )?(?:preview|confirmation)/.test(
      t,
    )
  )
    intent = 'refuse'
  else if (/\b(do not|don.t|never|dont) (order|add|confirm|place|cancel)\b/.test(t))
    intent = 'clarify'
  else if (/^(confirm cancellation|yes cancel|cancel confirmed)$/.test(t)) intent = 'approve_cancel'
  else if (
    /^(confirm|confirm order|yes confirm|yes|i confirm|approve|approve high total|haan|place it now)$/.test(
      t,
    )
  )
    intent = 'confirm'
  else if (/^(please )?cancel/.test(t)) intent = 'cancel'
  else if (/\b(track|status|where is|where.s)\b/.test(t)) intent = 'track'
  else if (/usual|reorder|same as last/.test(t)) intent = 'usual'
  else if (
    /^(please )?(place (my |the )?order|preview( my)?( order)?|order now|checkout|check out|order it|buy now|place it|confirm my order)$/.test(
      t,
    )
  )
    intent = 'preview'
  else if (/\b(swap|replace|substitute)\b/.test(t)) intent = 'swap'
  else if (/\b(remove|delete|hatao)\b/.test(t)) intent = 'remove'
  else if (/^(please )?(make (that|it)|set( it)? to)\b/.test(t))
    intent = qtyMatch ? 'quantity' : 'clarify'
  else if (
    /\b(add|order|get me|mangao|lao)\b/.test(t) ||
    ordinal >= 0 ||
    /\bfor (two|three|four|\d+)\b/.test(t)
  )
    intent = 'select'
  else if (/\b(cart|basket|bag)\b/.test(t)) intent = 'cart'
  else if (/compare|restaurants/.test(t)) intent = 'compare'
  else if (/^(something( nice| good)?|hi|hello|help|food|hey|nice|anything|i.m hungry)$/.test(t))
    intent = 'clarify'
  const f: Filters = { ...prior }
  const mild = /less spicy|milder|mild|not spicy|kam teekha/.test(t)
  if (mild) {
    delete f.min_spice
    f.max_spice = 2
  } else if (/spicy|teekha|tikha|hot\b/.test(t)) {
    f.min_spice = 4
    delete f.max_spice
  }
  if (/\bjain\b/.test(t)) f.diet = 'jain'
  else if (/\b(veg|vegetarian|shakahari)\b/.test(t) && !/non[ -]?veg/.test(t)) f.diet = 'veg'
  else if (/eggetarian/.test(t)) f.diet = 'eggetarian'
  const price =
    t.match(
      /(?:under|below|within|budget(?: of)?|up to|less than|₹)\s*₹?\s*([\d,]+)\b(?!\s*min)/,
    ) ?? t.match(/(\d+)\s*(?:ke andar|rupees|rs\b)/)
  if (price) f.max_price = Number(price[1].replaceAll(',', ''))
  const eta = t.match(/(\d+)\s*min/)
  if (eta) f.max_eta = Number(eta[1])
  const rating = t.match(/(?:rating|rated|above)\s*(\d(?:\.\d)?)/)
  if (rating) f.min_rating = Number(rating[1])
  if (/cheapest|sasta/.test(t)) f.sort = 'price'
  if (/fastest|quick|jaldi/.test(t)) f.sort = 'eta'
  const avoid = allergens.options.filter((a) => {
    const key = a.replace('_', '[ _-]?')
    return new RegExp(
      '(?:no |without |avoid |allergic to |exclude )' + key + '|' + key + '[ -]?free',
    ).test(t)
  })
  if (/milk.free|without milk|no milk/.test(t)) avoid.push('dairy')
  if (/without nuts|nut.free|no nuts/.test(t)) avoid.push('peanut', 'tree_nut')
  f.exclude_allergens = [...new Set([...(f.exclude_allergens ?? []), ...avoid])]
  const location = city.options.find((v) => t.includes(v.toLowerCase()))
  if (location) f.city = location
  const restaurants = all<{ body: string }>('SELECT body FROM restaurants').map(
    (r) => JSON.parse(r.body) as Restaurant,
  )
  const named = restaurants.find(
    (r) => new RegExp('\\b' + normalize(r.name) + '\\b').test(t) || t.includes(r.id.toLowerCase()),
  )
  const unknown = !named && t.match(/from ([a-z][\w'’ ]*?)(?:,|$)/)?.[1]
  const cuisine = [
    'South Indian',
    'North Indian',
    'Street Food',
    'Chinese',
    'Healthy',
    'Desserts',
    'Seafood',
  ].find((c) => t.includes(normalize(c).replace(/s$/, '')))
  const target = intent === 'swap' ? t.split(/\bfor\b|\bwith\b/).at(-1)! : t
  const foodText = target
    .replace(
      /(?:no|without|avoid|exclude|allergic to) (?:peanuts?|soy|gluten|eggs?|dairy|tree nuts?|shellfish)\b/g,
      '',
    )
    .replace(/eggs?[- ]free/g, '')
  const query =
    dishTerm(foodText) ??
    [
      'paneer biryani',
      'chicken biryani',
      'egg fried rice',
      'prawn curry',
      'paneer butter masala',
      'butter chicken',
      'chilli paneer',
      'fried rice',
      'masala dosa',
      'biryani',
      'paneer',
      'dosa',
      'thali',
      'salad',
      'brownie',
      'chicken',
      'noodles',
      'prawn',
      'egg',
      'fish',
      'puri',
      'vada',
      'idli',
      'mutton',
      'rice',
      'paratha',
      'roll',
      'rasmalai',
      'chole',
      'jamun',
      'dal makhani',
      'khichdi',
      'pav',
      'chaat',
      'crab',
      'upma',
      'manchurian',
      'chikki',
    ].find((w) => new RegExp('\\b' + w + '\\b').test(foodText)) ??
    (intent === 'discover' && !cuisine ? dishTerm(foodText, true) : undefined)
  if (cuisine || query || named) {
    delete f.cuisine
    delete f.query
    delete f.restaurant_id
    if (cuisine) f.cuisine = cuisine
    if (named) f.restaurant_id = named.id
    else if (query) f.query = query
  } else if (/sweet|meetha|mithai/.test(t)) f.cuisine = 'Desserts'
  if (/\blight\b/.test(t)) f.sort = 'prep'
  let tokens: number | null = 0,
    model = 'local'
  if (
    process.env.OPENAI_API_KEY &&
    ['discover', 'compare', 'select'].includes(intent) &&
    !query &&
    !cuisine &&
    !named &&
    ordinal < 0
  ) {
    try {
      const result = await modelHint(text)
      const h = result.hint
      tokens = result.tokens
      model = process.env.OPENAI_MODEL || 'gpt-4.1-mini'
      if (h?.food) f.query = h.food.slice(0, 60)
      if (h?.cuisine) f.cuisine = h.cuisine.slice(0, 40)
      if (h?.max_price && h.max_price > 0)
        f.max_price = Math.min(f.max_price ?? Infinity, h.max_price)
      if (h?.max_eta && h.max_eta > 0) f.max_eta = Math.min(f.max_eta ?? Infinity, h.max_eta)
      if (h?.spice === 'hot' && !f.max_spice) f.min_spice = 4
      if (h?.spice === 'mild' && !f.min_spice) f.max_spice = 2
    } catch {
      tokens = null
      model = 'fallback'
    }
  }
  const specific = !!(
    f.query ||
    f.cuisine ||
    named ||
    price ||
    eta ||
    f.diet ||
    f.min_spice ||
    f.max_spice ||
    f.sort ||
    rating ||
    /meal|dinner|lunch|breakfast|recommend|surprise|suggest|snack|khaana|food/.test(t)
  )
  if (/\b(pizza|burger|pasta|sushi|tacos?|sandwich|ice cream|ramen)\b/.test(t)) {
    f.query = t.match(/\b(pizza|burger|pasta|sushi|tacos?|sandwich|ice cream|ramen)\b/)![0]
  }
  if (!specific && !f.query && intent === 'discover') intent = 'clarify'
  return { intent, count, ordinal, f, query, unknown, named, mild, model, tokens, specific }
}
