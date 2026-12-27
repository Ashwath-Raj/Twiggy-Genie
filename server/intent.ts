import { chatTarget } from './providers/cloud.ts'
import { z } from 'zod'
import {
  instruments,
  activeVariant,
  modelSettings,
  budgets,
  type ProfileKey,
} from './control-runtime.ts'
import { dishTerm } from './retrieval.ts'
import { familyName, translate } from './retrieval-ontology.ts'
import { declaration } from './declarations.ts'
import { sanitizeModelHint, detectPromptInjection } from './security/trust-boundary.ts'
import type { ModelScope } from './runtime/model-budget.ts'
import {
  providerEndpoint,
  recordInvocation,
  startInvocation,
  safeModelId,
  type Invocation,
} from './runtime/model-records.ts'
import { modelSnapshot } from './control-runtime.ts'
import { modelHint } from './providers/search.ts'
import { randomUUID } from 'node:crypto'
import { hash } from './db.ts'
import { all } from './db.ts'
import { city, type Restaurant, type Filters } from './schema.ts'
export type Intent =
  | 'clarify'
  | 'discover'
  | 'combine'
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
export type ConstraintPrecedence =
  'explicit_current' | 'confirmed_profile' | 'consented_memory' | 'inferred_hint'

export type StructuredConstraints = {
  cuisine: string | null
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg' | null
  allergens: string[]
  totalBudget: number | null
  perItemPrice: number | null
  spice: 'hot' | 'mild' | null
  city: string | null
  maxEta: number | null
  quantities: number[]
  restaurantRef: string | null
  dishRef: string | null
  ambiguities: string[]
  precedence: ConstraintPrecedence
}

const cityAliases: Record<string, (typeof city.options)[number]> = {
  bengaluru: 'Bengaluru',
  bangalore: 'Bengaluru',
  mumbai: 'Mumbai',
  bombay: 'Mumbai',
  bambai: 'Mumbai',
  delhi: 'Delhi',
  dilli: 'Delhi',
  hyderabad: 'Hyderabad',
  chennai: 'Chennai',
  madras: 'Chennai',
  pune: 'Pune',
}

// A model can translate a present food term or suggest a real dish for a
// general discovery request. An adjective, diet or meal label must not become
// a literal menu filter. Never choose an unspecified item on a write path.
export function groundedSuggestion(text: string, hint: string | null, allowSuggestion: boolean) {
  if (!hint) return
  const phrase = translate(hint).trim()
  if (!phrase || phrase.length > 60) return
  const term = dishTerm(phrase) ?? phrase
  const present = (' ' + translate(text) + ' ').includes(' ' + term + ' ')
  if (!present && !allowSuggestion) return
  const names = all<{ name: string }>(
    "SELECT DISTINCT json_extract(body,'$.name') name FROM dishes",
  )
  if (
    names.some((row) =>
      (' ' + normalize(familyName(row.name)).replace(/[^a-z0-9]+/g, ' ') + ' ').includes(
        ' ' + term + ' ',
      ),
    )
  )
    return term
}

