import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MenuLine, MenuPage } from '../server/discovery/menu-layout.ts'

process.env.DB_PATH = ':memory:'
const { extractMenu } = await import('../server/discovery/menu-drafts.ts')

const line = (
  text: string,
  x0: number,
  x1: number,
  y0: number,
  block = 1,
  confidence = 95,
): MenuLine => ({ text, block, confidence, bounds: { x0, x1, y0, y1: y0 + 16 } })
const page = (number: number, lines: MenuLine[]): MenuPage => ({
  page: number,
  width: 1000,
  height: 1100,
  confidence: 92,
  lines,
  text: lines.map((line) => line.text).join('\n'),
})
const source = { checksum: 'fixture', language: 'auto', confidence: 92 }

test('layout keeps column sections, printed prices and wrapped descriptions with their page regions', () => {
  const left = [
    line('Breakfast:', 45, 200, 50),
    line('मसाला डोसा', 45, 230, 80),
    line('₹१५०', 250, 290, 81, 3),
    line('Potato filling and', 58, 225, 101),
    line('sambar on the side.', 58, 268, 123),
    line('Plain Idli INR 80', 45, 330, 160),
  ]
  const right = [
    line('Bowls:', 550, 680, 50, 2),
    line('Quinoa Bowl USD 9.50', 550, 800, 80, 2),
    line('Vegetable Bowl 8.00 USD', 550, 855, 109, 2, 65),
    line('Ask about availability', 550, 800, 190, 2),
  ]
  const result = extractMenu(
    [page(1, [...left, ...right]), page(2, [left[0], line('Plain Idli INR 80', 45, 330, 160)])],
    source,
  )
  assert.deepEqual(
    result.entries.map(({ name, section, price, currency }) => [name, section, price, currency]),
    [
      ['मसाला डोसा', 'Breakfast', 150, 'INR'],
      ['Plain Idli', 'Breakfast', 80, 'INR'],
      ['Quinoa Bowl', 'Bowls', 9.5, 'USD'],
      ['Vegetable Bowl', 'Bowls', 8, 'USD'],
    ],
  )
  assert.equal(result.entries[0].description, 'Potato filling and sambar on the side.')
  assert.deepEqual(
    result.entries[1].regions?.map(({ page }) => page),
    [1, 2],
  )
  assert.deepEqual(
    result.unmatched.map(({ text }) => text),
    ['Ask about availability'],
  )
  assert.equal(result.entries.at(-1)?.reviewRequired, true)
  assert.equal(result.pages?.length, 2)
})
test('conflicting currencies and missing prices are retained for review rather than filled', () => {
  const output = extractMenu(
    [
      page(1, [
        line('Seasonal specials:', 20, 300, 10),
        line('Dosa INR 80 USD', 20, 300, 40),
        line('Winter soup', 20, 300, 60),
        line('Quinoa 9,50 EUR', 20, 300, 90),
        line('Family Dosa 100 / 150', 20, 320, 120),
      ]),
    ],
    source,
  )
  assert.equal(output.entries[0].price, 9.5)
  assert.equal(output.unmatched.length, 3)
})
