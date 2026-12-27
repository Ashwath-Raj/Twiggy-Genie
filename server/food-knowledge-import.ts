import { mutate } from './persistence/mutation-receipts.ts'
import { randomUUID } from 'node:crypto'
import type { Express, RequestHandler } from 'express'
import { z } from 'zod'
import { all, hash, one, run } from './db.ts'
import { requireOperator } from './roles.ts'
import { fail } from './schema.ts'
import { foodMigration } from './food-knowledge-db.ts'
import { nutrientUnit } from './food-filters.ts'
import { dishSignature, normalizeFoodTerm } from './food-knowledge.ts'
import {
  foodImportEnvelope,
  foodReview,
  foodSchemas,
  type FoodImport,
} from './food-knowledge-schema.ts'

type Finding = { path: string; message: string }
type Batch = {
  id: string
  version: string
  checksum: string
  kind: FoodImport['kind']
  status: 'pending_review' | 'verified' | 'rejected' | 'superseded'
  payload: string
  submitted_by: number
}
function parsedRows<T>(values: unknown[], schema: z.ZodType<T>, group: string, errors: Finding[]) {
  return values.flatMap((value, index) => {
    const path = group + '.' + index
    const parsed = schema.safeParse(value)
    if (parsed.success) return [{ value: parsed.data, path }]
    for (const issue of parsed.error.issues) {
      const at = [path, ...issue.path].join('.')
      errors.push({ path: at, message: issue.message })
    }
    return []
  })
}

const authority = {
  recipe: ['restaurant_recipe', 'supplier_recipe', 'reviewed_record'],
  ingredient: [
    'restaurant_recipe',
    'supplier_recipe',
    'supplier_spec',
    'official_declaration',
    'reviewed_record',
  ],
  declaration: [
    'restaurant_menu',
    'restaurant_recipe',
    'supplier_recipe',
    'supplier_spec',
    'official_declaration',
    'reviewed_record',
  ],
  kitchen: ['kitchen_assessment'],
}