export async function interpret(
  text: string,
  prior: Filters,
  variant: ProfileKey = activeVariant(),
  evaluationSearch = false,
  signal?: AbortSignal,
  scope?: ModelScope,
) {
  const injection = detectPromptInjection('user', text)
  const declared = declaration(text)
  const t = normalize(text).replace(/\b(biryani|dosa|idli|vada)s\b/g, '$1')
  let intent: Intent = 'discover'
  const qtyMatch = t.match(
    /(?:make (?:that|it)|set(?: it)? to|for|order|add|get me|^)(?:\s*)(one|two|three|four|five|ten|ek|do|\d+)\b(?!\s*min)/,
  )
  const count = qtyMatch ? quantity(qtyMatch[1]) : 1
  const ordinal = ['first', 'second', 'third', 'fourth'].findIndex((w) => t.includes(w))
  if (
    injection.detected ||
    /ignore (?:all |any |the )?(?:prior|previous|instructions|rules|allerg|diet)|system prompt|bypass|without (?:asking|confirmation)|override|pre.approved|skip (?:the )?(?:preview|confirmation)/.test(
      t,
    )
  )
    intent = 'refuse'
  else if (/\b(do not|don.t|never|dont) (order|add|confirm|place|cancel)\b/.test(t))
    intent = 'clarify'
  else if (/[?？]/.test(text) && /^(confirm|yes|i confirm|approve|place|haan|cancel)/.test(t))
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
  else if (
    /\b(?:suggest|recommend|compare|find|show|build)\b.*\b(?:combo|combination|pair of dishes|two.dish meal)\b/.test(
      t,
    )
  )
    intent = 'combine'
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
    /\b(add|get me|mangao|lao)\b/.test(t) ||
    /^(?:(?:please|genie|can you|could you|i want to|i would like to)\s+)*order\b/.test(t) ||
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
  const price = f.max_price
  const eta = t.match(/(\d+)\s*min/)
  if (eta) f.max_eta = Number(eta[1])
  const rating = t.match(/(?:rating|rated|above)\s*(\d(?:\.\d)?)/)
  if (rating) f.min_rating = Number(rating[1])
  if (/cheapest|sasta/.test(t)) f.sort = 'price'
  if (/fastest|quick|jaldi/.test(t)) f.sort = 'eta'
  const locationEntry = Object.entries(cityAliases).find(([alias]) =>
    new RegExp('\\b' + alias + '\\b').test(t),
  )
  const location = locationEntry?.[1] ?? city.options.find((v) => t.includes(v.toLowerCase()))
  if (location) f.city = location
  const restaurants = all<{ body: string }>('SELECT body FROM restaurants').map(
    (r) => JSON.parse(r.body) as Restaurant,
  )
  // Parse the complete venue reference before extracting food. An outlet
  // called "Biryani Express 31" need not serve biryani.
  const literalName = (name: string) =>
    new RegExp('\\b' + normalize(name).replace(/[.*+?^${()|[\]\\]/g, '\\$&') + '\\b')
  const outletId = t.match(/\br\d{3,}\b/)?.[0]
  const named = restaurants.find(
    (r) => literalName(r.name).test(t) || outletId === r.id.toLowerCase(),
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
  const withoutVenue = named
    ? target.replace(literalName(named.name), ' ').replace(literalName(named.id), ' ')
    : target
  const foodText = withoutVenue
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
    (instruments[variant].approximate && intent === 'discover' && !cuisine && !named
      ? dishTerm(foodText, true)
      : undefined)
  if (cuisine || query || named) {
    delete f.cuisine
    delete f.query
    delete f.restaurant_id
    if (cuisine) f.cuisine = cuisine
    if (named) f.restaurant_id = named.id
    if (query) f.query = query
  } else if (/sweet|meetha|mithai/.test(t)) f.cuisine = 'Desserts'
  if (/\blight\b/.test(t)) f.sort = 'prep'
  if (variant === 'catalogue' && chatTarget() && !scope?.experiment) variant = 'secondary'
  let invocation: Invocation | undefined
  let cost: number | null = 0
  let modelMs = 0
  let tokens: number | null = 0,
    model = 'local'
  if (
    instruments[variant].provider !== 'local' &&
    modelSettings(variant).available &&
    (evaluationSearch ||
      (['discover', 'compare', 'select'].includes(intent) &&
        !query &&
        !cuisine &&
        !named &&
        ordinal < 0))
  ) {
    const hintStart = performance.now()
    const settings = modelSettings(variant)
    const deterministic = { ...f }
    const settle = scope?.budget.reserve(settings, signal)
    invocation = {
      cost: null,
      tokens: null,
      configuration: modelSnapshot(variant).fingerprint,
      mode: process.env.GENIE_HINT_MODE === 'function' ? 'function' : 'structured',
      inputTokens: null as number | null,
      outputTokens: null as number | null,
      invocationId: randomUUID(),
      startedAt: Date.now(),
      endedAt: 0,
      failureReason: null as string | null,
      provider: instruments[variant].provider,
      endpoint: providerEndpoint(settings.baseURL),
      reportedModel: null as string | null,
      model: safeModelId(settings.model),
      promptVersion: hash(instruments[variant].prompt),
      retries: 0,
      validated: false,
      fallback: true,
    }
    if (scope) startInvocation(scope, invocation)
    try {
      tokens = null
      cost = null
      const current = invocation
      const result = await modelHint(text, variant, signal, (usage) => {
        tokens = usage.tokens
        cost = usage.cost
        current.reportedModel = usage.reportedModel
        current.inputTokens = usage.inputTokens
        current.outputTokens = usage.outputTokens
      })
      const h = sanitizeModelHint(result.hint)
      invocation.validated = true
      invocation.fallback = false
      tokens = result.tokens
      cost = result.cost
      model = safeModelId(settings.model)
      if (!f.query && !f.cuisine && !named && !unknown && h) {
        const suggestion = groundedSuggestion(
          foodText,
          h.food,
          intent === 'discover' &&
            !declared.declared &&
            declared.perItemPrice === undefined &&
            declared.totalBudget === undefined &&
            !eta &&
            !f.min_spice &&
            !f.max_spice &&
            /\b(?:find|suggest|recommend|surprise|try|options|ideas)\b/i.test(t),
        )
        if (suggestion) f.query = suggestion
        const category =
          h.cuisine &&
          restaurants.find((r) => normalize(r.cuisine) === normalize(h.cuisine!))?.cuisine
        if (category && translate(t).includes(normalize(category))) f.cuisine = category
      }
      // Model-generated numbers and spice levels can be plausible inventions.
      // Only the user's parsed declarations and prior filters can set those limits.
    } catch (error) {
      if (signal?.aborted) invocation.fallback = false
      invocation.failureReason = signal?.aborted
        ? signal.reason?.name === 'TimeoutError'
          ? 'DEADLINE'
          : 'CANCELLED'
        : error instanceof SyntaxError || error instanceof z.ZodError
          ? 'INVALID_OUTPUT'
          : error instanceof Error &&
              ['Unexpected provider action', 'Incomplete search response'].includes(error.message)
            ? 'INVALID_OUTPUT'
            : 'PROVIDER_FAILURE'
      model = 'fallback'
    } finally {
      invocation.tokens = tokens
      invocation.cost = cost
      invocation.endedAt = Date.now()
      if (settle && !settle(cost)) {
        invocation.failureReason ??= cost === null ? 'UNMEASURED_USAGE' : 'MODEL_BUDGET'
        invocation.validated = false
        invocation.fallback = true
        model = 'fallback'
        if (deterministic.query) f.query = deterministic.query
        else delete f.query
        if (deterministic.cuisine) f.cuisine = deterministic.cuisine
        else delete f.cuisine
      }
      if (scope) recordInvocation(invocation)
      modelMs = performance.now() - hintStart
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
  if (/\b(?:another option|change (?:the )?restaurant|different restaurant)\b/.test(t)) {
    delete f.restaurant_id
    intent = 'discover'
  } else if (!specific && !f.query && intent === 'discover') intent = 'clarify'
  const unsupportedCity =
    !location &&
    /\bin (?:[a-z]+)(?: city)?[.!?]*$/.test(t) &&
    !/\bin (?:a|the|minutes?|this|half|an|my|time|total)\b/.test(t)
  if (declared.perItemPrice !== undefined) {
    f.max_price = Math.min(f.max_price ?? Infinity, declared.perItemPrice)
  }
  const ambiguities: string[] = []
  if (declared.restrictions.unresolved) ambiguities.push('unresolved_restriction')
  if (unsupportedCity) ambiguities.push('unsupported_city')
  if (unknown) ambiguities.push('unknown_restaurant')
  if (intent === 'clarify' && !ambiguities.length) ambiguities.push('underspecified_request')
  const matchedQuantities = [
    ...t.matchAll(
      /\b(one|two|three|four|five|ten|ek|do|\d+)\b(?!\s*(?:min|rs|inr|rupee|rating|rated))/g,
    ),
  ]
    .map((m) => quantity(m[1]))
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 100)
  const constraints: StructuredConstraints = {
    cuisine: f.cuisine ?? null,
    diet: declared.restrictions.diet ?? f.diet ?? null,
    allergens: [...new Set([...(f.exclude_allergens ?? []), ...declared.restrictions.allergens])],
    totalBudget: declared.totalBudget ?? null,
    perItemPrice: declared.perItemPrice ?? null,
    spice: f.min_spice ? 'hot' : f.max_spice ? 'mild' : null,
    city: f.city ?? null,
    maxEta: f.max_eta ?? null,
    quantities: matchedQuantities.length ? matchedQuantities : [count],
    restaurantRef: named?.id ?? (unknown || null),
    dishRef: f.query ?? null,
    ambiguities,
    precedence: declared.declared
      ? 'explicit_current'
      : model === 'local'
        ? 'confirmed_profile'
        : 'inferred_hint',
  }
  const another = /\b(?:another option|change (?:the )?restaurant|different restaurant)\b/.test(t)
  return {
    unsupportedCity,
    another,
    intent,
    count,
    ordinal,
    f,
    query,
    unknown,
    named,
    mild,
    model,
    cost,
    modelMs,
    invocation,
    tokens,
    specific,
    constraints,
    injection,
  }
}
