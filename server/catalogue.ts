import { catalogueIdentity, type CatalogueIdentity } from './catalogue-identity.ts'
import { evidence, ingredientMatch, matchesFood, summarizeFood } from './food-knowledge.ts'
import { estimate, hasSavedAddress } from './orders/delivery-estimates.ts'
import { serviceStatus } from './opening-hours.ts'
import { restaurantSimulation } from './simulation/simulation-events.ts'
import { memory } from './memory.ts'
export { memory } from './memory.ts'
import { all, one, log } from './db.ts'
import { recordPolicyDecision } from './control-runtime.ts'
import { centers, fail, type Dish, type Filters, type Profile, type Restaurant } from './schema.ts'
import { effective, exclusion } from './policy.ts'
export { dietary, exclusion } from './policy.ts'
export function distance(r: Restaurant, p: Profile) {
  const a = p.city === r.city ? p.addresses[0] : null
  const [lat, lng] = a ? [a.lat, a.lng] : centers[r.city]
  const rad = Math.PI / 180
  const h =
    Math.sin(((lat - r.lat) * rad) / 2) ** 2 +
    Math.cos(r.lat * rad) * Math.cos(lat * rad) * Math.sin(((lng - r.lng) * rad) / 2) ** 2
  return Math.round(12742 * Math.asin(Math.sqrt(Math.min(1, h))) * 100) / 100
}
export function decorate(
  d: Dish,
  r: LiveRestaurant,
  p: Profile,
  available: boolean,
  adjustments = restaurantSimulation(r.id),
  knowledge = evidence(d),
) {
  const km = distance(r, p)
  const etaDetail = estimate(km, d.prep_minutes, hasSavedAddress(p, r.city), adjustments)
  return {
    ...d,
    foodEvidence: summarizeFood(knowledge),
    restaurant: r.name,
    cuisine: r.cuisine,
    city: r.city,
    is_open: r.is_open,
    closed_reason: r.availability.reason,
    available,
    km,
    eta: etaDetail.minutes,
    etaDetail,
  }
}
export type Item = ReturnType<typeof decorate>
export function getRestaurantConfig(id: string): Restaurant {
  const row = one<{ body: string }>('SELECT body FROM restaurants WHERE id=?', id)
  return row ? JSON.parse(row.body) : fail('NOT_FOUND', 'Restaurant not found.', 404)
}
function withAvailability(r: Restaurant, now = Date.now()) {
  const availability = serviceStatus(r, now)
  return { ...r, is_open: availability.open, availability }
}
export type LiveRestaurant = ReturnType<typeof withAvailability>
export const getRestaurant = (id: string) => withAvailability(getRestaurantConfig(id))

