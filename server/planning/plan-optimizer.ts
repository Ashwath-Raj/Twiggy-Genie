export type PlanOption<T> = {
  value: T
  family: string
  cuisine: string
  cost: number
  score: number
}
type Edge = { to: number; reverse: number; capacity: number; cost: number }

export function optimizeMeals<T>(slots: PlanOption<T>[][], familyLimit: number, budget: number) {
  const families = new Map<string, number>()
  for (const options of slots)
    for (const { family } of options)
      if (!families.has(family)) families.set(family, families.size + slots.length)
  const source = families.size + slots.length
  const sink = source + 1
  const graph: Edge[][] = Array.from({ length: sink + 1 }, () => [])
  function connect(from: number, to: number, capacity: number, cost: number) {
    const edge = { to, reverse: graph[to].length, capacity, cost }
    graph[to].push({ to: from, reverse: graph[from].length, capacity: 0, cost: -cost })
    graph[from].push(edge)
    return edge
  }
  const entries = slots.map((options, index) => {
    const cheapest = new Map<string, PlanOption<T>>()
    for (const option of options) {
      const prior = cheapest.get(option.family)
      if (!prior || option.cost < prior.cost) cheapest.set(option.family, option)
    }
    connect(source, index, 1, 0)
    return [...cheapest.values()].map((option) => ({
      option,
      edge: connect(index, families.get(option.family)!, 1, option.cost),
    }))
  })
  for (const vertex of families.values()) connect(vertex, sink, familyLimit, 0)
  // Successive shortest residual paths find the cheapest assignment even when meals
  // have different opening hours. Reverse edges can move an earlier choice.
  let minimum = 0
  for (let flow = 0; flow < slots.length; flow++) {
    const distance = Array<number>(graph.length).fill(Infinity)
    const parent: ([number, Edge] | undefined)[] = Array(graph.length)
    const queued = new Set([source])
    const queue = [source]
    distance[source] = 0
    for (let i = 0; i < queue.length; i++) {
      const from = queue[i]
      queued.delete(from)
      for (const edge of graph[from]) {
        const value = distance[from] + edge.cost
        if (!edge.capacity || value >= distance[edge.to]) continue
        distance[edge.to] = value
        parent[edge.to] = [from, edge]
        if (!queued.has(edge.to)) {
          queue.push(edge.to)
          queued.add(edge.to)
        }
      }
    }
    if (!parent[sink]) return { minimum: null, selected: null }
    minimum += distance[sink]
    for (let node = sink; node !== source;) {
      const [from, edge] = parent[node]!
      edge.capacity--
      graph[node][edge.reverse].capacity++
      node = from
    }
  }
  if (minimum > budget) return { minimum, selected: null }

  const selected = entries.map((options) => options.find(({ edge }) => !edge.capacity)!.option)
  let remaining = budget - minimum
  for (let index = 0; index < slots.length; index++) {
    const old = selected[index]
    const other = selected.filter((_, i) => i !== index)
    const rank = (option: PlanOption<T>) =>
      option.score -
      other.filter((meal) => meal.cuisine === option.cuisine).length * 0.8 -
      other.filter((meal) => meal.family === option.family).length * 1.6
    let best = old
    let bestRank = rank(old)
    for (const option of slots[index]) {
      if (option.cost > remaining + old.cost) continue
      if (other.filter((meal) => meal.family === option.family).length >= familyLimit) continue
      const score = rank(option)
      if (score > bestRank || (score === bestRank && option.cost < best.cost)) {
        best = option
        bestRank = score
      }
    }
    remaining += old.cost - best.cost
    selected[index] = best
  }
  return { minimum, selected }
}
