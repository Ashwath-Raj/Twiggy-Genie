import type { Restrictions } from './policy.ts'

type Allergen = Restrictions['allergens'][number]
const names: Record<string, Allergen[]> = {
  peanut: ['peanut'],
  peanuts: ['peanut'],
  groundnut: ['peanut'],
  groundnuts: ['peanut'],
  'tree nut': ['tree_nut'],
  'tree nuts': ['tree_nut'],
  cashew: ['tree_nut'],
  cashews: ['tree_nut'],
  almond: ['tree_nut'],
  almonds: ['tree_nut'],
  nut: ['peanut', 'tree_nut'],
  nuts: ['peanut', 'tree_nut'],
  dairy: ['dairy'],
  milk: ['dairy'],
  lactose: ['dairy'],
  egg: ['egg'],
  eggs: ['egg'],
  soy: ['soy'],
  soya: ['soy'],
  shellfish: ['shellfish'],
  gluten: ['gluten'],
}
const label = Object.keys(names)
  .sort((a, b) => b.length - a.length)
  .join('|')
const sep = String.raw`(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or|as well as|plus)\s+|\s*[&/]\s*)(?:to\s+)?`
const list = '(?:' + label + ')\\b(?:' + sep + '(?:' + label + ')\\b)*'
const prefix =
  '\\b(?:no|without|avoid|exclude|excluding|allerg(?:ic|y|ies) to|intolerant to|cannot eat|can.t eat|free of|free from)\\s+'
const declarations = new RegExp(
  prefix + '(' + list + ')|\\b(' + list + ')\\s*(?:free|allerg(?:y|ies)|intolerance)\\b',
  'g',
)