export function item(id: string, p: Profile) {
  const row = one<{ body: string; available: number }>(
    'SELECT body,available FROM dishes WHERE id=?',
    id,
  )
  if (!row) fail('NOT_FOUND', 'Dish not found.', 404)
  const d: Dish = JSON.parse(row.body)
  return decorate(d, getRestaurant(d.restaurant_id), p, !!row.available)
}
export function validate(d: Item, p: Profile) {
  if (!d.is_open) {
    recordPolicyDecision({
      operation: 'validate_dish',
      rule: 'eligibility:restaurant_open',
      decision: 'reject',
      reason: 'CLOSED',
      amount: d.price,
      stage: 'eligibility',
      context: {
        dishId: d.id,
        restaurantId: d.restaurant_id,
        closedReason: d.closed_reason ?? null,
      },
    })
    fail(
      'CLOSED',
      d.closed_reason === 'outside_hours'
        ? 'This restaurant is outside its listed hours. Pick an open restaurant.'
        : 'This restaurant is closed. Pick an open restaurant.',
    )
  }
  if (!d.available) {
    recordPolicyDecision({
      operation: 'validate_dish',
      rule: 'eligibility:available',
      decision: 'reject',
      reason: 'UNAVAILABLE',
      amount: d.price,
      stage: 'eligibility',
      context: { dishId: d.id, restaurantId: d.restaurant_id },
    })
    fail('UNAVAILABLE', 'This dish is unavailable. Please pick another.')
  }
  if (p.city !== d.city) {
    recordPolicyDecision({
      operation: 'validate_dish',
      rule: 'eligibility:city',
      decision: 'reject',
      reason: 'CITY',
      amount: d.price,
      stage: 'eligibility',
      context: {
        dishId: d.id,
        restaurantId: d.restaurant_id,
        dishCity: d.city,
        profileCity: p.city,
      },
    })
    fail('CITY', 'Change your delivery city first.')
  }
  const reason = exclusion(d, p)
  if (reason) {
    recordPolicyDecision({
      operation: 'validate_dish',
      rule: 'eligibility:restriction',
      decision: 'reject',
      reason: 'RESTRICTED',
      amount: d.price,
      stage: 'eligibility',
      context: { dishId: d.id, restaurantId: d.restaurant_id, detail: reason },
    })
    fail('RESTRICTED', reason)
  }
  recordPolicyDecision({
    operation: 'validate_dish',
    rule: 'eligibility:passed',
    decision: 'allow',
    amount: d.price,
    stage: 'eligibility',
    context: { dishId: d.id, restaurantId: d.restaurant_id },
  })
}
export function search(
  uid: number,
  f: Filters,
  resultLimit = f.limit ?? 50,
  identity: CatalogueIdentity | null = f.query?.trim() ? catalogueIdentity(f.query) : null,
) {
  const p = effective(uid),
    m = memory(uid)
  const now = Date.now()
  const rs = f.restaurant_id
    ? [withAvailability(getRestaurantConfig(f.restaurant_id), now)]
    : all<{ body: string }>('SELECT body FROM restaurants WHERE city=?', f.city ?? p.city).map(
        (row) => withAvailability(JSON.parse(row.body), now),
      )
  const restaurants: (LiveRestaurant & { eta: number | null; matches: number })[] = [],
    found: (Item & { score: number })[] = []
  const words = (f.query ?? '').toLowerCase().split(/\s+/)
  const excluded = new Set<string>()
  for (const r of rs) {
    if (
      (f.city && f.city !== r.city) ||
      (!r.is_open && f.open_only !== false) ||
      r.rating < (f.min_rating ?? 0) ||
      (f.cuisine && !r.cuisine.toLowerCase().includes(f.cuisine.toLowerCase()))
    )
      continue
    const before = found.length
    const adjustments = restaurantSimulation(r.id)
    let fastest = Infinity
    for (const row of all<{ body: string }>(
      'SELECT body FROM dishes WHERE rid=? AND available=1',
      r.id,
    )) {
      const d: Dish = JSON.parse(row.body)
      if (identity && !identity(d, r)) continue
      const label = [d.name, r.name, r.cuisine, d.id, r.id].join(' ').toLowerCase()
      const knowledge = evidence(d)
      if (
        !identity &&
        !words.every((w) => label.includes(w)) &&
        !ingredientMatch(knowledge, f.query ?? '')
      )
        continue
      const reason = exclusion(d, p, f, knowledge)
      if (reason) {
        excluded.add(reason)
        continue
      }
      if (!matchesFood(knowledge, f)) {
        excluded.add(
          'Verified evidence does not match the requested ingredient, nutrient or serving basis.',
        )
        continue
      }
      if (d.price > Math.min(p.budget, f.max_price ?? Infinity) || d.price < (f.min_price ?? 0)) {
        excluded.add('Over the price limit.')
        continue
      }
      if (
        d.rating < (f.min_dish_rating ?? 0) ||
        d.spice_level < (f.min_spice ?? 0) ||
        d.spice_level > (f.max_spice ?? 5) ||
        d.prep_minutes + adjustments.preparation > (f.max_prep ?? Infinity)
      )
        continue
      const it = decorate(d, r, p, true, adjustments, knowledge)
      if (it.eta > (f.max_eta ?? Infinity)) {
        excluded.add('Outside the requested delivery time.')
        continue
      }
      fastest = Math.min(it.eta, fastest)
      const score =
        d.rating +
        r.rating * 0.2 -
        it.eta * 0.006 +
        (m.cuisines.includes(r.cuisine) ? 0.35 : 0) +
        (m.restaurants.includes(r.name) ? 0.2 : 0) +
        (m.dishes.includes(d.name) ? 0.3 : 0) -
        (m.spice === null ? 0 : Math.abs(d.spice_level - m.spice) * 0.08)
      found.push({ ...it, score })
    }
    if (found.length > before || f.restaurant_id)
      restaurants.push({
        ...r,
        eta: isFinite(fastest) ? fastest : null,
        matches: found.length - before,
      })
  }
  const key = f.sort
  found.sort((a, b) =>
    key === 'price'
      ? a.price - b.price
      : key === 'rating'
        ? b.rating - a.rating
        : key === 'eta'
          ? a.eta - b.eta
          : key === 'prep'
            ? a.prep_minutes +
              a.etaDetail.preparationDelayMinutes -
              (b.prep_minutes + b.etaDetail.preparationDelayMinutes)
            : b.score - a.score,
  )
  restaurants.sort((a, b) =>
    key === 'eta' ? (a.eta ?? Infinity) - (b.eta ?? Infinity) : b.rating - a.rating,
  )
  log('retrieval', { uid, candidates: found.length, restaurants: restaurants.length })
  return {
    restaurants,
    dishes: found.slice(0, resultLimit).map(({ score, ...d }) => d),
    count: found.length,
    excluded: [...excluded],
  }
}
export const menu = (uid: number, f: Filters & { restaurant_id: string }) => ({
  ...search(uid, { open_only: false, ...f }),
  restaurant: getRestaurant(f.restaurant_id),
})
