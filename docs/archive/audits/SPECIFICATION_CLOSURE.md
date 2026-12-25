# Twiggy Genie specification reconciliation

> Historical checkpoint. For the current integration branch, requirement totals and exact-candidate evidence, see [product status](../../quality/STATUS.md).

**Verdict: INCOMPLETE.** [PR #3](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/3) remains open. The [acceptance ledger](../../quality/SPECIFICATION_LEDGER.md) reconciles the original [features.md](../../product/FEATURES.md) requirement by requirement. Its evidence labels distinguish an exercised behavior, a test gap, a product gap and external qualification. Counts describe individual requirements and acceptance claims, some of which share the same workflow.

| Classification | Rows |
| --- | ---: |
| Complete — verified on the audited base | 347 |
| Implemented — verification gap | 206 |
| Partial — implementation gap | 46 |
| Missing | 0 |
| External qualification required | 5 |
| Out of scope | 11 |

The earlier ledger contained 618 original source-line entries plus 10 closure entries, or 628 total. The reconciled count is 615. Thirteen introductions and continuation lines are cross-referenced to their substantive requirements. The requirement text remains in the unchanged specification. The previous ledger is available [at its original commit](https://github.com/Ashwath-Raj/Twiggy-Genie/blob/5a3361156a9f31180e4adbe8bc6e0c960f72a130/SPECIFICATION_LEDGER.md). The audit uses the confirmed PR head at the start of this work, `5a3361156a9f31180e4adbe8bc6e0c960f72a130`.

## Key reconciliations

- The supplied **120 restaurants and 3,000 dishes are imported**. `seed` checks both JSON and CSV against typed schemas, cross-checks the paired records, enforces the source menu size and upserts identifiers transactionally. The existing exact-candidate test repeated ingestion. The expanded test compares every persisted record and the fingerprint to the source after rerunning ingestion. A common malformed-row diagnostic is still open. [Importer](../../../server/seed.ts) · [Ingestion regression](../../../tests/commerce.test.ts)
- Streaming chat, follow-up ordering, live cart, controlled checkout, signed-in history, reorder, preference erasure and simulated delivery are already present. The ledger separates those working paths from under-tested combinations such as all shelf filters together, exact reference resolution after history changes and complete browser state coverage. [Commerce tests](../../../tests/commerce.test.ts) · [Preference tests](../../../tests/governance.test.ts) · [Browser workflows](../../../tests/browser.py)
- The baseline eight and all 13 opt-in MCP tools were invoked by the actual Inspector. The SDK integration test also lists five resources, two resource templates and five prompts, reads the scoped cart, blocks a foreign order URI and fetches the suitable-meal prompt. The remaining resource and prompt gaps concern direct assertions for individual entries. [Inspector](../../../tests/inspector_contract.py) · [SDK test](../../../tests/commerce-extensions.test.ts)
- SQL-filtered lexical/vector ranking, reviewed food graph evidence, private preference nodes, multi-module Bench, published catalogue snapshots, Twin restart recovery, group budgets, planning, forecasts, local voice and OCR are implemented and scoped to the relevant candidate tests. The ledger lists the unqualified portions within each module. [Exact base CI](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51595233136)

## Code and test changes in this round

| Change | Behavior and evidence |
| --- | --- |
| Keyed recommendation feedback updates | A successful retry returns the original timestamp without duplicating edit history or restoring an erased preference. A reused key with changed input is rejected. The stored acknowledgement holds the timestamp only. [Service](../../../server/recommendation-feedback.ts) · [HTTP regression](../../../tests/recommendations.test.ts) |
| Keyed recommendation feedback deletion | A retry acknowledges the original deletion and preserves any subsequent feedback. Receipts remain account- and operation-scoped. [HTTP route](../../../server/recommendations.ts) · [HTTP regression](../../../tests/recommendations.test.ts) |
| Keyed explicit order-policy reset | Replays the original success without clearing newer constraints or advancing cart version again. New resets still require an exact version and empty cart. [Policy transaction](../../../server/policy.ts) · [HTTP regression](../../../tests/commerce.test.ts) |
| Original catalogue proof | Repeated ingest now checks every persisted restaurant and dish against the paired fixture input, and checks that both runs use the expected dataset fingerprint. [Ingestion regression](../../../tests/commerce.test.ts) |

The [mutation registry](../../../tests/mutation-contract.test.ts) now lists **23** remaining unkeyed HTTP business routes, down from 26. All nine mutating MCP tools have keyed contracts. Their complete interruption and retry acceptance matrix remains open, as does HTTP/MCP semantic parity for every shared operation. These changes preserve the optional `Idempotency-Key` header contract.

## Remaining product work

| Section or criterion | Concrete gap |
| --- | --- |
| Shopper and agent | Support general mixed-task edits across languages and operation-specific recovery after partial execution. Add a real process-stop test while a multilingual workflow has completed an earlier side effect. |
| Commerce and Guard | Finish named validation and effect assertions across entry points. Key the remaining 23 business writes, including long-running operations where a durable in-flight state and reconciliation matter. |
| Retrieval and memory | Directly qualify each named logical collection, ranking explanation, privacy/decay rule and trusted dietary relationship in its actual user or operator flow. |
| Genie Bench | Retain historical recipe and source evidence, application configuration and full execution context alongside operational snapshots. Expand individual replay assertions, performance regression gates and the review of changed expectations. |
| Digital Twin | Composed runs restore committed event ticks and other runs restore completed arms. Add within-arm durable effects and shared dependency propagation to the other fault paths. |
| Recommendations and spending | The measured fixtures are synthetic. Broaden independent user contexts and long-run calibration. Attribute planned spending after cart edits and across multiple placed meal slots. |
| Voice and advanced UI | Local stream capture and cancellation pass. Progressive spoken output during response generation and several exact group/plan and UI assertions remain open. |
| Control Room and experiments | Propagate correlation across hosted calls, MCP, policy and database activity. Exercise failure diagnosis and authorized recovery from the operator UI. Run arbitrary cross-module suites with independently versioned agent, retrieval and policy configuration before promotion. |
| Operations and release | Cover analytics and trace claims per role and complete candidate media/export redaction. Package acceptance alone cannot qualify full product behavior. |

The [ledger](../../quality/SPECIFICATION_LEDGER.md) contains all 20 sections with source locations and individual evidence or next actions. Verification gaps require narrower tests across actual supported behavior. They do not imply a replacement implementation.

## Qualification and merge

The audited base passed 150 integration/unit tests, all 21 Inspector tool calls, packaged browser and accessibility automation, restart and replacement, backup and restore and an exact-image scan with **zero HIGH or CRITICAL findings**. The 40-case evaluation reported **34 successful intents, 5 confirmed checkouts and zero observed constraint violations or duplicate orders**. Multilingual retrieval reported NDCG@5 **0.8782**. The 24-case and 12-case recommendation cohorts reported **0.6441** and **0.5544**. These measurements belong to the base SHA above. [Exact base CI](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51595233136) · [Reconciliation PR checks](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/3/checks)

Physical microphones and mobile devices, manual screen-reader sessions, reviewed production-derived cases and authorized restaurant/supplier evidence require separate qualification. Synthetic browser voice, keyboard and axe checks and synthetic supplier fixtures cover the local development flows. Public hosting and billing remain deferred. Full-product approval must come from a review of the exact candidate after all local product requirements and required checks pass.

## Route retry and food evidence update

PR #3 now covers the 23 HTTP routes formerly classed as unkeyed business writes. The browser registry names each route and is checked against the live HTTP classifier. The first route group saves receipts with the domain mutation. Digital Twin launch and replay preserve the original durable job ID. Bench, experiment, rebuild and saved media operations reserve the key before asynchronous work and reject automatic repetition when completion is uncertain.

| Routes | Evidence and scope |
| --- | --- |
| Food import submit and review | [Food HTTP test](../../../tests/food-knowledge.test.ts) exercises concurrent submission and review, changed-input conflict and replay after review. |
| Twin save/delete scenario, cancel, start and replay | [Twin tests](../../../tests/simulation.test.ts) exercise repeated writes, concurrent launch, cancellation, process interruption and recovery of the original job via the same key. |
| Bench suite and replay | [Bench tests](../../../tests/bench.test.ts) assert same-key results, concurrent duplicate launch and conflicts on changed input. |
| Control Room experiment, promote, rollback and rebuild | [Control Room tests](../../../tests/control.test.ts) verify matching results, single promotion, rollback and durable projection rebuild. |
| Save menu document and image | [Media HTTP tests](../../../tests/local-product.test.ts) verify deduplication and reuse across multipart boundaries and concurrent image requests. |
| Add, edit and delete preference, delete activity, erase memory and delete chat | [Governance tests](../../../tests/governance.test.ts) cover same-key replay, owner isolation and preservation of intervening state. The [operator Chromium test](../../../tests/operator_packaged_browser.py) loses the response after a real commit, reloads and verifies the browser sends the same key. |
| Legacy group propose and decide | [Commerce tests](../../../tests/commerce.test.ts) verify concurrent retries, changed-input conflict and one applied quantity change. |

New v2 [Bench snapshots](../../../server/catalogue-snapshot.ts) preserve the [active recipe and provenance projection](../../../server/food-knowledge.ts) and reviewed-evidence policy. The [historical correction regression](../../../tests/food-knowledge.test.ts) publishes a changed peanut assessment and proves replay still uses the older recipe and provenance while the live account observes the replacement evidence.

Remaining gates include operation-specific recovery of unresolved asynchronous work, wider language and task editing, non-composed Twin event checkpoints, full configuration and memory snapshotting, cross-service trace correlation, and multi-component promotion. This update does not close the full ledger or authorize a merge. Hosting and billing remain deferred.

### Spending attribution

Prepared meal slots now carry their plan ID and original quantity through checkout. The report attributes receipt prices up to the original planned quantity, separates extras, and groups independently purchased slots by plan. Removing the planned dish clears its link, so an unrelated later purchase cannot inherit it. Receipt-time item subtotals are compared with the original plan estimate. This does not infer an attribution for a fully substituted dish. [Attribution storage](../../../server/planned-purchases.ts) · [Edited-cart and multi-slot regression](../../../tests/planning.test.ts)
