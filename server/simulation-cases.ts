export const simulationCases = {
  composed: 'Compose a scenario timeline',
  delivery: 'Preparation and delivery delays',
  closure: 'Restaurant closes after review',
  hours: 'Closing time passes during checkout',
  depletion: 'Stock runs out after review',
  repricing: 'Price changes after review',
  expiry: 'Review expires before confirmation',
  cart: 'Another session edits the cart',
  restrictions: 'Menu loses allergen metadata',
  rejection: 'Kitchen rejects a simulated order',
  disconnect: 'MCP service pauses during checkout',
  duplicate: 'Customer retries a confirmed purchase',
} as const
