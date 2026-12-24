# Twiggy Genie specification closure

**Verdict: INCOMPLETE.** This is the product acceptance report for [PR #3](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/3). The [requirement ledger](SPECIFICATION_LEDGER.md) links its entries to the original [features.md](features.md) and covers all 20 sections. The ledger is conservative. An INCOMPLETE row can mean a demonstrated implementation gap or missing test evidence. Descriptions of product vision, examples and explicit non-goals are included for traceability. The counts are an inventory, not a percentage of product features delivered.

## Delivered in this round

| Behavior | Integration and regression evidence | Qualification boundary |
| --- | --- | --- |
| Explicit recovery of an interrupted, pending meal-plan draft | [Task journal and recovery](server/agent-requests.ts), [HTTP route](server/app.ts), [Genie workspace](web/main.tsx). The [supervisor integration test](tests/agent-supervisor.test.ts) corrects a dependent read in Hinglish, resumes the draft concurrently, rejects an unrelated account and inspects the stored plan and order count. | Supports a pending meal-plan draft with matching policy and completed prerequisites. Further operation-specific recovery contracts are required for commerce and other writes. The test injects journal interruption. |
| Historical operational catalogue capture and replay | [Snapshot storage](server/catalogue-snapshot.ts), [publication and rollback](server/catalogue-publication.ts), [Bench runner](server/bench-replay.ts), [isolated worker](bench/replay-worker.ts). The [catalogue publishing test](tests/catalogue-publication.test.ts) runs Bench from an earlier publication after rollback, replays it and checks the live catalogue stays on the rolled-back version. | Captures restaurant and dish rows, inventory, hours, fulfillment and delays, with the captured clock. Historical recipes, supplier evidence, broader application state and arbitrary cross-build replay need separate implementation and fixtures. Legacy suites and versions captured before snapshot support have no historical operational snapshot. |
| Composed Twin recovery from durable event checkpoints | [Event journal](server/simulation-journal.ts), [worker acknowledgement](server/simulation.ts), [isolated timeline](server/simulation-worker.ts). The [Twin process test](tests/simulation.test.ts) kills the server after a restaurant arm and one tick of the next arm commit, then checks the saved trace prefix, unique timeline ticks, attempt counts and absence of live orders. | Composed scenarios checkpoint individual completed ticks. Other fault scenarios restart their unfinished isolated arm. An isolated final checkout can run again if the worker terminates before committing the arm result. |
| Receipt-based planned versus actual spending | [Meal-plan preparation](server/planning.ts), [planned quote and receipt linking](server/planned-purchases.ts), [checkout transaction](server/commerce.ts), [spending UI](web/Planning.tsx). The [planning test](tests/planning.test.ts) increases a catalogue price after saving the plan, prepares and places the order and checks the difference and account isolation. | Compares the planned item estimate to the finalized item subtotal for an exactly linked cart revision. Fees, lifetime plan totals and manually edited cart attribution are separate requirements. |
| Discovery and constraint promotion gates | [Comparison and promotion](server/control-experiments.ts), [operator view](web/Control.tsx), [experiment integration test](tests/control.test.ts). The paired comparison reports both gates and promotion rechecks the saved case results. | This gates the shipped search variant against the built-in discovery and constraint suites. Arbitrary module suites and separately versioned agent, retrieval and policy configurations remain open. |

## Remaining acceptance work

| Original section | Open implementation or evidence work |
| --- | --- |
| 1. Product definition | Prove the end-to-end offline and degraded-mode experience across ordering, configured assistants and the remaining product surfaces. |
| 2. User-facing experience | Verify broader natural-language and voice workflows, complete cross-turn corrections and cover failure and recovery on individual storefront surfaces. |
| 3. Core commerce | Complete replay and interrupted-request coverage across the mutation inventory and verify receipt behavior at each entry point. |
| 4. MCP | Audit schema, effect and replay equivalence per tool and client workflow. Qualification of the public endpoint remains deferred. |
| 5. Agentic intelligence | General semantic task decomposition, multilingual editing beyond covered Hinglish/read cases, dependency-preserving correction and explicit recovery/reconciliation for each write type. Test a real process interruption in the complete mixed-turn workflow. |
| 6. Genie Guard | Complete the decision-by-decision input and failure matrix across HTTP, MCP, assistant, group and plan workflows. |
| 7. Retrieval | Validate retrieval modes, language coverage, fusion/reranking and food evidence against broader relevance judgments. |
| 8. Memory | Verify per-field provenance, confidence, revision, correction and retention controls through the shopper and operator workflows. |
| 9. Genie Bench | Preserve historical configuration, application and food-evidence state, extend capability coverage and common contracts, and qualify end-to-end failure investigation and comparison across each relevant module. |
| 10. Twin | Add durable event recovery to remaining fault paths and extend dependency failure propagation and boundary tests. |
| 11. Recommendations | Obtain larger blinded labels, qualify cohorts against longitudinal behavior, and validate coverage, diversity, abstention and constraint intersections under availability changes. |
| 12. Advanced experiences | Expand browser/platform voice coverage, carry group policy through more real-world scenarios, and validate spending calibration across longitudinal histories and complete edited/multi-meal plan attribution. |
| 13. Control Room | Correlate nested model, retrieval, policy, MCP and storage spans with tasks and receipts, then qualify incident diagnosis, safe recovery and replay from operator UI. |
| 14. Experimentation | Compare multiple suites and versioned agent, retrieval and policy configurations in a single experiment, gate promotion on every module and verify rollback from the exact promoted state. |
| 15. Restaurant operations | Validate historical supplier/recipe evidence and catalogue creation through publication, rollback, stock/availability changes and projection rebuilds in real operator workflows. |
| 16. Design and interaction | Complete per-view focus, responsive, announcements and screen-reader acceptance. |
| 17. Security, privacy and reliability | Cover remaining per-operation retries and restart behavior, and apply release checks to the exact new candidate. |
| 18. Suggested technical components | Implementation choices remain governed by required outcomes. The ledger records selected components and identifies alternatives stated as suggestions. |
| 19. Product boundaries and non-goals | The ledger records exclusions and optional extensions using the wording in the specification. |
| 20. Complete product | Close the open acceptance rows, collect external qualification separately and obtain exact-commit product approval before merging. |

The [live mutation inventory](tests/mutation-contract.test.ts) identifies the specific unkeyed business writes, including the food import and review routes, simulation and Bench run creation and replay, experiment and promotion actions, recommendation feedback, discovery import, memory changes and old group proposal actions. The inventory test establishes registration and retry classification. Each remaining write needs its own safe retry behavior and relevant duplicate, changed-payload, lost-response and interrupted-request evidence.

## Evidence and release gates

- Historical commit `10ddcc8318dcc4743b804fd0745449a95e4ab5b1` passed the required CI, exact-image package with zero HIGH or CRITICAL image findings, restart and replacement, backup and restore, 147 tests and all 21 MCP tools. The same evaluation reported 34 of 40 official intents successful with zero observed constraint violations or duplicate orders. The retrieval evaluation reported NDCG 0.8782. Recommendation datasets measured separately reported 0.6441 over 24 existing cases and 0.5544 over 12 new cases. SkyDive approved the functional and package/security gates for that commit and withheld full-product approval. [Historical CI](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51589007724)
- The updated [verification workflow](.github/workflows/verify.yml) extracts named product regression results from actual Docker-builder test output, fails on missing results, and keeps the existing ranking, image, browser, MCP and package verification. The named checks cover implemented scopes only. The paired experiment test covers the built-in discovery and constraint gates. The mutation registry test covers classification.
- The [PR checks](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/3/checks) publish candidate-specific CI and package results. Historical approval and measurements apply only to their original candidate. Full-product approval remains a merge condition.

## External qualification

| Qualification | Local evidence and remaining action |
| --- | --- |
| Physical microphone/browser/mobile | Recorded deterministic speech and Chromium capture exist. Run the physical-device cases in [RELEASE.md](RELEASE.md) and record device, OS, browser, language, permission/noise/interruption results and candidate SHA. No physical-device session was performed in this round. |
| Manual assistive technology | CI exercises keyboard navigation and Chromium accessibility rules. Run the [manual screen-reader scenarios](RELEASE.md#manual-device-qualification) and record spoken announcements, focus transitions, browser, screen-reader version and candidate SHA. No manual screen-reader session was performed in this round. |
| Restaurant and supplier evidence | Local import/review supports synthetic fixtures. Source authentic attestations from authorized restaurants for each ingredient, preparation and contamination claim before marking it verified. |
| Public HTTPS/remote MCP | Hosting and billing remain deferred. A public deployment requires separate authorization. |
