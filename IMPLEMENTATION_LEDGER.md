# Twiggy Genie release implementation ledger

**24 December 2026 checkpoint.** Work started on clean `main` at `29e8b55`. Its last runtime build, `d1eb31c`, passed [Docker CI](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51366505760). The prior independent safety approval is tied to `ab93275`. Overall status is **implementation in progress, release blocked**.

## Implemented in this checkpoint

| Workstream | Implementation | Verification |
| --- | --- | --- |
| D · Durable hybrid retrieval | The listening application owns `<DB_PATH>.catalogue-v1-postgres`. The versioned projection stores family embeddings and text fingerprints. It reconciles insertions, changes and removals from live SQLite catalogue records; model manifest changes invalidate stored embeddings. A rebuild publishes in one PostgreSQL transaction after all required embeddings exist. An unusable sidecar falls back to memory. | Reopen reuses embeddings, concurrent refreshes only embed changed rows once, failed refresh preserves the prior rows, a model signature change re-embeds, and an unusable path falls back. A listening process restart preserved the independently labelled holdout result. [Index tests](tests/retrieval-index.test.ts) |
| I · Relative cart retries | Standard MCP `add_to_cart` accepts the same HTTP `Idempotency-Key` as `POST /api/cart/items`. Keys share the existing 24-hour account scope and atomic SQLite record. A replay returns the current cart. Unkeyed calls still add, and checkout still uses explicit, session-bound single-use confirmation. There is no new SQLite migration in this checkpoint. | Five concurrent MCP requests plus a later HTTP retry applied one cart edit. A mismatched payload returned `IDEMPOTENCY_CONFLICT`. A subsequent intentional unkeyed call added a second unit. [MCP commerce tests](tests/commerce-extensions.test.ts) |
| J · MCP output and policy evidence | Planning now advertises group creation, joining, group reads and plan result schemas. Commerce and planning extension calls record accepted or rejected outcomes in the same policy-event store as the core tools. The eight standard names and the existing 21-tool extended registry are preserved. | The SDK checked schemas, group and plan results, authorization, and the commerce audit event. Inspector 2.20.0 invoked all 21 tools through authenticated Streamable HTTP and verified persisted receipt isolation. [Inspector harness](tests/inspector_contract.py) |

### Protected commerce invariants

The durable catalogue cache holds public family documents only. Discovery reads current restrictions and validates listings after ranking. Server-authoritative prices, inventory, owner and session scoping, checkout consent, ticket expiration and single use, high-value renewal, order state, cancellation and reorder remain in their existing domain services. Idempotency records cannot authorize a checkout. No fixture or official expectation changed.

### Reproduce

- `npm run build` checks TypeScript and builds the frontend.
- `npm test` runs the integration suites, including the new index and MCP regressions.
- `env -u OPENAI_API_KEY -u GENIE_SECONDARY_API_KEY DB_PATH=/tmp/disposable-twiggy.sqlite npm run bench` runs the official 40 against an isolated database. Use a fresh database for each measurement.
- On a disposable listening instance, `BASE_URL=http://127.0.0.1:3000 node tests/independent-ranking.mjs` runs the 24 labelled queries. Restart the process with the same database and repeat.
- With Inspector 2.20.0 installed locally, use `BASE_URL=http://127.0.0.1:3000 MCP_INSPECTOR=/path/to/mcp-inspector python3 tests/inspector_contract.py` against a disposable instance. The script creates synthetic accounts and simulated orders and prints tool names only.

The 40-case offline result remained **34/40**, with zero recorded constraint violations, five confirmed checkouts, zero duplicates, 1.55 mean tool calls, 343.9 ms mean, 211 ms median, and 627 ms p95 locally. Six cases remain. #5 exceeds the stated budget, #6 uses an unmatched restaurant name, and #15, #20, #29 and #34 have no eligible match under the supplied filters. The 24-query holdout returned all 24 labelled families at rank one both before and after restarting the new process. Precision@5 was 0.2083 and Recall@5, MRR@5 and NDCG@5 were 1.0. These workloads do not qualify general ranking or safety.

## Resume from this checkpoint

| Workstream | Remaining engineering |
| --- | --- |
| A, R · Food knowledge and import | Implement versioned source-attributed ingredient, recipe, cross-contact and nutrition intake with row errors and atomic publish. Integrate it with exclusions, search, nutrition-aware planning and checkout. The official dataset lacks authoritative recipe and kitchen cross-contact sources. |
| B, C · Menu and image discovery | Build reviewable layout-aware structured menu extraction with evidence and held-out tests in all seven configured OCR languages. Broaden visual indexing and evaluation with licensed images and calibrated abstention. |
| D · Index recovery qualification | The disk-open fallback preserves service availability. Additional fault coverage is needed for controlled termination during disk writes and database corruption after a successful open. Recovery from an unusable sidecar currently requires the documented operator rebuild for disk persistence. |
| E · Voice | Add chunked audio sessions, explicit language detection and VAD, model capability handling, partial transcripts where supported, and representative model and hardware verification. |
| F · Reminders | Add a durable job ledger and worker, retries and delivery history, subscription lifecycle, service worker and Web Push configuration. Native closed-browser delivery needs a permission-enabled deployment. |
| G, H · Operating and delivery conditions | Add weekly windows, exceptions, restaurant time zones and DST checks. Add configurable, seeded preparation, delivery zones and travel distributions. Real provider signals require independently authorized data. |
| I, J · Remaining tool and mutation contracts | Add retry contracts for non-cart mutations where repeated success has side effects, including plan and group creation and checkout result recovery. Preserve action binding and avoid retaining plaintext invitation or confirmation secrets in a replay cache. Strengthen schemas for nested commerce outputs, audit consistency and partial-failure verification. |
| K, L, M · Evaluation, Control Room and digital twin | Broaden labelled suites, pin replay context, add correlated storage timings and extensible experiment and composable scenario configurations. |
| N, O, P · Planning, recommendations and spending | Add explainable constrained plan optimization, representative recommendation quality tests and history-aware spending forecasts with uncertainty. Verified nutrition data is a prerequisite for nutrition constraints. |
| Q · Accessibility | Extend automated coverage and run manual screen-reader, hardware and touch workflows before making an accessibility claim. |
| S, T · Security and operations | Add verification and recovery with a local mail sink, sensitive-data protection, automated encrypted backup and tested restore, deployment and rollback procedures, and load and failure qualification. |
| Release | Repeat independent safety verification on the final runtime and dataset. Public HTTPS, uptime and external MCP qualification remain deferred. Physical microphone, desktop push, provider-dependent data, and entrant walkthrough verification require their respective hardware, data or deployment access. |

Earlier delivery reports, videos and approvals retain their original scope. See the [release checklist](completion_checklist_rules.md#17-final-release-gate) and the [23 December specification audit](FEATURE_COVERAGE.md).
