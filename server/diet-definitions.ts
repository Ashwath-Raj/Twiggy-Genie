import type { Dish, Profile } from './schema.ts'
// Display text shared by the account editor and the authenticated MCP policy resource.
export const dietDefinitions = {
  nonveg: 'Includes vegetarian, egg and non-vegetarian listings.',
  veg: 'Only listings classified as vegetarian. Egg dishes are excluded.',
  eggetarian: 'Includes vegetarian and egg dishes. Excludes non-vegetarian listings.',
  jain: 'Requires both vegetarian classification and an explicit Jain-friendly flag. A name or cuisine is insufficient.',
} as const

export function dietary(d: Dish, diet: Profile['diet']) {
  return (
    diet === 'nonveg' ||
    (diet === 'jain'
      ? d.jain_friendly === true && d.veg_type === 'veg'
      : diet === 'veg'
        ? d.veg_type === 'veg'
        : d.veg_type !== 'nonveg')
  )
}
