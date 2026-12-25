# Twiggy Genie release implementation ledger

> Historical checkpoint. For the current integration branch, requirement totals and exact-candidate evidence, see [product status](../../quality/STATUS.md).

See the [final execution audit](FINAL_EXECUTION_VERIFICATION.md) for the latest coverage and release gates. This document preserves the earlier assessment and measurements.

The [Astra completion report](ASTRA_COMPLETION_REPORT.md) records the current 20-section audit, verification and remaining work on PR #3. The sections below preserve the earlier checkpoint records.

The [local product integration checkpoint](../historical-status/LOCAL_PRODUCT.md) is based on `3042766` from the food-knowledge PR. It adds graph traversal and graph-backed recommendations, server-published reminder notices, private reviewed OCR scans, and zoned weekly service hours. The [20-section matrix](../historical-status/LOCAL_PRODUCT_MATRIX.md) records the remaining application work.

The [food-knowledge checkpoint](../../modules/FOOD_KNOWLEDGE.md) implements versioned ingestion, two-operator review, provenance and shared eligibility policy. The tested runtime is `9ee595b`. Its [verification evidence](../../../evidence/food-knowledge/README.md) includes the 96-test suite, strict-mode benchmark and independent review. Real source coverage remains open.

**24 December 2026 checkpoint.** Work started on clean `main` at `29e8b55`. Its last runtime build, `d1eb31c`, passed [Docker CI](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51366505760). The prior broad safety approval is tied to `ab93275`. The runtime at this checkpoint is `f85cd49`. Overall status is **implementation in progress, release blocked**.

## Current Astra checkpoint

| Area | Current result | Follow-up |
| --- | --- | --- |
| Agent, Bench and experiments | Bounded task orchestration and captured offline suites run through the existing ordering and evidence services. | Broader cross-turn recovery, multi-module assertions, configurable providers and promotion criteria. |
| Digital Twin and Control Room | Composable events, real isolated MCP faults, trace links, saved/replayed runs and index recovery are available. | Provider failures, arbitrary task replay, cross-service tracing and controlled termination during writes. |
| Shopper intelligence | Household plans, historical forecasts, chunked voice and multi-page reviewed OCR run in the storefront. | Group and nutrition optimization, forecast qualification, physical speech capture and broader representative OCR cases. |
| Commerce and recovery | Keyed plan and group creation, receipt recovery, local recovery codes and authenticated encrypted SQLite backup. | Retry coverage for remaining writes, email account proof, interrupted restore tests and independent review. |

[Implementation locations, test outcomes and all remaining requirements](ASTRA_COMPLETION_REPORT.md).

## Earlier release checkpoint

| Workstream | Implementation | Verification |
| --- | --- | --- |
| D · Durable hybrid retrieval | The listening application owns `<DB_PATH>.catalogue-v1-postgres`. The versioned projection stores family embeddings and text fingerprints. It reconciles insertions, changes and removals from live SQLite catalogue records; model manifest changes invalidate stored embeddings. A rebuild publishes in one PostgreSQL transaction after all required embeddings exist. An unusable sidecar falls back to memory. | Reopen reuses embeddings, concurrent refreshes only embed changed rows once, failed refresh preserves the prior rows, a model signature change re-embeds, and an unusable path falls back. A listening process restart preserved the independently labelled holdout result. [Index tests](../../../tests/retrieval-index.test.ts) |
| I · Relative cart retries | Standard MCP `add_to_cart` accepts the same HTTP `Idempotency-Key` as `POST /api/cart/items`. Keys share the existing 24-hour account scope and atomic SQLite record. A replay returns the current cart. Unkeyed calls still add, and checkout still uses explicit, session-bound single-use confirmation. There is no new SQLite migration in this checkpoint. | Five concurrent MCP requests plus a later HTTP retry applied one cart edit. A mismatched payload returned `IDEMPOTENCY_CONFLICT`. A subsequent intentional unkeyed call added a second unit. [MCP commerce tests](../../../tests/commerce-extensions.test.ts) |
| J · MCP output and policy evidence | Planning now advertises group creation, joining, group reads and plan result schemas. Commerce and planning extension calls record accepted or rejected outcomes in the same policy-event store as the core tools. The eight standard names and the existing 21-tool extended registry are preserved. | The SDK checked schemas, group and plan results, authorization, and the commerce audit event. Inspector 2.20.0 invoked all 21 tools through authenticated Streamable HTTP and verified persisted receipt isolation. [Inspector harness](../../../tests/inspector_contract.py) |

