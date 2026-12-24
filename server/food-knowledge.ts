import { all, hash, one } from './db.ts'
import { allergens, type Dish, type Filters } from './schema.ts'
import './food-knowledge-db.ts'

export const normalizeFoodTerm = (term: string) =>
  term.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ')
export const dishSignature = (dish: Dish) =>
  hash(
    JSON.stringify([
      dish.restaurant_id,
      dish.name,
      dish.veg_type,
      dish.jain_friendly,
      Array.isArray(dish.allergens) ? [...dish.allergens].sort() : null,
    ]),
  )

type Recipe = {
  batch: string
  id: string
  source: string
  complete: number
  kind: 'supplier' | 'synthetic'
  signature: string
  version: string
}
type Source = {
  id: string
  category: string
  title: string
  issuer: string
  reference: string
  url: string | null
  published: string
  retrieved: string
  confidence: string
}
type Ingredient = {
  aliases: string[]
  id: string
  name: string
  source: string
  quantity: number | null
  unit: string | null
}
type Allergen = { allergen: Dish['allergens'][number]; source: string }
type IngredientAllergen = Allergen & { ingredient: string; state: 'absent' | 'present' }
type CrossContact = Allergen & { state: 'possible' | 'documented_controls' | 'documented_absence' }
type Nutrition = {
  nutrient: string
  value: number
  unit: string
  serving: number
  servingUnit: string
  source: string
}

export function evidence(dish: Dish) {
  const revision = one<Recipe>(
    `
    SELECT r.batch,r.id,r.complete,r.source,r.signature,b.kind,b.version
    FROM food_active a JOIN food_recipes r ON r.batch=a.batch AND r.dish=a.dish
    JOIN food_imports b ON b.id=r.batch WHERE a.dish=?
  `,
    dish.id,
  )
  if (!revision) return { state: 'menu_only' as const }
  if (
    revision.signature !== dishSignature(dish) ||
    (revision.kind === 'synthetic' && process.env.FOOD_KNOWLEDGE_SYNTHETIC !== '1')
  )
    return { state: 'stale' as const, version: revision.version }
  const ingredients = all<Omit<Ingredient, 'aliases'>>(
    `
    SELECT i.id,i.name,i.source,l.quantity,l.unit FROM food_recipe_ingredients l
    JOIN food_ingredients i ON i.batch=l.batch AND i.id=l.ingredient
    WHERE l.batch=? AND l.recipe=? ORDER BY i.id
  `,
    revision.batch,
    revision.id,
  )
  const names = all<{ ingredient: string; name: string }>(
    `SELECT a.ingredient,a.name FROM food_aliases a JOIN food_recipe_ingredients l
      ON a.batch=l.batch AND a.ingredient=l.ingredient
      WHERE l.batch=? AND l.recipe=? ORDER BY a.language,a.normalized`,
    revision.batch,
    revision.id,
  )
  const assessments = all<IngredientAllergen>(
    `
    SELECT a.ingredient,a.allergen,a.state,a.source FROM food_ingredient_allergens a
    JOIN food_recipe_ingredients l ON l.batch=a.batch AND l.ingredient=a.ingredient
    WHERE l.batch=? AND l.recipe=? ORDER BY a.ingredient,a.allergen
  `,
    revision.batch,
    revision.id,
  )
  const declared = all<Allergen>(
    'SELECT allergen,source FROM food_recipe_allergens WHERE batch=? AND recipe=? ORDER BY allergen',
    revision.batch,
    revision.id,
  )
  const crossContact = all<CrossContact>(
    'SELECT allergen,state,source FROM food_cross_contact WHERE batch=? AND recipe=? ORDER BY allergen',
    revision.batch,
    revision.id,
  )
  const nutrition = all<Nutrition>(
    'SELECT nutrient,value,unit,serving,serving_unit AS servingUnit,source FROM food_nutrition WHERE batch=? AND recipe=? ORDER BY nutrient',
    revision.batch,
    revision.id,
  )
  return {
    state: 'reviewed' as const,
    revision,
    ingredients: ingredients.map((item) => ({
      ...item,
      aliases: names.filter((row) => row.ingredient === item.id).map((row) => row.name),
    })),
    assessments,
    declared,
    crossContact,
    nutrition,
  }
}
export type FoodEvidence = ReturnType<typeof evidence>

export function summarizeFood(knowledge: FoodEvidence) {
  const crossContactByAllergen = Object.fromEntries(
    allergens.options.map((name) => [
      name,
      knowledge.state === 'reviewed'
        ? (knowledge.crossContact.find((entry) => entry.allergen === name)?.state ?? 'unknown')
        : 'unknown',
    ]),
  )
  if (knowledge.state !== 'reviewed')
    return {
      state: knowledge.state,
      version: knowledge.state === 'stale' ? knowledge.version : null,
      crossContact: 'unknown',
      crossContactByAllergen,
      notice:
        knowledge.state === 'stale'
          ? 'Food evidence needs review after a catalogue change. Kitchen cross-contact is unknown.'
          : 'Menu declarations only. Recipe ingredients and kitchen cross-contact are unverified. Simulated orders only.',
    }
  return {
    state: knowledge.revision.kind === 'synthetic' ? 'synthetic' : 'reviewed',
    version: knowledge.revision.version,
    crossContactByAllergen,
    crossContact: knowledge.crossContact.some((row) => row.state === 'possible')
      ? 'possible'
      : knowledge.crossContact.length === 7
        ? 'documented'
        : 'partially_documented',
    notice:
      knowledge.revision.kind === 'synthetic'
        ? 'Synthetic food evidence for testing. No real restaurant claims.'
        : 'Cross-contact evidence applies only to the allergens explicitly documented for this dish.',
  }
}

export function foodSources(knowledge: Extract<FoodEvidence, { state: 'reviewed' }>) {
  return all<Source>(
    'SELECT id,category,title,issuer,reference,url,published,retrieved,confidence FROM food_sources WHERE batch=? ORDER BY id',
    knowledge.revision.batch,
  )
}

export function matchesFood(knowledge: FoodEvidence, filters: Filters) {
  if (!filters.ingredient && !filters.nutrition) return true
  if (knowledge.state !== 'reviewed') return false
  if (filters.ingredient && !ingredientMatch(knowledge, filters.ingredient)) return false
  const n = filters.nutrition
  return (
    !n ||
    knowledge.nutrition.some(
      (r) =>
        r.nutrient === n.nutrient &&
        r.unit === n.unit &&
        r.value <= n.max &&
        r.serving === n.serving.amount &&
        r.servingUnit === n.serving.unit,
    )
  )
}
export function ingredientMatch(knowledge: FoodEvidence, term: string) {
  if (knowledge.state !== 'reviewed') return false
  const normalized = normalizeFoodTerm(term)
  return (
    knowledge.ingredients.some(({ id }) => id === normalized) ||
    Boolean(
      one(
        `
      SELECT 1 FROM food_aliases a JOIN food_recipe_ingredients l
        ON a.batch=l.batch AND a.ingredient=l.ingredient
      WHERE a.normalized=? AND l.batch=? AND l.recipe=? LIMIT 1
    `,
        normalized,
        knowledge.revision.batch,
        knowledge.revision.id,
      ),
    )
  )
}
