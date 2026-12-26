# Twiggy Genie product status

See [the Pass 2 report and evidence](../../evidence/pass2/REPORT.md) and [candidate verification and evidence boundaries](VALIDATION.md) for the current checks. Older run links describe their respective commits.

**Incomplete.** The local ordering product supports the supplied catalogue, account-scoped commerce, explicit checkout, simulated fulfillment, authenticated MCP, durable Digital Twin effect journaling, HTTP/MCP replay matrices, and full Bench run evidence inspection. PRs [#1](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/1), [#2](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/2), [#3](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/3), [#4](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/4), and [#5](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/5) are merged into `main` (PR #5 merge commit `3e44ba68ccc44b8247769191fd360df9dc090067`, exact candidate `4d4e77411fc19206c2ecc5ab15128a099e59fcb5`, exact CI run [`51762258422`](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51762258422)). Integration on `main` does not constitute independent full-product approval. [Merged PR #5](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/5) · [Engineering handoff](ENGINEERING_HANDOFF.md)

React calls Express over JSON and SSE. Genie calls the authenticated MCP service over HTTP. SQLite holds carts, policy, immutable receipts, account memory, inventory and journals. PGlite and pgvector provide a rebuildable search projection. Operator-authored Bench runs and Twin scenarios execute against isolated fixture accounts. The package targets a single persistent instance. [Architecture](../architecture/ARCHITECTURE.md) · [Contracts](../api/API.md)

## Specification reconciliation

The columns below count individual requirements. A section can contain verified workflows and untested behavior. The inventory includes all 20 sections, the two opening principles, and ten supplemental closure criteria. Four substantive lines previously grouped as introductory text now have individual rows. Each ledger entry describes its implementation, evidence and remaining action. [Specification ledger](SPECIFICATION_LEDGER.md)

| Section | Verified | Verification gap | Partial | Missing | External | Out of scope |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Product vision and principle | 1 | 0 | 1 | 0 | 0 | 0 |
| 1. Product Definition | 5 | 1 | 0 | 0 | 0 | 0 |
| 2. User-Facing Experience | 38 | 0 | 0 | 0 | 0 | 0 |
| 3. Core Commerce Platform | 49 | 0 | 0 | 0 | 0 | 0 |
| 4. MCP Interoperability | 44 | 0 | 0 | 0 | 0 | 0 |
| 5. Genie Agentic Intelligence | 64 | 2 | 0 | 0 | 0 | 0 |
| 6. Genie Guard — Deterministic Safety and Transaction Policy | 42 | 1 | 0 | 0 | 0 | 0 |
| 7. Retrieval Intelligence | 35 | 0 | 0 | 0 | 0 | 0 |
| 8. Memory and Personalization | 24 | 1 | 0 | 0 | 0 | 0 |
| 9. Genie Bench — Evaluation and Regression Platform | 95 | 7 | 0 | 0 | 1 | 0 |
| 10. Simulation and Digital Twin | 23 | 1 | 0 | 0 | 0 | 0 |
| 11. Recommendations and Meal Intelligence | 11 | 0 | 0 | 0 | 0 | 1 |
| 12. Advanced Experiences | 41 | 0 | 0 | 0 | 0 | 0 |
| 13. Genie Control Room — Agent Observability | 37 | 1 | 0 | 0 | 0 | 0 |
| 14. Experimentation and Agent Optimization | 6 | 2 | 0 | 0 | 0 | 1 |
| 15. Restaurant Operations Console | 9 | 0 | 0 | 0 | 0 | 0 |
| 16. Product Design and Interaction | 22 | 2 | 0 | 0 | 0 | 0 |
| 17. Security, Privacy, and Reliability | 16 | 0 | 0 | 0 | 0 | 0 |
| 18. Suggested Technical Components | 6 | 2 | 0 | 0 | 1 | 5 |
| 19. Product Boundaries and Non-Goals | 7 | 2 | 0 | 0 | 0 | 0 |
| 20. Definition of a Complete Product | 0 | 1 | 1 | 0 | 0 | 0 |
| Additional closure criteria | 4 | 3 | 0 | 0 | 3 | 0 |
| Total | 579 | 26 | 2 | 0 | 5 | 7 |

## Open acceptance work

- **Agent and commerce.** Qualify multilingual edits to partially executed workflows and operation-specific recovery of uncertain non-plan writes. Keyed HTTP replay covers the 23 former unkeyed routes. Browser reload after a lost preference response is one demonstrated flow. Direct clients may omit optional keys.
- **Bench and Twin.** Captured runs record fixture inputs, profile, catalogue and reviewed food evidence. New runs bind replay to application sources, dependency lockfile and installed text-encoder content. Reconstructing other historical environments, recording all relevant fixture memory and recovering unfinished events outside composed Twin scenarios remain partial.
- **Control Room and experiments.** Cross-service failure correlation, authorized recovery from the operator UI and independent multi-component promotion across arbitrary safety suites remain partial.
- **Recommendations and spending.** Cohort labels are synthetic. Cold-start, longitudinal and group evidence is limited. Explicit cart replacements now retain the original meal estimate. Receipt comparison counts excess quantities separately.
- **External qualification.** Reviewed production-derived cases, authorized supplier and kitchen evidence, physical microphone and mobile trials, and human assistive-technology sessions still require external input. Public hosting and billing are deferred. Real payments and courier dispatch are outside the local simulator scope.
- **Independent review.** Earlier SkyDive reviews apply to their named commits. Full-product approval remains open.

## Final integration sprint

The shopper can edit an interrupted planning read or an unstarted discovery request. A discovery correction saves a revision and waits for **Recover eligible tasks**. Recovery respects task dependencies and checks the original policy fingerprint before reading the catalogue. Conversation writes with uncertain outcomes stay protected. A pending meal draft still needs separate approval.

Control Room experiments now run discovery, policy and a real meal-planning MCP fixture in fresh accounts for both arms. The report records suite versions and fixture IDs, outcomes, tool counts, latency, cost and token evidence, and the operational catalogue and component fingerprints. Promotion recomputes the mandatory suite gates and requires the same evidence and active baseline. The planning arm checks the saved draft and that the cart and orders remain empty.

C-05 now has a required process matrix. Its remaining scope is documented in [validation](VALIDATION.md). Broader language coverage, hosted provider comparisons and external qualifications are tracked separately. Consult the [engineering handoff](ENGINEERING_HANDOFF.md) and the exact workflow artifacts for the sprint head.

## Verification and reproduction

The last merged exact-candidate CI run on `main` (PR #5 candidate `4d4e77411fc19206c2ecc5ab15128a099e59fcb5`, merged as `3e44ba68ccc44b8247769191fd360df9dc090067`) passed **163/163** source and integration tests inside Docker, all eight Chromium workflow scripts, all 21 MCP Inspector tools, and had zero HIGH or CRITICAL container image findings (`sha256:81c5c3208a21bf3a4fd5a48f0ca15ff0511a6ac76dc6b953cfc88f0d8f6ccead`). The official offline evaluation achieved **34/40** (`85%`), **5/5** approved checkouts, **39/39** extraction accuracy, **0** observed constraint violations and **0** duplicates (`1` budget/availability, `1` restaurant mismatch, `4` no matching dish). [`integrity`, `Application and package`, `verify` — Run 51762258422](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51762258422)

On the **open, unmerged PR #6 branch** (`feature/specification-closure-wave-2`), prior exact candidate `2ad74ba2a1c9583c1919600ed219daf72473c987` passed **169/169** tests, **34/40** official Bench, all 21 MCP Inspector tools, packaged Chromium, and zero HIGH/CRITICAL container findings in [Run 51792747585](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51792747585). Wave 2.3 separates `policy_decision` from `tool_outcome` events (with rollback-safe rejection persistence), captures all retrieval tool calls including zero-result searches, and records `cartAfterMutations`/`cartFinal` snapshots on that branch; PR #6 remains open pending independent review.

Use the head-specific run and artifact commands in the [handoff](ENGINEERING_HANDOFF.md) for subsequent candidates. Run `python3 scripts/check_specification.py` from the repository root to validate coverage and reproduce this table. The [release guide](../operations/RELEASE.md) covers package checksums, fresh installation, backup and restore. The [documentation map](DOCUMENTATION_MAP.md) distinguishes module references from historical audits.

The **verification-evidence** artifact includes `ANTIGRAVITY_EXACT_HANDOFF.md` and `EXACT_SPECIFICATION_LEDGER.md`, generated from the checked-out SHA after clean-install qualification. It also includes a separate receipt check against all 40 official scenarios in a clean database.