// Only the user's literal message reaches this parser. Model hints are search-only.
export function declaration(input: string) {
  const t = input
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 2406))
    .replace(/मूंगफली|मूँगफली|\b(?:moongfali|mungfali)\b/giu, ' peanut ')
    .replace(/दूध|\b(?:doodh|dudh)\b/giu, ' dairy ')
    .replace(/अंडे?|अंडा|\b(?:anda|ande)\b/giu, ' egg ')
    .replace(/काजू|\bkaju\b/giu, ' cashew ')
    .replace(/शाकाहारी/gu, ' vegetarian ')
    .replace(/जैन/gu, ' jain ')
    .replace(/(?:प्रति|हर)\s*(?:डिश|आइटम|प्लेट|व्यक्ति|भोजन)/gu, ' per dish ')
    .replace(/कुल|मिलाकर/gu, ' total ')
    .replace(/एलर्जी/gu, ' allergy ')
    .replace(/बिना|\bbina\b/giu, ' without ')
    .replace(
      /(\d+)\s*(?:रुपये|रुपए|rupees|rupaye|rs)?\s*(?:से कम|के अंदर|तक|se kam\b|ke andar\b|tak\b)/giu,
      ' under $1 ',
    )
    .replace(/\s+/g, ' ')
    .replace(/(peanuts?|dairy|eggs?|cashew) (?:से|se) allergy/giu, 'allergic to $1')
    .replace(/(peanuts?|dairy|eggs?|cashew) (?:के|ke) without/giu, 'without $1')
    .replace(/(peanuts?|dairy|eggs?|cashew) (?:और|aur) /giu, '$1 and ')
    .normalize('NFKC')
    .toLowerCase()
    .replace(
      /\b(budget|limit|cap|total|overall|maximum|max)\s*(?:is\b|[:=])\s*(?=(?:₹|rs\.?|inr)?\s*\d)/g,
      '$1 ',
    )
    .replace(/[-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const avoid = new Set<Allergen>()
  const stripped = t.replace(declarations, (_, a: string, b: string) => {
    for (const name of (a ?? b).split(new RegExp(sep)))
      for (const k of names[name.trim()] ?? []) avoid.add(k)
    return ' @parsed@ '
  })
  const dietChange =
    /\b(?:change|switch|set|make) (?:my |the |this )?(?:order|diet|cart)(?: to)? (?:vegetarian|veg|jain|eggetarian)(?: only)?\b/i.test(
      t,
    )
  // Keep a cart edit in one clause from cancelling a restriction in the next.
  const clauses = t.split(/\s+(?:and|then|but)\s+|[,;.]/)
  const relax = clauses.some((clause) =>
    /\b(?:forget|drop|remove|relax|lift|ignore|allow|skip|undo|cancel|clear)\b.{0,36}\b(?:diet|restrictions?|allerg\w*|no [a-z]+|limits?|budget|exclusions?|vegetarian|jain|peanuts?|dairy|eggs?|milk|nuts?|gluten|soy|shellfish)\b|\b(?:no longer|not) (?:allergic|vegetarian|jain|veg)|\b(?:peanuts?|dairy|eggs?|nuts?|milk|gluten|soy|shellfish) (?:are |is )?(?:fine|ok|allowed|okay)\b/.test(
      clause,
    ),
  )
  const unresolved =
    !relax &&
    ((/(?:बिना|\bbina\b)/iu.test(input) && /\bwithout\b/.test(stripped)) ||
      (avoid.size > 0 && new RegExp('\\b(?:' + label + ')\\b').test(stripped)) ||
      /@parsed@\s*(?:as well as|and|or|plus|except|including|along with|,|&|\/)\s*(?!(?:order|find|show|add|make|vegetarian|jain|under|please|i)\b)[a-z]/i.test(
        stripped,
      ) ||
      (avoid.size > 0 && /\b(?:sesame|mustard|wheat|celery|seafood|fish)\b/.test(stripped)) ||
      /\b(?:vegan|allerg(?:ic|y|ies)|intoleran(?:t|ce)|sesame.free)\b/.test(stripped) ||
      /\b(?:no|without|avoid|exclude) (?:sesame|mustard|wheat|celery|fish|seafood)\b/.test(t))
  const diet: Restrictions['diet'] = /\bjain\b/.test(t)
    ? 'jain'
    : /\b(?:veg|vegetarian|shakahari)\b/.test(t) && !/\bnon ?veg/.test(t)
      ? 'veg'
      : /\beggetarian\b/.test(t)
        ? 'eggetarian'
        : undefined
  const { totalBudget, perItemPrice } = priceLimits(t)
  const restrictions: Restrictions = {
    allergens: [...avoid],
    diet: relax && !dietChange ? undefined : diet,
    budget: totalBudget,
    ...(perItemPrice !== undefined ? { perItemPrice } : {}),
    unresolved,
  }
  return {
    restrictions,
    perItemPrice,
    totalBudget,
    relax,
    dietChange,
    declared: !!(
      diet ||
      avoid.size ||
      totalBudget !== undefined ||
      perItemPrice !== undefined ||
      unresolved
    ),
  }
}

// Scope the unit amounts first. Removing only the first one would turn a second
// unit price into a whole-order limit. Preserve zero and the strictest ceiling.
function priceLimits(text: string) {
  const units: number[] = []
  const numeric = (value: string) => Number(value.replaceAll(',', ''))
  const rest = text.replace(
    /(?<![\w.])(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(?:(?:rupees?|rs\.?|inr|rupaye|रुपये|रुपए)\s*)?(?:per\s+(?:dish|item|plate|meal|person|serving)|each|apiece|har\s+dish|prati\s+dish)\b|\b(?:per\s+(?:dish|item|plate|meal|person|serving)|each\s+(?:dish|item)|each(?=\s+(?:under|below|max|up to|within)))\s*(?:under|below|max|up to|within)?\s*(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\b/g,
    (_, after: string, before: string) => {
      units.push(numeric(after ?? before))
      return ' [item] '
    },
  )
  // Amount labels can appear on either side, with or without a currency mark.
  // A dish quantity, a restaurant number and an ETA are not independent caps.
  const totals: number[] = []
  for (const pattern of [
    /(?:\b(?:under|below|within|budget|up to|less than|at most|no more than|maximum|cap|not over|max|limit|total|overall|whole order|entire order|combined|kul|milake)(?: of)?|₹)\s*(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\b(?!\s*(?:min|hours?\b|km\b|people\b|persons?\b))/g,
    /(?<![\w.])(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(?:rupees?\b|rs\b|inr\b|rupaye\b|रुपये|रुपए|(?:total|overall|in total|combined|altogether|kul|milake|for (?:the )?(?:whole |entire )?order|budget|cap|max|maximum|limit)\b(?!\s*(?:of\s+)?(?:₹|rs\.?|inr)?\s*\d))/g,
  ]) {
    for (const match of rest.matchAll(pattern)) totals.push(numeric(match[1]))
  }
  return {
    totalBudget: totals.length ? Math.min(...totals) : undefined,
    perItemPrice: units.length ? Math.min(...units) : undefined,
  }
}