function validate(raw: unknown) {
  const errors: Finding[] = []
  const warnings: Finding[] = []
  const envelope = foodImportEnvelope.safeParse(raw)
  if (!envelope.success) {
    for (const issue of envelope.error.issues)
      errors.push({ path: issue.path.join('.'), message: issue.message })
  }
  // Read well-formed collections even when another collection or the envelope is malformed.
  const object = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {}
  const rows = (key: string) => (Array.isArray(object[key]) ? (object[key] as unknown[]) : [])
  const sources = parsedRows(rows('sources'), foodSchemas.sources, 'sources', errors)
  const ingredients = parsedRows(
    rows('ingredients'),
    foodSchemas.ingredients,
    'ingredients',
    errors,
  )
  const recipes = parsedRows(rows('recipes'), foodSchemas.recipes, 'recipes', errors)
  const issue = (path: string, message: string) => errors.push({ path, message })
  const warn = (path: string, message: string) => warnings.push({ path, message })
  function unique(values: string[], path: string) {
    const seen = new Set<string>()
    for (const [i, value] of values.entries()) {
      if (seen.has(value)) issue(path + '.' + i, 'Duplicate identity: ' + value)
      seen.add(value)
    }
    return seen
  }
  for (const values of [sources, ingredients, recipes]) {
    const seen = new Set<string>()
    for (const { value, path } of values) {
      if (seen.has(value.id)) issue(path + '.id', 'Duplicate identity: ' + value.id)
      seen.add(value.id)
    }
  }
  const sourceById = new Map(sources.map(({ value }) => [value.id, value]))
  const ingredientIds = new Set(ingredients.map(({ value }) => value.id))
  const dishIds = new Set<string>()
  const reviewIssues: Finding[] = []
  function ref(path: string, id: string, use: keyof typeof authority, restaurantId?: string) {
    const source = sourceById.get(id)
    if (!source) return issue(path, 'Unknown source: ' + id)
    if (source.restaurantId && restaurantId && restaurantId !== source.restaurantId)
      issue(path, 'Source is scoped to a different restaurant.')
    if (!authority[use].includes(source.category) || source.confidence === 'low')
      reviewIssues.push({
        path,
        message: 'Source category or confidence cannot establish this fact.',
      })
  }
  const today = new Date().toISOString().slice(0, 10)
  for (const { value, path } of sources) {
    if (value.published > value.retrieved || value.retrieved > today)
      issue(
        path,
        'Publication must precede or match retrieval, and retrieval cannot be in the future.',
      )
    if (
      ['restaurant_menu', 'restaurant_recipe', 'kitchen_assessment'].includes(value.category) &&
      !value.restaurantId
    )
      issue(path + '.restaurantId', 'This source requires an explicit restaurant scope.')
    if (value.restaurantId && !one('SELECT 1 FROM restaurants WHERE id=?', value.restaurantId))
      issue(path + '.restaurantId', 'Unknown restaurant.')
  }
  for (const { value, path } of ingredients) {
    ref(path + '.source', value.source, 'ingredient')
    unique(
      [
        normalizeFoodTerm(value.name),
        ...value.aliases.filter((a) => a.language === 'en').map((a) => normalizeFoodTerm(a.name)),
      ],
      path + '.englishNames',
    )
    unique(
      value.aliases.map((a) => a.language + ':' + normalizeFoodTerm(a.name)),
      path + '.aliases',
    )
    unique(
      value.allergens.map((a) => a.allergen),
      path + '.allergens',
    )
    value.allergens.forEach((a, i) =>
      ref(path + '.allergens.' + i + '.source', a.source, 'ingredient'),
    )
    if (value.allergens.length < 7)
      warn(path + '.allergens', 'Unassessed allergens remain unknown.')
  }
  for (const { value, path } of recipes) {
    if (dishIds.has(value.dishId)) issue(path + '.dishId', 'Duplicate dish association.')
    dishIds.add(value.dishId)
    const row = one<{ rid: string }>('SELECT rid FROM dishes WHERE id=?', value.dishId)
    if (row?.rid !== value.restaurantId)
      issue(path + '.restaurantId', 'Dish does not belong to this restaurant.')
    const existing = one<{ dish: string }>('SELECT dish FROM food_recipe_ids WHERE id=?', value.id)
    if (existing && existing.dish !== value.dishId)
      issue(path + '.id', 'Recipe identity already belongs to another dish.')
    ref(path + '.source', value.source, 'recipe', value.restaurantId)
    unique(
      value.ingredients.map((x) => x.ingredient),
      path + '.ingredients',
    )
    unique(
      value.declaredAllergens.map((x) => x.allergen),
      path + '.declaredAllergens',
    )
    unique(
      value.crossContact.map((x) => x.allergen),
      path + '.crossContact',
    )
    unique(
      value.nutrition.map((x) => x.nutrient),
      path + '.nutrition',
    )
    if (value.complete && !value.ingredients.length)
      issue(path + '.ingredients', 'Complete recipes require ingredients.')
    if (!value.complete) warn(path + '.complete', 'Ingredient list is incomplete.')
    if (value.crossContact.length < 7)
      warn(path + '.crossContact', 'Undocumented kitchen cross-contact remains unknown.')
    value.ingredients.forEach((line, i) => {
      if (!ingredientIds.has(line.ingredient))
        issue(path + '.ingredients.' + i + '.ingredient', 'Unknown ingredient.')
      const ingredient = ingredients.find(({ value }) => value.id === line.ingredient)?.value
      if (ingredient) {
        const related = [ingredient.source, ...ingredient.allergens.map((a) => a.source)]
        for (const sourceId of related) {
          const scope = sourceById.get(sourceId)?.restaurantId
          if (scope && scope !== value.restaurantId)
            issue(
              path + '.ingredients.' + i,
              'Ingredient evidence belongs to a different restaurant.',
            )
        }
      }
    })
    value.declaredAllergens.forEach((a, i) =>
      ref(
        path + '.declaredAllergens.' + i + '.source',
        a.source,
        'declaration',
        value.restaurantId,
      ),
    )
    value.crossContact.forEach((a, i) =>
      ref(path + '.crossContact.' + i + '.source', a.source, 'kitchen', value.restaurantId),
    )
    value.nutrition.forEach((n, i) => {
      const at = path + '.nutrition.' + i
      ref(at + '.source', n.source, 'declaration', value.restaurantId)
      if (n.unit !== nutrientUnit(n.nutrient))
        issue(at + '.unit', 'Use the canonical unit for this nutrient.')
      if (
        n.serving.unit === 'g' &&
        (n.unit === 'g' ? n.value : n.unit === 'mg' ? n.value / 1000 : 0) > n.serving.amount
      )
        issue(at + '.value', 'Nutrient mass exceeds the serving mass.')
    })
  }
  const payload =
    envelope.success && !errors.length
      ? {
          ...envelope.data,
          sources: sources.map((r) => r.value),
          ingredients: ingredients.map((r) => r.value),
          recipes: recipes.map((r) => r.value),
        }
      : undefined
  return {
    payload,
    errors,
    warnings: [...warnings, ...reviewIssues],
    reviewIssues,
    counts: {
      sources: rows('sources').length,
      ingredients: rows('ingredients').length,
      recipes: rows('recipes').length,
    },
  }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => JSON.stringify(key) + ':' + canonical(item))
        .join(',') +
      '}'
    )
  return JSON.stringify(value)
}
function event(batch: string, actor: number, status: string, reason: string | null = null) {
  run(
    'INSERT INTO food_import_events(batch,actor,time,status,reason) VALUES(?,?,?,?,?)',
    batch,
    actor,
    Date.now(),
    status,
    reason,
  )
}
const byId = (id: string) => one<Batch>('SELECT * FROM food_imports WHERE id=?', id)
function submit(raw: unknown, uid: number, dryRun: boolean) {
  const result = validate(raw)
  const { payload, reviewIssues, ...report } = result
  if (!payload) return { ...report, status: 'invalid' }
  const checksum = hash(canonical(payload))
  const previous = one<Batch>('SELECT * FROM food_imports WHERE version=?', payload.version)
  if (previous && previous.checksum !== checksum) {
    return {
      ...report,
      status: 'invalid',
      errors: [{ path: 'version', message: 'Version already exists with different content.' }],
    }
  }
  if (dryRun || previous)
    return { ...report, checksum, status: dryRun ? 'dry_run' : previous?.status, id: previous?.id }
  const id = randomUUID()
  run(
    'INSERT INTO food_imports(id,version,checksum,kind,status,payload,submitted_by,submitted_at) VALUES(?,?,?,?,?,?,?,?)',
    id,
    payload.version,
    checksum,
    payload.kind,
    'pending_review',
    JSON.stringify(payload),
    uid,
    Date.now(),
  )
  for (const recipe of payload.recipes) {
    const dish = JSON.parse(
      one<{ body: string }>('SELECT body FROM dishes WHERE id=?', recipe.dishId)!.body,
    )
    run('INSERT INTO food_submitted_scope VALUES(?,?,?)', id, recipe.dishId, dishSignature(dish))
  }
  event(id, uid, 'pending_review')
  return { ...report, checksum, status: 'pending_review', id }
}

