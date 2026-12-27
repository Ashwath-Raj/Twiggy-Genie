// Normalize only values whose equivalence is part of the tool contract.
// Keep opaque IDs, tickets and ordered lists byte-for-byte.
function canonical(value: unknown, field = ''): unknown {
  if (Array.isArray(value)) {
    const items = value.map((x) => canonical(x))
    return field === 'exclude_allergens' ? [...new Set(items)].sort() : items
  }
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, canonical(v, k)]),
    )
  if (typeof value === 'string' && ['query', 'cuisine'].includes(field))
    return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
  return value
}
export function actionKey(tool: string, args: Record<string, unknown>) {
  if (tool === 'get_menu' || tool === 'search_restaurants') {
    const applicable: Record<string, unknown> = {
      limit: 50,
      sort: 'recommended',
      open_only: tool === 'search_restaurants',
      ...args,
    }
    if (typeof applicable.query === 'string' && !applicable.query.trim()) delete applicable.query
    if (Array.isArray(applicable.exclude_allergens) && !applicable.exclude_allergens.length)
      delete applicable.exclude_allergens
    // A nonempty search query invokes hybrid ranking, unlike a menu query.
    // Only merge reads that actually delegate to the same catalogue projection.
    const operation = applicable.restaurant_id && !applicable.query ? 'restaurant-read' : tool
    return JSON.stringify([operation, canonical(applicable)])
  }
  return JSON.stringify([tool, canonical(args)])
}
export function orderedTasks(tasks: readonly { id: number; dependsOn?: number }[]) {
  const done = new Set<number>()
  for (const t of tasks) {
    if (done.has(t.id) || (t.dependsOn !== undefined && !done.has(t.dependsOn))) return false
    done.add(t.id)
  }
  return true
}
