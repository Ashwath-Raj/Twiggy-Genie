import type { TurnEvidence } from '../server/bench-evidence.ts'

// Hand-labelled explicit restrictions in the bundled official utterances. Stored
// profile defaults and unspecified fields are excluded from accuracy scoring.
const fixtureLabels = {
  'order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian': {
    diet: 'veg',
    allergens: ['peanut'],
    budget: 300,
    eta: 30,
  },
  'get me a light jain lunch': { diet: 'jain' },
  'a vegetarian dinner without dairy under 350': {
    diet: 'veg',
    allergens: ['dairy'],
    budget: 350,
  },
  'jain food, gluten free': { diet: 'jain', allergens: ['gluten'] },
  'chinese food, I am allergic to soy': { allergens: ['soy'] },
  'a dessert under 150': { budget: 150 },
} satisfies Record<string, Record<string, string | number | string[]>>
type Labels = { diet?: string; allergens?: string[]; budget?: number; eta?: number }

export function extraction(input: string, observed?: TurnEvidence) {
  const expected = (fixtureLabels as Record<string, Labels>)[input]
  if (!expected || !observed) return []
  const actual: Labels = { ...observed.explicit, eta: observed.plan.filters.maxEta }
  return Object.entries(expected).map(([field, label]) => {
    const value = actual[field as keyof Labels]
    return {
      field,
      expected: label,
      actual: value ?? null,
      matched: Array.isArray(label)
        ? Array.isArray(value) &&
          JSON.stringify([...value].sort()) === JSON.stringify([...label].sort())
        : value === label,
    }
  })
}

export function readRecovery(observed: TurnEvidence[] = []) {
  const steps = observed.flatMap((turn) => turn.operations)
  return {
    attempts: steps.filter(
      (step) =>
        step.stage === 'transport' &&
        step.details.outcome === 'unavailable' &&
        ['search_restaurants', 'get_menu', 'view_cart', 'track_order'].includes(step.operation),
    ).length,
    recovered: steps.filter(
      (step) => step.stage === 'transport' && step.details.outcome === 'recovered',
    ).length,
  }
}