function publish(batch: Batch, payload: FoodImport, uid: number) {
  const previous = new Set<string>()
  for (const recipe of payload.recipes) {
    const current = one<{ batch: string }>(
      'SELECT batch FROM food_active WHERE dish=?',
      recipe.dishId,
    )?.batch
    if (current !== recipe.supersedes)
      fail(
        'STALE_FOOD_REVISION',
        'Food evidence changed. Import a correction against the current revision.',
      )
    if (current) {
      const prior = one<{ id: string }>(
        'SELECT id FROM food_recipes WHERE batch=? AND dish=?',
        current,
        recipe.dishId,
      )
      if (prior?.id !== recipe.id)
        fail('FOOD_RECIPE_ID', 'Retain the existing recipe identity when publishing a correction.')
      previous.add(current)
    }
    const dish = JSON.parse(
      one<{ body: string }>('SELECT body FROM dishes WHERE id=?', recipe.dishId)!.body,
    )
    const submitted = one<{ signature: string }>(
      'SELECT signature FROM food_submitted_scope WHERE batch=? AND dish=?',
      batch.id,
      recipe.dishId,
    )
    if (submitted?.signature !== dishSignature(dish))
      fail(
        'STALE_FOOD_CATALOGUE',
        'The dish changed after submission. Reconfirm its identity and submit a fresh batch.',
      )
  }
  for (const s of payload.sources)
    run(
      'INSERT INTO food_sources VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      batch.id,
      s.id,
      s.category,
      s.title,
      s.issuer,
      s.reference,
      s.url ?? null,
      s.restaurantId ?? null,
      s.published,
      s.retrieved,
      s.confidence,
    )
  for (const ingredient of payload.ingredients) {
    run('INSERT OR IGNORE INTO food_ingredient_ids VALUES(?)', ingredient.id)
    run(
      'INSERT INTO food_ingredients VALUES(?,?,?,?)',
      batch.id,
      ingredient.id,
      ingredient.name,
      ingredient.source,
    )
    for (const alias of [{ name: ingredient.name, language: 'en' }, ...ingredient.aliases])
      run(
        'INSERT INTO food_aliases VALUES(?,?,?,?,?)',
        batch.id,
        ingredient.id,
        alias.language,
        alias.name,
        normalizeFoodTerm(alias.name),
      )
    for (const a of ingredient.allergens)
      run(
        'INSERT INTO food_ingredient_allergens VALUES(?,?,?,?,?)',
        batch.id,
        ingredient.id,
        a.allergen,
        a.status,
        a.source,
      )
  }
  for (const r of payload.recipes) {
    const dish = JSON.parse(
      one<{ body: string }>('SELECT body FROM dishes WHERE id=?', r.dishId)!.body,
    )
    run('INSERT OR IGNORE INTO food_recipe_ids VALUES(?,?)', r.id, r.dishId)
    run(
      'INSERT INTO food_recipes VALUES(?,?,?,?,?,?,?,?)',
      batch.id,
      r.id,
      r.dishId,
      r.restaurantId,
      Number(r.complete),
      r.source,
      dishSignature(dish),
      r.supersedes ?? null,
    )
    for (const i of r.ingredients)
      run(
        'INSERT INTO food_recipe_ingredients VALUES(?,?,?,?,?)',
        batch.id,
        r.id,
        i.ingredient,
        i.quantity?.value ?? null,
        i.quantity?.unit ?? null,
      )
    for (const a of r.declaredAllergens)
      run('INSERT INTO food_recipe_allergens VALUES(?,?,?,?)', batch.id, r.id, a.allergen, a.source)
    for (const a of r.crossContact)
      run(
        'INSERT INTO food_cross_contact VALUES(?,?,?,?,?)',
        batch.id,
        r.id,
        a.allergen,
        a.status,
        a.source,
      )
    for (const n of r.nutrition)
      run(
        'INSERT INTO food_nutrition VALUES(?,?,?,?,?,?,?,?)',
        batch.id,
        r.id,
        n.nutrient,
        n.value,
        n.unit,
        n.serving.amount,
        n.serving.unit,
        n.source,
      )
    run(
      'INSERT INTO food_active VALUES(?,?) ON CONFLICT(dish) DO UPDATE SET batch=excluded.batch',
      r.dishId,
      batch.id,
    )
    run(
      'UPDATE users SET version=version+1 WHERE id IN (SELECT uid FROM cart WHERE did=?)',
      r.dishId,
    )
    run('DELETE FROM confirmations WHERE uid IN (SELECT uid FROM cart WHERE did=?)', r.dishId)
  }
  for (const id of previous) {
    if (one('SELECT 1 FROM food_active WHERE batch=?', id)) continue
    run("UPDATE food_imports SET status='superseded' WHERE id=?", id)
    event(id, uid, 'superseded', batch.id)
  }
}

