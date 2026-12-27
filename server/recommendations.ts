import { ingredientNeighbours } from './knowledge-graph.ts'
import type { Express } from 'express'
import { z } from 'zod'
import { item, memory, search, type Item } from './catalogue.ts'
import { effective, exclusion } from './policy.ts'
import { sharedGroup, sharedGroups } from './groups.ts'
import { stock } from './inventory.ts'
import { did, fail, filters } from './schema.ts'
import { description, familyName } from './retrieval-ontology.ts'
import { rankFamilies } from './retrieval-hybrid.ts'
import { cityConditions, weatherSelection } from './providers/recommendation-weather.ts'
import { cityMeal, contextMatch, meals, occasions } from './preferences/recommendation-context.ts'
import {
  deleteRecommendationFeedback,
  feedbackFor,
  feedbackHistory,
  setFeedback,
} from './preferences/recommendation-feedback.ts'
import { one } from './db.ts'

export const recommendInput = filters
  .pick({ diet: true, exclude_allergens: true, max_eta: true, cuisine: true })
  .extend({
    similarTo: did.optional(),
    occasion: occasions.default('everyday'),
    meal: meals.default('now'),
    weather: weatherSelection.optional(),
    currentWeather: z.boolean().default(false),
    groupId: z.uuid().optional(),
    budget: z.number().positive().max(1000000).optional(),
    portions: z.int().min(1).max(20).optional(),
    limit: z.int().min(1).max(20).default(6),
    reorder: z.boolean().default(false),
  })
  .refine(
    (v) => !v.weather || !v.currentWeather,
    'Choose manually supplied weather or fetch current conditions.',
  )
export type RecommendationRequest = z.input<typeof recommendInput>

export function recommendRequest(text: string): RecommendationRequest | undefined {
  if (/\b(order|buy|checkout|add|remove|confirm|cancel|replace|spend|budget is)\b/i.test(text))
    return
  if (!/\b(recommend|suggest|ideas|something|find|what|show)\b/i.test(text)) return
  const meal = meals.options.find(
    (k) => !['now', 'any'].includes(k) && new RegExp('\\b' + k + '\\b', 'i').test(text),
  )
  const weather = weatherSelection.options.find((k) =>
    new RegExp('\\b' + k + '[- ](?:weather|day|evening|afternoon|morning)\\b', 'i').test(text),
  )
  const currentWeather =
    !weather &&
    /\b(today(?:'s)? weather|current weather|weather right now|weather-based meal)\b/i.test(text)
  const occasion = /\b(celebrat\w*|birthday|anniversary|festive)\b/i.test(text)
    ? 'celebration'
    : /\b(work lunch|workday lunch)\b/i.test(text)
      ? 'work_lunch'
      : /\bfamily (?:meal|lunch|dinner)\b/i.test(text)
        ? 'family'
        : /\bquick bite\b/i.test(text)
          ? 'quick_bite'
          : undefined
  // Only named context requests go through this branch. Ordinary menu queries keep their search terms.
  const genericMeal =
    /^(?:please )?(?:what should i (?:eat|get|have)|what can i eat|(?:recommend|suggest|find|show me) (?:something|a meal|food|ideas)) for (?:breakfast|lunch|dinner|a snack)[?.!]?$/.test(
      text.trim().toLowerCase(),
    )
  if (!weather && !currentWeather && !occasion && !genericMeal) return
  const inferredMeal = /\bevening\b/i.test(text)
    ? 'dinner'
    : /\bmorning\b/i.test(text)
      ? 'breakfast'
      : undefined
  return { meal: meal ?? inferredMeal, occasion, weather, currentWeather }
}

type RankedPick = {
  dish: Item
  reasons: string[]
  quantity: number
  total: number
  score: number
  explicit: boolean
  feedback: 'helpful' | 'not_for_me' | null
}

const canFill = (id: string, quantity: number, already: number) => {
  const s = stock(id)
  return s === undefined || (s.enabled === 1 && (s.units === null || s.units >= quantity + already))
}

function pairings(
  ranked: RankedPick[],
  budget: number,
  portions: number,
  reserved: Map<string, number>,
) {
  const restaurants = new Map<string, RankedPick[]>()
  for (const pick of ranked) {
    const list = restaurants.get(pick.dish.restaurant_id) ?? []
    if (list.length < 20) list.push(pick)
    restaurants.set(pick.dish.restaurant_id, list)
  }
  const pairs: {
    items: { dish: Item; quantity: number }[]
    total: number
    reason: string
    score: number
  }[] = []
  const firstQty = Math.max(1, Math.ceil(portions / 2)),
    secondQty = Math.max(1, Math.floor(portions / 2))
  for (const list of restaurants.values()) {
    let best: (typeof pairs)[number] | undefined
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i],
          b = list[j]
        if (familyName(a.dish.name) === familyName(b.dish.name)) continue
        const total = a.dish.price * firstQty + b.dish.price * secondQty
        const score = a.score + b.score + (a.dish.spice_level !== b.dish.spice_level ? 0.08 : 0)
        if (
          total > budget ||
          (best && (score < best.score || (score === best.score && total >= best.total)))
        )
          continue
        if (
          !canFill(a.dish.id, firstQty, reserved.get(a.dish.id) ?? 0) ||
          !canFill(b.dish.id, secondQty, reserved.get(b.dish.id) ?? 0)
        )
          continue
        best = {
          items: [
            { dish: a.dish, quantity: firstQty },
            { dish: b.dish, quantity: secondQty },
          ],
          total,
          score,
          reason: 'Two distinct dishes from one open restaurant, within your combined budget.',
        }
      }
    if (best) pairs.push(best)
  }
  return pairs
    .sort((a, b) => b.score - a.score || a.total - b.total)
    .slice(0, 3)
    .map(({ score: _, ...p }) => p)
}

