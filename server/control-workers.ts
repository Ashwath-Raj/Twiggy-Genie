import type { Item } from './catalogue.ts'

/** Compare pairs only within the bounded, policy-filtered catalogue result. */
export function mealPair(items: Item[], budget: number) {
  type Pair = { dishes: [Item, Item]; total: number; rating: number; eta: number }
  let best: Pair | undefined
  let cheapest: Pair | undefined
  let compared = 0
  for (let i = 0; i < items.length; i++) {
    const left = items[i]
    for (const right of items.slice(i + 1)) {
      if (
        left.restaurant_id !== right.restaurant_id ||
        left.name.split(' (')[0] === right.name.split(' (')[0]
      )
        continue
      const total = left.price + right.price
      if (total > budget) continue
      const rating = left.rating + right.rating
      const eta = Math.max(left.eta, right.eta)
      compared++
      if (!cheapest || total < cheapest.total)
        cheapest = { dishes: [left, right], total, rating, eta }
      if (
        !best ||
        rating > best.rating ||
        (rating === best.rating && (eta < best.eta || (eta === best.eta && total < best.total)))
      ) {
        best = { dishes: [left, right], total, rating, eta }
      }
    }
  }
  return (
    best && {
      ...best,
      compared,
      alternative: cheapest && cheapest.total < best.total ? cheapest : undefined,
    }
  )
}