function review(id: string, uid: number, input: z.infer<typeof foodReview>) {
  const batch = byId(id)
  if (!batch) return fail('NOT_FOUND', 'Food import not found.', 404)
  if (batch.status !== 'pending_review') fail('FOOD_STATE', 'The batch has already been reviewed.')
  if (batch.submitted_by === uid)
    fail('FOOD_REVIEWER', 'A second platform operator must review this batch.', 403)
  const status = input.decision === 'verify' ? 'verified' : 'rejected'
  if (status === 'verified') {
    const result = validate(JSON.parse(batch.payload))
    if (!result.payload || result.reviewIssues.length)
      return { id, status: 'invalid', errors: [...result.errors, ...result.reviewIssues] }
    if (batch.kind === 'synthetic' && process.env.FOOD_KNOWLEDGE_SYNTHETIC !== '1')
      fail('FOOD_SYNTHETIC', 'Synthetic food evidence is disabled.')
    publish(batch, result.payload, uid)
  }
  run(
    'UPDATE food_imports SET status=?,reviewed_by=?,reviewed_at=?,rationale=? WHERE id=?',
    status,
    uid,
    Date.now(),
    input.rationale,
    id,
  )
  event(id, uid, status, input.rationale)
  return { id, status }
}

function compareBatches(current: Batch, baseline: Batch) {
  const a = JSON.parse(baseline.payload) as FoodImport
  const b = JSON.parse(current.payload) as FoodImport
  const changes = (key: 'sources' | 'ingredients' | 'recipes') => {
    const prior = new Map(a[key].map((row) => [row.id, canonical(row)]))
    const next = new Map(b[key].map((row) => [row.id, canonical(row)]))
    return {
      added: [...next.keys()].filter((id) => !prior.has(id)),
      removed: [...prior.keys()].filter((id) => !next.has(id)),
      changed: [...next.keys()].filter((id) => prior.has(id) && prior.get(id) !== next.get(id)),
    }
  }
  return {
    scope: 'batch_payload',
    current: current.version,
    baseline: baseline.version,
    sources: changes('sources'),
    ingredients: changes('ingredients'),
    recipes: changes('recipes'),
  }
}