### Protected commerce invariants

The durable catalogue cache holds public family documents only. Discovery reads current restrictions and validates listings after ranking. Server-authoritative prices, inventory, owner and session scoping, checkout consent, ticket expiration and single use, high-value renewal, order state, cancellation and reorder remain in their existing domain services. Idempotency records cannot authorize a checkout. No fixture or official expectation changed.

### Reproduce

- `npm run build` checks TypeScript and builds the frontend.
- `npm test` passed all 89 integration tests on `f85cd49`. The unchanged baseline passed 86. The focused commerce, planning and safety command passed 34 tests. [Machine-readable verification](../../../evidence/release-checkpoint/verification-f85cd49.json).
- `env -u OPENAI_API_KEY -u GENIE_SECONDARY_API_KEY DB_PATH=/tmp/disposable-twiggy.sqlite npm run bench` runs the official 40 against an isolated database. Use a fresh database for each measurement.
- On a disposable listening instance, `BASE_URL=http://127.0.0.1:3000 node tests/independent-ranking.mjs` runs the 24 labelled queries. Restart the process with the same database and repeat.
- With Inspector 2.20.0 installed locally, use `BASE_URL=http://127.0.0.1:3000 MCP_INSPECTOR=/path/to/mcp-inspector python3 tests/inspector_contract.py` against a disposable instance. The script creates synthetic accounts and simulated orders and prints tool names only.

The 40-case offline result remained **34/40**, with zero recorded constraint violations, five confirmed checkouts, zero duplicates, 1.55 mean tool calls, 264.88 ms mean, 182 ms median, and 515 ms p95 locally on `f85cd49`. Six cases remain. #5 exceeds the stated budget, #6 uses an unmatched restaurant name, and #15, #20, #29 and #34 have no eligible match under the supplied filters. The 24-query holdout returned all 24 labelled families at rank one both before and after restarting the new process. Precision@5 was 0.2083 and Recall@5, MRR@5 and NDCG@5 were 1.0. These workloads do not qualify general ranking or safety.

## Safety retest

SkyDive independently checked 16 source-runtime regressions on `8b9e595`. It found that an MCP retry added a second accepted policy event even though only one unit was purchased. The fix uses the same audited cart handler for HTTP and MCP. A follow-up on `f85cd49` passed five focused tests and confirmed one accepted edit event across the original request and both retries, one persisted unit, one receipt and one placement event. This closes the cart-retry audit finding. [Initial review](../../../evidence/release-checkpoint/SKYDIVE-8b9e595.md) · [Follow-up review](../../../evidence/release-checkpoint/SKYDIVE-f85cd49.md).

[GitHub Actions](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51521350177) passed Docker build and integration tests, persistent startup, Chromium workflows, the retrieval holdout, container restart, and the official evaluation on `f85cd49`.

A local forced process exit after a committed cart edit preserved the cart, key replay, and ranked dish IDs. This exercises reopening after an abrupt exit of the process after completed writes.

## Release gates for this checkpoint

