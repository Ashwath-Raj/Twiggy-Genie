// Display text shared by the account editor and the authenticated MCP policy resource.
export const dietDefinitions = {
  nonveg: 'Includes vegetarian, egg and non-vegetarian listings.',
  veg: 'Only listings classified as vegetarian. Egg dishes are excluded.',
  eggetarian: 'Includes vegetarian and egg dishes. Excludes non-vegetarian listings.',
  jain: 'Requires both vegetarian classification and an explicit Jain-friendly flag. A name or cuisine is insufficient.',
} as const
