# Independent SkyDive food-data verification

**The local food-data workflow passed independent source-runtime verification** at `9ee595bf1981e40914fc6c6940c313e3b7aee9e7`. Evidence came from a fresh Git archive, isolated SQLite databases, local retrieval/OCR models and synthetic customer and operator accounts. The application repository was read-only.

Seven existing tests passed. They exercised registered platform operators, rejection of self-review, rollback of a failed publication, source and scope validation, per-allergen kitchen coverage, strict and labelled menu-only modes, checkout invalidation, group eligibility, migration, graph provenance and filtering of actual OCR/photo candidates after a correction.

A separate HTTP-to-SQL probe placed a positive order with peanut and soy restrictions. Strict mode blocked both a menu-only dish and its first published revision, which documented only peanut. After a second operator approved evidence for soy, the customer placed a single ₹343 order. The receipt recorded the tested revision. Subsequent publication of possible soy cross-contact blocked the active cart and its existing preview. The database still held exactly one order, with identical original receipt bytes. Graph access for the constrained shopper returned HTTP 409, while an eligible account could see graph edges with the revised provenance.

This review found no blocker within the tested source workflow. Enabling strict mode is necessary for excluding menu-only dishes under explicit allergy constraints. The default permits labelled simulation. The review used synthetic records and makes no claim about real kitchens, supplier documentation, nutritional accuracy or clinical safety. Packaged release, deployment and artifact scanning are outside this review.

## Reproduction

From the isolated archive, using the installed local discovery model directory in DISCOVERY_MODELS:

```sh
env -u OPENAI_API_KEY -u GENIE_SECONDARY_API_KEY node --test tests/food-knowledge.test.ts
env -u OPENAI_API_KEY -u GENIE_SECONDARY_API_KEY DB_PATH=:memory: QUIET=1 FOOD_KNOWLEDGE_SYNTHETIC=1 FOOD_KNOWLEDGE_REQUIRE_REVIEWED=1 node reviewer-food.mjs
```

The [test output](independent-tests.txt), [independent probe](reviewer-food.mjs) and [measured results](independent-probe.json) are included. Copy the probe to the archive root before invoking its reproduction command.
