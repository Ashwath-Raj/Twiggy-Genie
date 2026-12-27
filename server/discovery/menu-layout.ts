export type MenuBounds = { x0: number; y0: number; x1: number; y1: number }
export type MenuLine = {
  text: string
  confidence: number
  bounds: MenuBounds
  block: number
  nameConfidence?: number
  priceConfidence?: number
}
export type MenuPage = {
  page: number
  text: string
  width: number
  height: number
  confidence: number
  lines: MenuLine[]
}
type LayoutLine = MenuLine & { column: number }

const rowOrder = (a: MenuLine, b: MenuLine) =>
  a.bounds.y0 - b.bounds.y0 || a.bounds.x0 - b.bounds.x0
const height = (line: MenuLine) => line.bounds.y1 - line.bounds.y0
const centerline = (line: MenuLine) => (line.bounds.y1 + line.bounds.y0) / 2
const isPrice = (text: string) =>
  /^(?:₹|Rs\.?|INR|USD|EUR|GBP|\$|€|£)?\s*\p{Nd}+(?:[,.]\p{Nd}+)*\s*(?:₹|Rs\.?|INR|USD|EUR|GBP|\$|€|£)?$/iu.test(
    text,
  )

export function layoutPage(page: MenuPage) {
  const lines = page.lines.slice().sort(rowOrder)
  const gaps = Array.from({ length: 23 }, (_, i) => (0.28 + i * 0.02) * page.width)
  let gutter: number | undefined
  let best = -Infinity
  for (const x of gaps) {
    const left = lines.filter((line) => line.bounds.x1 < x && !isPrice(line.text))
    const right = lines.filter((line) => line.bounds.x0 > x && !isPrice(line.text))
    if (left.length < 2 || right.length < 2) continue
    const crossing =
      lines.length - lines.filter((line) => line.bounds.x1 < x || line.bounds.x0 > x).length
    if (crossing > 2) continue
    const gap =
      Math.min(...right.map((line) => line.bounds.x0)) -
      Math.max(...left.map((line) => line.bounds.x1))
    if (gap < page.width * 0.045) continue
    const score = Math.min(left.length, right.length) * 4 - crossing * 5 + gap / page.width
    if (score > best) {
      gutter = x
      best = score
    }
  }
  const column = (line: MenuLine) =>
    gutter === undefined ? 1 : line.bounds.x1 < gutter ? 1 : line.bounds.x0 > gutter ? 2 : 0
  const full = lines.filter((line) => column(line) === 0)
  const layout: LayoutLine[] = []
  function addRegion(region: MenuLine[]) {
    for (const col of gutter === undefined ? [1] : [1, 2]) {
      const entries = region.filter((line) => column(line) === col)
      const used = new Set<MenuLine>()
      for (const line of entries) {
        if (used.has(line) || isPrice(line.text)) continue
        const prices = entries
          .filter(
            (amount) =>
              !used.has(amount) &&
              isPrice(amount.text) &&
              amount.bounds.x0 > line.bounds.x1 &&
              Math.abs(centerline(amount) - centerline(line)) <=
                Math.max(height(amount), height(line)) * 0.45,
          )
          .sort((a, b) => a.bounds.x0 - b.bounds.x0)
        const price = prices.length === 1 ? prices[0] : undefined
        if (price) used.add(price)
        layout.push({
          ...line,
          column: col,
          text: price ? line.text + ' ' + price.text : line.text,
          confidence: price ? Math.min(line.confidence, price.confidence) : line.confidence,
          nameConfidence: price ? line.confidence : line.nameConfidence,
          priceConfidence: price ? price.confidence : line.priceConfidence,
          bounds: price ? { ...line.bounds, x1: price.bounds.x1 } : line.bounds,
        })
      }
      for (const line of entries)
        if (isPrice(line.text) && !used.has(line)) layout.push({ ...line, column: col })
    }
  }
  let remaining = lines.filter((line) => column(line) !== 0)
  for (const heading of full) {
    addRegion(remaining.filter((line) => line.bounds.y0 < heading.bounds.y0))
    layout.push({ ...heading, column: 0 })
    remaining = remaining.filter((line) => line.bounds.y0 >= heading.bounds.y0)
  }
  addRegion(remaining)
  return layout
}

export function menuDigits(value: string) {
  const zeros = [0x0966, 0x09e6, 0x0be6, 0x0c66, 0x0ce6]
  return value.replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0)!
    const zero = zeros.find((start) => code >= start && code < start + 10)
    return zero !== undefined ? String(code - zero) : digit
  })
}
