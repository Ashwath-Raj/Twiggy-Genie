import { all, one, user, log } from './db.ts'
import { centers, fail, type Dish, type Filters, type Profile, type Restaurant } from './schema.ts'
export function dietary(d: Dish, diet: Profile['diet']) {
  return (
    diet === 'nonveg' ||
    (diet === 'jain'
      ? d.jain_friendly && d.veg_type === 'veg'
      : diet === 'veg'
        ? d.veg_type === 'veg'
        : d.veg_type !== 'nonveg')
  )
}
export function exclusion(d: Dish, p: Profile, f: Filters = {}) {
  if (!dietary(d, p.diet) || (f.diet && !dietary(d, f.diet)))
    return 'This dish conflicts with your diet.'
  const clash = d.allergens.find((a) => p.allergens.includes(a) || f.exclude_allergens?.includes(a))
  if (clash) return 'This dish lists ' + clash.replace('_', ' ') + '.'
  if (p.dislikes.some((t) => d.name.toLowerCase().includes(t.toLowerCase())))
    return 'This dish matches a saved dislike.'
}
export function distance(r: Restaurant, p: Profile) {
  const a = p.city === r.city ? p.addresses[0] : null
  const [lat, lng] = a ? [a.lat, a.lng] : centers[r.city]
  const rad = Math.PI / 180
  const h =
    Math.sin(((lat - r.lat) * rad) / 2) ** 2 +
    Math.cos(r.lat * rad) * Math.cos(lat * rad) * Math.sin(((lng - r.lng) * rad) / 2) ** 2
  return Math.round(12742 * Math.asin(Math.sqrt(Math.min(1, h))) * 100) / 100
}
export function decorate(d: Dish, r: Restaurant, p: Profile, available: boolean) {
  const km = distance(r, p)
  return {
    ...d,
    restaurant: r.name,
    cuisine: r.cuisine,
    city: r.city,
    is_open: r.is_open,
    available,
    km,
    eta: d.prep_minutes + Math.ceil((km * 60) / 25),
  }
}
export type Item = ReturnType<typeof decorate>
export function getRestaurant(id: string): Restaurant {
  const row = one<{ body: string }>('SELECT body FROM restaurants WHERE id=?', id)
  return row ? JSON.parse(row.body) : fail('NOT_FOUND', 'Restaurant not found.', 404)
}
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
  if (!d.is_open) fail('CLOSED', 'This restaurant is closed. Pick an open restaurant.')
  if (!d.available) fail('UNAVAILABLE', 'This dish is unavailable. Please pick another.')
  if (p.city !== d.city) fail('CITY', 'Change your delivery city first.')
  const reason = exclusion(d, p)
  if (reason) fail('RESTRICTED', reason)
}
export function memory(uid: number) {
  const receipts = user(uid).memory
    ? all<{ receipt: string }>(
        "SELECT receipt FROM orders WHERE uid=? AND status!='CANCELLED' ORDER BY created DESC LIMIT 20",
        uid,
      ).map(
        (r) => JSON.parse(r.receipt) as { items: (Item & { quantity: number })[]; total: number },
      )
    : []
  const items = receipts.flatMap((x) => x.items)
  function top(keys: string[]) {
    const counts = new Map<string, number>()
    for (const k of keys) counts.set(k, (counts.get(k) ?? 0) + 1)
    return [...counts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map((x) => x[0])
  }
  return {
    dishes: top(items.map((d) => d.name)),
    restaurants: top(items.map((d) => d.restaurant)),
    cuisines: top(items.map((d) => d.cuisine)),
    spice: items.length
      ? Math.round(items.reduce((v, d) => v + d.spice_level, 0) / items.length)
      : null,
    typical: receipts.length
      ? Math.round(receipts.reduce((v, r) => v + r.total, 0) / receipts.length)
      : null,
    receipts,
  }
}
export function search(uid: number, f: Filters) {
  const p = user(uid),
    m = memory(uid)
  const rs = f.restaurant_id
    ? [getRestaurant(f.restaurant_id)]
    : all<{ body: string }>('SELECT body FROM restaurants WHERE city=?', f.city ?? p.city).map(
        (row) => JSON.parse(row.body) as Restaurant,
      )
  const restaurants: (Restaurant & { eta: number | null; matches: number })[] = [],
    found: (Item & { score: number })[] = []
  const words = (f.query ?? '').toLowerCase().split(/\s+/)
  const excluded = new Set<string>()
  for (const r of rs) {
    if (
      (!r.is_open && f.open_only !== false) ||
      r.rating < (f.min_rating ?? 0) ||
      (f.cuisine && !r.cuisine.toLowerCase().includes(f.cuisine.toLowerCase()))
    )
      continue
    const before = found.length
    let fastest = Infinity
    for (const row of all<{ body: string }>(
      'SELECT body FROM dishes WHERE rid=? AND available=1',
      r.id,
    )) {
      const d: Dish = JSON.parse(row.body)
      const label = [d.name, r.name, r.cuisine, d.id, r.id].join(' ').toLowerCase()
      if (!words.every((w) => label.includes(w))) continue
      const reason = exclusion(d, p, f)
      if (reason) {
        excluded.add(reason)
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
        d.prep_minutes > (f.max_prep ?? Infinity)
      )
        continue
      const it = decorate(d, r, p, true)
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
            ? a.prep_minutes - b.prep_minutes
            : b.score - a.score,
  )
  restaurants.sort((a, b) =>
    key === 'eta' ? (a.eta ?? Infinity) - (b.eta ?? Infinity) : b.rating - a.rating,
  )
  log('retrieval', { uid, candidates: found.length, restaurants: restaurants.length })
  return {
    restaurants,
    dishes: found.slice(0, f.limit ?? 50).map(({ score, ...d }) => d),
    count: found.length,
    excluded: [...excluded],
  }
}
export const menu = (uid: number, f: Filters & { restaurant_id: string }) => ({
  ...search(uid, { open_only: false, ...f }),
  restaurant: getRestaurant(f.restaurant_id),
})
