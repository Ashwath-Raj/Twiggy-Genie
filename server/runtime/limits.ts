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
  if ((tool === 'get_menu' || tool === 'search_restaurants') && args.restaurant_id && !args.query) {
    return JSON.stringify([
      'restaurant-read',
      canonical({
        limit: 50,
        sort: 'recommended',
        open_only: tool === 'search_restaurants',
        ...args,
      }),
    ])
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
