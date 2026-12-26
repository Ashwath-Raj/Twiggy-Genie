import type { Dish, Profile } from '../schema.ts'

export const averageSpeed = 25

export function estimate(
  km: number,
  prep: Dish['prep_minutes'],
  savedAddress: boolean,
  adjustments: { preparation: number; delivery: number },
) {
  const transit = Math.ceil((km * 60) / averageSpeed)
  const nominal = prep + transit + adjustments.preparation + adjustments.delivery
  // Straight-line distance is not road distance. This range is a simulation allowance,
  // not a prediction interval established against delivery data.
  const tolerance = Math.max(5, Math.ceil(transit * 0.35)) + (savedAddress ? 0 : 3)
  return {
    minutes: nominal,
    window: { earliest: Math.max(1, nominal - tolerance), latest: nominal + tolerance },
    preparationMinutes: prep,
    travelMinutes: transit,
    preparationDelayMinutes: adjustments.preparation,
    deliveryDelayMinutes: adjustments.delivery,
    distanceKm: km,
    assumedSpeedKph: averageSpeed,
    destinationBasis: savedAddress ? ('saved_address' as const) : ('city_centre' as const),
    simulated: true as const,
  }
}

export const hasSavedAddress = (p: Profile, city: Profile['city']) =>
  p.city === city && !!p.addresses[0]