export async function recommend(uid: number, body: unknown, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const request = recommendInput.parse(body)
  const startProfile = effective(uid)
  const meal = request.meal === 'now' ? cityMeal() : request.meal
  const conditions = request.currentWeather
    ? await cityConditions(startProfile.city, signal)
    : undefined
  signal?.throwIfAborted()
  const p = effective(uid)
  // A profile can change while the weather request is in flight.
  if (p.city !== startProfile.city)
    fail('PROFILE_CHANGED', 'Your delivery city changed. Run recommendations again.')
  const weather = request.weather ?? conditions?.kind
  const selectedGroup = request.groupId ? sharedGroup(uid, request.groupId) : undefined
  if (selectedGroup && selectedGroup.state !== 'open')
    fail('GROUP_CLOSED', 'Choose an open group cart to see suggestions.')
  const otherPolicies =
    selectedGroup?.participants.filter((m) => m.id !== uid).map((m) => effective(m.id)) ?? []
  const portions = request.portions ?? Math.min(20, selectedGroup?.participants.length ?? 1)
  const fullBudget = Math.min(p.budget, request.budget ?? Infinity)
  const organizerLimit = selectedGroup
    ? effective(selectedGroup.organizer).budget - selectedGroup.total
    : Infinity
  const member = selectedGroup?.participants.find((participant) => participant.id === uid)
  const memberLimit = member ? Math.min(member.budget, p.budget) - member.total : Infinity
  const budget = Math.max(0, Math.min(fullBudget, organizerLimit, memberLimit))
  const reserved = new Map<string, number>()
  for (const line of selectedGroup?.lines ?? [])
    reserved.set(line.dish_id, (reserved.get(line.dish_id) ?? 0) + line.quantity)
  const groupHeadroom = selectedGroup
    ? Math.min(
        ...selectedGroup.participants.map(
          (m) => Math.min(m.budget, effective(m.id).budget) - m.total,
        ),
      )
    : Infinity
  const f = {
    restaurant_id: selectedGroup?.restaurant.id,
    open_only: true,
    max_price: budget,
    cuisine: request.cuisine,
    diet: request.diet,
    exclude_allergens: request.exclude_allergens,
    max_eta: request.max_eta,
  }
  const compatible = (d: Item) =>
    d.city === p.city &&
    d.available &&
    d.is_open &&
    d.price <= budget &&
    d.price <= groupHeadroom &&
    otherPolicies.every((policy) => d.city === policy.city && !exclusion(d, policy))
  const source = search(uid, f, Number.MAX_SAFE_INTEGER)
  let content = new Map<string, number>()
  let similarFamily: string | undefined
  if (request.similarTo) {
    const reference = item(request.similarTo, p)
    similarFamily = familyName(reference.name)
    const choices = [...new Set(source.dishes.filter(compatible).map((d) => familyName(d.name)))]
    content = new Map(
      (await rankFamilies(`${similarFamily} ${description(similarFamily)}`, choices)).map((m) => [
        m.family,
        m.score,
      ]),
    )
    signal?.throwIfAborted()
    // Discard the result if group membership, contributed quantities, or any active constraints changed.
    if (
      JSON.stringify(p) !== JSON.stringify(effective(uid)) ||
      (selectedGroup &&
        (JSON.stringify(selectedGroup) !== JSON.stringify(sharedGroup(uid, selectedGroup.id)) ||
          JSON.stringify(otherPolicies) !==
            JSON.stringify(
              selectedGroup.participants.filter((m) => m.id !== uid).map((m) => effective(m.id)),
            )))
    )
      fail('POLICY_CHANGED', 'Your preferences or group cart changed. Run recommendations again.')
  }
  const live = request.similarTo ? search(uid, f, Number.MAX_SAFE_INTEGER) : source
  const graph = request.similarTo
    ? ingredientNeighbours(item(request.similarTo, effective(uid)), live.dishes.filter(compatible))
    : new Map<string, string[]>()
  const learned = memory(uid)
  const feedback = learned.enabled
    ? new Map(feedbackFor(uid).map((m) => [m.dish_id, m.value]))
    : new Map()
  const reorder = new Map<string, number>()
  // Receipts are newest first; the latest quantity wins when a dish was ordered before.
  for (const previous of learned.receipts)
    for (const d of previous.items) if (!reorder.has(d.id)) reorder.set(d.id, d.quantity)
  const ranked: RankedPick[] = []
  for (const d of live.dishes) {
    if (!compatible(d) || feedback.get(d.id) === 'not_for_me') continue
    if (request.reorder && !reorder.has(d.id)) continue
    const family = familyName(d.name)
    if (
      request.similarTo &&
      (d.id === request.similarTo || (!content.has(family) && !graph.has(d.id)))
    )
      continue
    const signals = contextMatch(d, meal, request.occasion, weather)
    const reasons = signals.map((s) => s.why)
    let score = d.rating - d.eta * 0.008 + signals.reduce((acc, s) => acc + s.weight, 0)
    if (similarFamily && content.has(family)) {
      score += 2 * (content.get(family) ?? 0)
      reasons.unshift(
        family === similarFamily
          ? 'Another menu listing of the same dish family.'
          : 'Similar menu terminology and dish-family description.',
      )
    }
    const sharedIngredients = graph.get(d.id)
    if (sharedIngredients?.length) {
      score += 0.8 + Math.min(2, sharedIngredients.length) * 0.2
      reasons.unshift('Reviewed recipes share ' + sharedIngredients.slice(0, 3).join(', ') + '.')
    }
    const preferences = learned.enabled
      ? learned.facts.filter(
          (fact) =>
            (fact.kind === 'dish' && fact.value === d.name) ||
            (fact.kind === 'cuisine' && fact.value === d.cuisine) ||
            (fact.kind === 'restaurant' && fact.value === d.restaurant),
        )
      : []
    const preference = preferences.find((fact) => fact.source === 'user') ?? preferences[0]
    if (preference) {
      score += preference.source === 'user' ? 1.2 : 0.55 * preference.confidence
      reasons.push(
        preference.source === 'user'
          ? 'Matches your saved ' + preference.kind + ' preference.'
          : 'Matches a ' + preference.kind + ' from your previous orders.',
      )
    }
    if (
      learned.enabled &&
      learned.priceRange &&
      d.price >= learned.priceRange.min &&
      d.price <= learned.priceRange.max
    ) {
      score += 0.35
      reasons.push('Within your saved dish-price range.')
    }
    if (feedback.get(d.id) === 'helpful') {
      score += 0.8
      reasons.push('You marked this dish helpful.')
    }
    if (reorder.has(d.id)) {
      score += request.reorder ? 1.2 : 0.2
      reasons.push('Previously ordered. This listing uses the current price and availability.')
    }
    if (selectedGroup) reasons.push('Matches the current group restaurant and participant limits.')
    if (!reasons.length) reasons.push('Ranked by dish rating and estimated delivery time.')
    const quantity = request.reorder
      ? Math.max(1, Math.min(20, request.portions ?? reorder.get(d.id) ?? 1))
      : portions
    ranked.push({
      dish: d,
      reasons,
      quantity,
      total: d.price * quantity,
      score,
      explicit: preference?.source === 'user',
      feedback: feedback.get(d.id) ?? null,
    })
  }
  ranked.sort(
    (a, b) =>
      Number(graph.has(b.dish.id)) - Number(graph.has(a.dish.id)) ||
      Number(b.explicit) - Number(a.explicit) ||
      b.score - a.score ||
      a.total - b.total ||
      a.dish.id.localeCompare(b.dish.id),
  )
  const seen = new Set<string>()
  const picks = ranked
    .filter((pick) => {
      const family = familyName(pick.dish.name)
      if (
        pick.total > budget ||
        seen.has(family) ||
        !canFill(pick.dish.id, pick.quantity, reserved.get(pick.dish.id) ?? 0)
      )
        return false
      seen.add(family)
      return true
    })
    .slice(0, request.limit)
    .map(({ score: _, explicit: _explicit, ...pick }) => pick)
  return {
    picks,
    pairs: request.reorder ? [] : pairings(ranked, budget, portions, reserved),
    context: {
      city: p.city,
      meal,
      occasion: request.occasion,
      budget,
      portions,
      weather,
      weatherSource: request.weather
        ? 'user'
        : conditions
          ? 'open-meteo'
          : request.currentWeather
            ? 'unavailable'
            : null,
      temperature: conditions?.temperature,
      observedAt: conditions?.observedAt,
      restaurant: selectedGroup?.restaurant.name,
      personalization: learned.enabled,
    },
    alternatives: picks.length || !request.similarTo ? 0 : live.dishes.filter(compatible).length,
  }
}
export type RecommendationResult = Awaited<ReturnType<typeof recommend>>

export function mountRecommendations(app: Express) {
  app.post('/api/recommendations', async (req, res) => {
    const controller = new AbortController()
    res.once('close', () => {
      if (!res.writableEnded) controller.abort()
    })
    res.json(await recommend(res.locals.uid, req.body, controller.signal))
  })
  app.get('/api/recommendations/groups', (_, res) =>
    res.json(sharedGroups(res.locals.uid).filter((g) => g.state === 'open')),
  )
  app.get('/api/recommendations/feedback', (_, res) => {
    const uid = res.locals.uid
    res.json({
      ratings: feedbackFor(uid).map((f) => ({
        ...f,
        dish: one<{ name: string }>(
          "SELECT json_extract(body,'$.name') name FROM dishes WHERE id=?",
          f.dish_id,
        )?.name,
      })),
      history: feedbackHistory(uid),
    })
  })
  app.put('/api/recommendations/feedback', (req, res) =>
    res.json(setFeedback(res.locals.uid, req.body, req.get('Idempotency-Key'))),
  )
  app.delete('/api/recommendations/feedback/:id', (req, res) => {
    res.json(
      deleteRecommendationFeedback(
        res.locals.uid,
        did.parse(req.params.id),
        req.get('Idempotency-Key'),
      ),
    )
  })
}
