# Food knowledge and review

Twiggy Genie simulates orders. The bundled 3,000 dishes retain their original menu allergen declarations. They have no authoritative recipe, nutrition or kitchen evidence. The test fixture is synthetic and the application never imports it automatically.

## Evidence and policy

| Record | Meaning |
| --- | --- |
| Menu declaration | Original catalogue field. A declared conflict always excludes the dish, even if an imported recipe omits it. |
| Reviewed recipe | A platform reviewer has checked the batch's cited recipe and restaurant/dish scope. An ingredient edge uses the recipe source. An ingredient-allergen edge uses its own cited declaration. |
| Reviewed cross-contact | A kitchen assessment scoped to this restaurant and dish supports a specific allegation of possible contact, documented controls, or documented absence. The absence of a claim leaves that allergen unknown. |
| Nutrition | Reviewed values with canonical units and explicit serving quantity and unit. A filter provides the same serving basis. |
| Unverified or stale | Pending and rejected submissions are unavailable to policy and discovery. An active revision whose menu identity changed is stale and blocks allergy-constrained eligibility. |

For a reviewed dish and an explicit allergy restriction, the order policy rejects a recipe or ingredient conflict, possible kitchen cross-contact, and insufficient ingredient or cross-contact coverage. A recipe with no known conflict still needs complete ingredient assessments and a scoped kitchen record for each restricted allergen. Evidence applies to the documented source and scope. [FDA guidance on allergen declarations and cross-contact](https://www.fda.gov/food/nutrition-food-labeling-and-critical-foods/food-allergies).

The default preserves the labelled menu-only simulation for a dish without a reviewed revision. Results carry `foodEvidence` including separate per-allergen cross-contact states. Dish details, checkout and Genie show the limitations. Set `FOOD_KNOWLEDGE_REQUIRE_REVIEWED=1` to exclude menu-only dishes for an explicit allergy requirement, including exclusions supplied via structured search. Enable `FOOD_KNOWLEDGE_SYNTHETIC=1` only in an isolated fixture instance. It is required for reviewing and using synthetic evidence.

Discovery, recommendations, cart edits, group staging and checkout, planning, substitutions and reorder use the shared policy. Publishing updates affected cart versions and revokes approval tickets in the same transaction. Previous receipts retain their original transaction snapshot.

## Operator workflow

Use two distinct platform operator accounts. Role assignment follows the existing [operator setup](../archive/historical-status/PRODUCT_VERIFICATION.md#operator-access). Only those accounts can open these API routes, and the submitter cannot review their own batch. The operator checks the actual source documents and supplies a review rationale. Source records preserve issuer, reference, optional HTTPS URL, publication and retrieval dates, confidence and restaurant scope where required. Keep private source documents outside the public catalogue.

| Request | Behavior |
| --- | --- |
| `POST /api/food-knowledge/imports?dryRun=1` | Validate format version 1, collect row errors and warnings, and report counts and checksum. This is the default. |
| `POST /api/food-knowledge/imports?dryRun=0` | Validate and record the unverified batch as pending review. Same version and checksum returns the existing import. A changed payload needs a new version. |
| `GET /api/food-knowledge/imports` | List import versions, checksums and states. |
| `GET /api/food-knowledge/imports/:id` | Read submitted data, review history and currently associated dishes. |
| `GET /api/food-knowledge/imports/:id/compare?baseline=<uuid>` | Compare the two batch payloads by source, ingredient and recipe ID. Removed rows here describe the batch diff. An omitted dish remains active at its prior revision. |
| `POST /api/food-knowledge/imports/:id/review` | Send `{"decision":"verify","rationale":"Evidence checked against the named source and dish."}` or `reject`. Verification revalidates references and the menu scope, then atomically activates this batch. |

The [synthetic fixture](../../tests/fixtures/food-knowledge/synthetic-v1.json) shows the shape. Ingredient aliases are language-tagged; quantities use `mg`, `g`, `kg`, `ml`, `l` or `piece`. Nutrients use `kcal` for energy, `mg` for sodium and `g` for the other supported nutrients. Each reviewed recipe correction keeps its recipe identity and sets `supersedes` to the currently active import ID. The old records are retained. Review rejects a stale correction or a dish identity that changed after submission. API requests use the existing 24 KB JSON limit, so split larger submissions into separately scoped batches.

Search via `POST /api/restaurants/search` or the MCP `search_restaurants` tool with `ingredient` and optional `nutrition` filters. An ingredient ID, canonical name or alias resolves only recipe-backed listings. For example, `{"ingredient":"quinoa","nutrition":{"nutrient":"energy","unit":"kcal","max":130,"serving":{"amount":100,"unit":"g"}}}` matches the synthetic test only when loaded and allowed. The food graph labels ingredient relations, menu declarations, nutrition and cross-contact separately and attaches source details to reviewed edges.

## Migration and release boundary

Migration `food_knowledge_schema=1` adds normalized imports, sources, recipe and ingredient revisions, aliases, allergen and nutrition facts, active pointers, scope snapshots and review events in a single SQLite transaction. Existing tables and records are preserved. Dry runs and failed reviews leave the active catalogue unchanged.

Real coverage requires written, authorized recipe and ingredient specifications tied to stable dish IDs, sub-ingredient allergen declarations or explicit assessments, nutrition quantities with serving basis, and current establishment-specific kitchen cross-contact evidence. Recipe or supplier documentation alone cannot establish restaurant kitchen practices. No real imports have been verified for the supplied fixture catalogue.