| Gate | Status | Evidence or required input |
| --- | --- | --- |
| Public source repository | Passed | `main` is pushed to the [public repository](https://github.com/Ashwath-Raj/Twiggy-Genie). |
| Genuine five-day history | Blocked | Git records four distinct work dates, 21–24 December. The schedule or an organizer ruling determines eligibility. |
| Source and history secrets | Passed for the scanned scope | The redacted source scan found the same five previously reviewed public checksum matches and no new matches. Final submission media and deployment artifacts still require review. |
| Public link in incognito and availability through 2 February | Blocked | A public host, HTTPS origin and uptime verification are deferred. |
| Setup, configuration, feature status and AI use | Passed for local development | [README](../../../README.md), [.env.example](../../../.env.example), [feature coverage](FEATURE_COVERAGE.md), and [AI usage](../../quality/AI_USAGE.md). |
| Architecture diagram, data and trade-offs | Passed for current local architecture | [Architecture](../../architecture/ARCHITECTURE.md) and [durable retrieval operations](../../modules/RECOMMENDATIONS.md#retrieval-and-evidence). |
| Exact eval token, authenticated Streamable HTTP, and eight required tool names | Passed locally | Contract suite and 21-tool Inspector replay. Public MCP verification depends on hosting. |
| Unexpired consent, owner isolation, dietary and budget policy, and untrusted catalogue instructions | Passed for the tested local fixtures | Safety and commerce integration suites plus the focused SkyDive retest. The expanded runtime still requires a complete independent safety release review. |
| At least 25 executed intents and honestly measured metrics | Passed | 40 official intents executed. Six remain unmet. The ledger states the dataset and evaluation scope. |
| Real MCP client | Passed locally | Inspector 2.20.0 listed and invoked the registered tools. |
| Three-line submission summary | Blocked | Local draft exists. The verified public URL is pending. |
| Entrant walkthrough | Blocked | The entrant must verify camera and microphone in the walkthrough client and explain the implementation. |
| Full product scope and release qualification | Blocked | Implementation and external dependencies remain as listed below. |

## Earlier local integration resumption point

Runtime `cf4205b` records four application workstreams on top of food knowledge. Start the next change with the composable Digital Twin case editor and its replay context in `server/simulation-contract.ts`, `server/simulation-events.ts`, `server/simulation-worker.ts`, and `web/Simulation.tsx`. Preserve the existing seeded fixtures and add explicit multi-event replay assertions to `tests/simulation.test.ts`. Then extend the speech session in `server/voice.ts` and the browser voice controls, and run the existing synthetic English and Hinglish browser suites. [Results](../../../evidence/local-product/verification.json) · [20-section matrix](../historical-status/LOCAL_PRODUCT_MATRIX.md).

## Engineering backlog at the earlier checkpoint

| Workstream | Remaining engineering |
| --- | --- |
| A, R · Food knowledge and import | Versioned food evidence, review and atomic publish are implemented. Real dish-level coverage needs authorized supplier and restaurant documents. A general external catalogue import and nutrition-constrained plan optimization remain separate work. |
| B, C · Menu and image discovery | Build reviewable layout-aware structured menu extraction with evidence and held-out tests in all seven configured OCR languages. Broaden visual indexing and evaluation with licensed images and calibrated abstention. |
| D · Index recovery qualification | The disk-open fallback preserves service availability. Additional fault coverage is needed for controlled termination during disk writes and database corruption after a successful open. Recovery from an unusable sidecar currently requires the documented operator rebuild for disk persistence. |
| E · Voice | Add chunked audio sessions, explicit language detection and VAD, model capability handling, partial transcripts where supported, and representative model and hardware verification. |
| F · Reminders | A durable server inbox and occurrence acknowledgement are implemented. Native alerts while a browser is closed still need a subscription and delivery channel. |
| G, H · Operating and delivery conditions | Weekly windows, exceptions, restaurant time zones and DST checks are implemented. Add configurable seeded preparation, delivery zones and travel distributions. Real provider signals are outside local scope. |
| I, J · Remaining tool and mutation contracts | Add retry contracts for non-cart mutations where repeated success has side effects, including plan and group creation and checkout result recovery. Preserve action binding and avoid retaining plaintext invitation or confirmation secrets in a replay cache. Strengthen schemas for nested commerce outputs, audit consistency and partial-failure verification. |
| K, L, M · Evaluation, Control Room and digital twin | Broaden labelled suites, pin replay context, add correlated storage timings and extensible experiment and composable scenario configurations. |
| N, O, P · Planning, recommendations and spending | Add explainable constrained plan optimization, representative recommendation quality tests and history-aware spending forecasts with uncertainty. Verified nutrition data is a prerequisite for nutrition constraints. |
| Q · Accessibility | Extend automated coverage and run manual screen-reader, hardware and touch workflows before making an accessibility claim. |
| S, T · Security and operations | Add verification and recovery with a local mail sink, sensitive-data protection, automated encrypted backup and tested restore, deployment and rollback procedures, and load and failure qualification. |
| Release | Repeat independent safety verification on the final runtime and dataset. Public HTTPS, uptime and external MCP qualification remain deferred. Physical microphone, desktop push, provider-dependent data, and entrant walkthrough verification require their respective hardware, data or deployment access. |

Earlier delivery reports, videos and approvals retain their original scope. See the [release checklist](../../product/COMPLETION_CHECKLIST_RULES.md#17-final-release-gate) and the [23 December specification audit](FEATURE_COVERAGE.md).
