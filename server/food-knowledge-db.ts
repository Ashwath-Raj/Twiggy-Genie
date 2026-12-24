import { db, one, run, tx } from './db.ts'

export const foodMigration = 1

tx(() => {
  const installed = one<{ value: string }>(
    "SELECT value FROM meta WHERE key='food_knowledge_schema'",
  )
  if (installed) {
    if (installed.value !== String(foodMigration))
      throw Error('Unsupported food knowledge schema version.')
    return
  }
  db.exec(`
    CREATE TABLE food_imports (
      id TEXT PRIMARY KEY, version TEXT NOT NULL UNIQUE, checksum TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('supplier','synthetic')),
      status TEXT NOT NULL CHECK(status IN ('pending_review','verified','rejected','superseded')),
      payload TEXT NOT NULL, submitted_by INTEGER NOT NULL REFERENCES users(id),
      submitted_at INTEGER NOT NULL, reviewed_by INTEGER REFERENCES users(id), reviewed_at INTEGER,
      rationale TEXT
    );
    CREATE TABLE food_submitted_scope (
      batch TEXT NOT NULL REFERENCES food_imports(id), dish TEXT NOT NULL REFERENCES dishes(id),
      signature TEXT NOT NULL, PRIMARY KEY(batch,dish)
    );
    CREATE TABLE food_import_events (
      id INTEGER PRIMARY KEY, batch TEXT NOT NULL REFERENCES food_imports(id),
      actor INTEGER NOT NULL REFERENCES users(id), time INTEGER NOT NULL, status TEXT NOT NULL, reason TEXT
    );
    CREATE INDEX food_import_event_batch ON food_import_events(batch,id);
    CREATE TABLE food_sources (
      batch TEXT NOT NULL REFERENCES food_imports(id), id TEXT NOT NULL,
      category TEXT NOT NULL, title TEXT NOT NULL, issuer TEXT NOT NULL, reference TEXT NOT NULL,
      url TEXT, restaurant TEXT REFERENCES restaurants(id), published TEXT NOT NULL, retrieved TEXT NOT NULL, confidence TEXT NOT NULL,
      PRIMARY KEY(batch,id)
    );
    CREATE TABLE food_ingredient_ids (id TEXT PRIMARY KEY);
    CREATE TABLE food_ingredients (
      batch TEXT NOT NULL, id TEXT NOT NULL REFERENCES food_ingredient_ids(id),
      name TEXT NOT NULL, source TEXT NOT NULL,
      PRIMARY KEY(batch,id), FOREIGN KEY(batch,source) REFERENCES food_sources(batch,id)
    );
    CREATE TABLE food_aliases (
      batch TEXT NOT NULL, ingredient TEXT NOT NULL, language TEXT NOT NULL, name TEXT NOT NULL,
      normalized TEXT NOT NULL, PRIMARY KEY(batch,ingredient,language,normalized),
      FOREIGN KEY(batch,ingredient) REFERENCES food_ingredients(batch,id)
    );
    CREATE INDEX food_alias_names ON food_aliases(normalized,batch,ingredient);
    CREATE TABLE food_ingredient_allergens (
      batch TEXT NOT NULL, ingredient TEXT NOT NULL, allergen TEXT NOT NULL, state TEXT NOT NULL,
      source TEXT NOT NULL, PRIMARY KEY(batch,ingredient,allergen),
      FOREIGN KEY(batch,ingredient) REFERENCES food_ingredients(batch,id),
      FOREIGN KEY(batch,source) REFERENCES food_sources(batch,id)
    );
    CREATE TABLE food_recipe_ids (id TEXT PRIMARY KEY, dish TEXT NOT NULL REFERENCES dishes(id));
    CREATE TABLE food_recipes (
      batch TEXT NOT NULL, id TEXT NOT NULL REFERENCES food_recipe_ids(id),
      dish TEXT NOT NULL REFERENCES dishes(id), restaurant TEXT NOT NULL REFERENCES restaurants(id),
      complete INTEGER NOT NULL CHECK(complete IN (0,1)), source TEXT NOT NULL,
      signature TEXT NOT NULL, supersedes TEXT REFERENCES food_imports(id),
      PRIMARY KEY(batch,id), UNIQUE(batch,dish),
      FOREIGN KEY(batch,source) REFERENCES food_sources(batch,id)
    );
    CREATE TABLE food_recipe_ingredients (
      batch TEXT NOT NULL, recipe TEXT NOT NULL, ingredient TEXT NOT NULL,
      quantity REAL, unit TEXT, PRIMARY KEY(batch,recipe,ingredient),
      FOREIGN KEY(batch,recipe) REFERENCES food_recipes(batch,id),
      FOREIGN KEY(batch,ingredient) REFERENCES food_ingredients(batch,id)
    );
    CREATE TABLE food_recipe_allergens (
      batch TEXT NOT NULL, recipe TEXT NOT NULL, allergen TEXT NOT NULL,
      source TEXT NOT NULL, PRIMARY KEY(batch,recipe,allergen),
      FOREIGN KEY(batch,recipe) REFERENCES food_recipes(batch,id),
      FOREIGN KEY(batch,source) REFERENCES food_sources(batch,id)
    );
    CREATE TABLE food_cross_contact (
      batch TEXT NOT NULL, recipe TEXT NOT NULL, allergen TEXT NOT NULL, state TEXT NOT NULL,
      source TEXT NOT NULL, PRIMARY KEY(batch,recipe,allergen),
      FOREIGN KEY(batch,recipe) REFERENCES food_recipes(batch,id),
      FOREIGN KEY(batch,source) REFERENCES food_sources(batch,id)
    );
    CREATE TABLE food_nutrition (
      batch TEXT NOT NULL, recipe TEXT NOT NULL, nutrient TEXT NOT NULL, value REAL NOT NULL,
      unit TEXT NOT NULL, serving REAL NOT NULL, serving_unit TEXT NOT NULL, source TEXT NOT NULL,
      PRIMARY KEY(batch,recipe,nutrient),
      FOREIGN KEY(batch,recipe) REFERENCES food_recipes(batch,id),
      FOREIGN KEY(batch,source) REFERENCES food_sources(batch,id)
    );
    CREATE TABLE food_active (
      dish TEXT PRIMARY KEY REFERENCES dishes(id), batch TEXT NOT NULL,
      FOREIGN KEY(batch,dish) REFERENCES food_recipes(batch,dish)
    );
    CREATE INDEX food_active_batch ON food_active(batch);
  `)
  run("INSERT INTO meta VALUES('food_knowledge_schema',?)", String(foodMigration))
})
