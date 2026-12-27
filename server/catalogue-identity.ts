import { all } from './db.ts'
import type { Dish, Restaurant } from './schema.ts'
import { familyName, normalizeTerms, translate } from './retrieval-ontology.ts'

export type CatalogueIdentity = (dish: Dish, restaurant: Restaurant) => boolean
const conversationalWords = /(?:^|\s)(?:मेरे लिए|मुझे|दिखाइए|दिखाओ|पाहिजे|दाखवा)(?=\s|$)/gu
export function queryTerms(raw: string) {
  return translate(normalizeTerms(raw).replace(conversationalWords, ' '))
}
export function knownFamilies() {
  return [
    ...new Set(
      all<{ name: string }>("SELECT DISTINCT json_extract(body,'$.name') AS name FROM dishes").map(
        (r) => familyName(r.name),
      ),
    ),
  ]
}

// A named dish can be part of a longer catalogue identity, e.g. a regional
// prefix. Do not silently replace it with a different food when there is no
// eligible outlet. Keep descriptive queries available for semantic discovery.
export function namedDishFamilies(term: string) {
  // A single word shared by a dish family and a venue is ambiguous. A dish
  // query must not match everything at an identically branded venue. Full
  // venue names and IDs are handled separately. Keep ordinary ingredient
  // and descriptive searches available to the semantic and evidence lanes.
  const matchWords =
    term.includes(' ') || (!!term && venueNames().some((name) => name.split(' ').includes(term)))
  return new Set(
    knownFamilies().filter((family) => {
      const label = queryTerms(family)
      return label === term || (matchWords && (' ' + label + ' ').includes(' ' + term + ' '))
    }),
  )
}
function venueNames() {
  return all<{ name: string }>("SELECT json_extract(body,'$.name') AS name FROM restaurants").map(
    (row) => normalizeTerms(row.name),
  )
}
export function catalogueIdentity(raw: string): CatalogueIdentity | null {
  const key = normalizeTerms(raw)
  if (/^r\d{3,}$/.test(key)) return (dish) => dish.restaurant_id.toLowerCase() === key
  if (/^d\d{4,}$/.test(key)) return (dish) => dish.id.toLowerCase() === key
  const numbered = key.match(/^(.+) \d+$/)
  if (numbered && venueNames().some((name) => name.replace(/ \d+$/, '') === numbered[1]))
    return (_, restaurant) => normalizeTerms(restaurant.name) === key
  const families = namedDishFamilies(queryTerms(raw))
  return families.size ? (dish) => families.has(familyName(dish.name)) : null
}
