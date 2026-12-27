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
      /\b(budget|limit|cap|total|maximum)\s*(?:is\b|[:=])\s*(?=(?:₹|rs\.?|inr)?\s*\d)/g,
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
  const moneyPattern =
    /(?:under|below|within|budget(?: of)?|up to|less than|at most|no more than|maximum(?: of)?|cap(?: of)?|not over|max|limit(?: of)?|₹)\s*(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\b(?!\s*min)/
  const moneySuffixPattern = /(\d+(?:\.\d+)?)\s*(?:ke andar|rupees|rs\b|inr\b)/
  const money = t.match(moneyPattern) ?? t.match(moneySuffixPattern)
  const perItemMatch = t.match(
    /(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(?:(?:rupees?|rs\.?|inr|rupaye|रुपये|रुपए)\s*)?(?:per\s+(?:dish|item|plate|meal|person|serving)|each|apiece|har\s+dish|prati\s+dish)\b|(?:per\s+(?:dish|item|plate|meal|person|serving)|each\s+(?:dish|item))\s*(?:under|below|max|up to|within)?\s*(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\b/,
  )
  // Remove the item cap before looking for an independent whole-order amount.
  const rest = perItemMatch ? t.replace(perItemMatch[0], ' [item] ') : t
  const totalMatch = rest.match(
    /(?:total|overall|whole order|entire order|combined|kul|milake)\s*(?:budget|under|below|within|up to|max|limit|cap)?\s*(?:of\s+)?(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\b|(?:under|below|within|up to|max|budget(?: of)?)\s*(?:₹|rs\.?|inr)?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(?:total|overall|in total|kul|milake)\b/,
  )
  const perItemPrice = perItemMatch
    ? Number((perItemMatch[1] ?? perItemMatch[2]).replaceAll(',', ''))
    : undefined
  const remaining = rest.match(moneyPattern) ?? rest.match(moneySuffixPattern)
  const totalBudget = totalMatch
    ? Number((totalMatch[1] ?? totalMatch[2]).replaceAll(',', ''))
    : remaining
      ? Number(remaining[1].replaceAll(',', ''))
      : undefined
  const budget = totalBudget
  const restrictions: Restrictions = {
    allergens: [...avoid],
    diet: relax && !dietChange ? undefined : diet,
    budget,
    ...(perItemPrice !== undefined ? { perItemPrice } : {}),
    unresolved,
  }
  return {
    restrictions,
    perItemPrice,
    totalBudget,
    relax,
    dietChange,
    declared: !!(diet || avoid.size || money || perItemPrice !== undefined || unresolved),
  }
}