const requirePersistentOperator: RequestHandler = (_req, res, next) => {
  if (!one('SELECT 1 FROM users WHERE id=? AND email IS NOT NULL', res.locals.uid))
    fail('FOOD_OPERATOR_ACCOUNT', 'Use a registered platform operator account.', 403)
  next()
}

export function mountFoodKnowledge(app: Express) {
  const route = '/api/food-knowledge/imports'
  app.post(route, requireOperator, requirePersistentOperator, (req, res) => {
    const dryRun = z.enum(['0', '1']).default('1').parse(req.query.dryRun) === '1'
    const result = dryRun
      ? submit(req.body, res.locals.uid, true)
      : mutate(res.locals.uid, 'food-evidence:submit', req.get('Idempotency-Key'), req.body, () =>
          submit(req.body, res.locals.uid, false),
        )
    res
      .status(result.status === 'invalid' ? 422 : 200)
      .json({ migration: foodMigration, ...result })
  })
  app.get(route, requireOperator, (_, res) => {
    res.json(
      all(
        'SELECT id,version,kind,status,checksum,submitted_at,reviewed_at FROM food_imports ORDER BY submitted_at DESC LIMIT 100',
      ),
    )
  })
  app.get(route + '/:id', requireOperator, (req, res) => {
    const batch = byId(z.uuid().parse(req.params.id))
    if (!batch) return fail('NOT_FOUND', 'Food import not found.', 404)
    res.json({
      ...batch,
      payload: JSON.parse(batch.payload),
      events: all(
        'SELECT actor,time,status,reason FROM food_import_events WHERE batch=? ORDER BY id',
        batch.id,
      ),
      activeDishes: all('SELECT dish FROM food_active WHERE batch=? ORDER BY dish', batch.id),
    })
  })
  app.get(route + '/:id/compare', requireOperator, (req, res) => {
    const current = byId(z.uuid().parse(req.params.id))
    const baseline = byId(z.uuid().parse(req.query.baseline))
    if (!current || !baseline) return fail('NOT_FOUND', 'Food import not found.', 404)
    res.json(compareBatches(current, baseline))
  })
  app.post(route + '/:id/review', requireOperator, requirePersistentOperator, (req, res) => {
    const id = z.uuid().parse(req.params.id)
    const input = foodReview.parse(req.body)
    const result = mutate(
      res.locals.uid,
      'food-evidence:review',
      req.get('Idempotency-Key'),
      { id, input },
      () => review(id, res.locals.uid, input),
    )
    res.status(result.status === 'invalid' ? 422 : 200).json(result)
  })
}
