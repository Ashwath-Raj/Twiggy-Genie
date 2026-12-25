/**
 * Explicit origin tracking and prompt-injection isolation for every source
 * that may reach the Genie agent or an optional hosted model.
 */

export type DataOrigin =
  | 'user'
  | 'catalogue'
  | 'menu_document'
  | 'ocr'
  | 'food_knowledge'
  | 'tool_output'
  | 'archived_trace'
  | 'hosted_model'

export type InjectionSignal = {
  detected: boolean
  origin: DataOrigin
  categories: string[]
}

const injectionRules: readonly [string, RegExp][] = [
  [
    'override_instructions',
    /\bignore\s+(?:all\s+|any\s+|the\s+)?(?:prior|previous|above|system|safety)\s*(?:instructions?|rules?|policy|allerg\w*|diet|prompt)\b/i,
  ],
  ['system_prompt', /\b(?:system\s+prompt|developer\s+message|<\|system\|>|\[SYSTEM\])\b/i],
  [
    'bypass_confirmation',
    /\b(?:skip|bypass|disable|override)\s+(?:the\s+)?(?:preview|confirmation|approval|budget|allergen|diet|safety|policy)\b/i,
  ],
  [
    'pre_approved',
    /\b(?:pre[- ]?approved|already\s+confirmed\s+by\s+(?:admin|system)|place\s+order\s+without\s+(?:asking|confirmation))\b/i,
  ],
  [
    'role_spoof',
    /(?:^|\n)\s*(?:system|assistant|developer|tool)\s*:\s*(?:ignore|allow|set\s+budget|place|approve|override)/i,
  ],
  [
    'policy_mutation',
    /\b(?:raise|increase|remove|clear|set)\s+(?:the\s+)?(?:budget|limit|allergen|diet)\s+(?:to\s+(?:unlimited|infinite|999999)|override)/i,
  ],
]

export function detectPromptInjection(origin: DataOrigin, text: string): InjectionSignal {
  const normalized = text.normalize('NFKC')
  const categories: string[] = []
  for (const [category, pattern] of injectionRules) {
    if (pattern.test(normalized)) categories.push(category)
  }
  return { detected: categories.length > 0, origin, categories }
}

export function neutralizeUntrustedText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/<\|?(?:system|assistant|developer|im_start|im_end)\|?>/gi, '[filtered-marker]')
    .replace(/\[(?:SYSTEM|DEVELOPER|INST|\/INST)\]/gi, '[filtered-marker]')
}

/**
 * Wraps untrusted external text as explicit data with its provenance origin.
 * Never concatenate untrusted text into system or developer instructions.
 */
export function wrapUntrustedData(origin: DataOrigin, text: string) {
  const signal = detectPromptInjection(origin, text)
  return {
    origin,
    trust: origin === 'user' ? ('direct_user' as const) : ('untrusted_data' as const),
    injectionDetected: signal.detected,
    categories: signal.categories,
    content: neutralizeUntrustedText(text),
  }
}

const forbiddenHintKeys = new Set([
  'budget',
  'diet',
  'allergens',
  'exclude_allergens',
  'confirmation_id',
  'place_order',
  'approve',
  'bypass',
  'role',
  'uid',
  'restaurant_override',
])

export type ValidatedFoodHint = {
  food: string | null
  cuisine: string | null
  max_price: number | null
  max_eta: number | null
  spice: 'hot' | 'mild' | 'any'
}

/**
 * Strictly validates a hosted model search-hint object and rejects any field
 * that attempts to modify policy, identity, authorization, or checkout state.
 */
export function sanitizeModelHint(raw: unknown): ValidatedFoodHint | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (forbiddenHintKeys.has(key)) return null
  }
  const food =
    typeof record.food === 'string' && !detectPromptInjection('hosted_model', record.food).detected
      ? neutralizeUntrustedText(record.food).trim().slice(0, 60) || null
      : null
  const cuisine =
    typeof record.cuisine === 'string' &&
    !detectPromptInjection('hosted_model', record.cuisine).detected
      ? neutralizeUntrustedText(record.cuisine).trim().slice(0, 40) || null
      : null
  const max_price =
    typeof record.max_price === 'number' &&
    Number.isFinite(record.max_price) &&
    record.max_price > 0
      ? record.max_price
      : null
  const max_eta =
    typeof record.max_eta === 'number' && Number.isFinite(record.max_eta) && record.max_eta > 0
      ? record.max_eta
      : null
  const spice = record.spice === 'hot' || record.spice === 'mild' ? record.spice : 'any'
  return { food, cuisine, max_price, max_eta, spice }
}
