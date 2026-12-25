# Twiggy Genie product status

**Incomplete.** The local ordering product supports the supplied catalogue, account-scoped commerce, explicit checkout, simulated fulfillment and authenticated MCP. General workflow recovery, historical reproduction, operator diagnosis and experiment promotion still have open requirements. PRs [#1](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/1), [#2](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/2), and [#3](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/3) are merged into `main` (PR #3 merge commit `0fe7ff862f7675fedb89f0017de931290b494699`, integrating `feature/local-intelligence` head `5b3f7daf842a6d2d2f5042ba26256b44380809dd` and application commit `4aa02e6db61b3e3011498b106fe94dd9e2d2dac6`). Integration on `main` does not constitute independent full-product approval. [Merged PR #3](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/3) · [Engineering handoff](ENGINEERING_HANDOFF.md)

React calls Express over JSON and SSE. Genie calls the authenticated MCP service over HTTP. SQLite holds carts, policy, immutable receipts, account memory, inventory and journals. PGlite and pgvector provide a rebuildable search projection. Operator-authored Bench runs and Twin scenarios execute against isolated fixture accounts. The package targets a single persistent instance. [Architecture](../architecture/ARCHITECTURE.md) · [Contracts](../api/API.md)

## Specification reconciliation

The columns below count individual requirements. A section can contain verified workflows and untested behavior. The inventory includes all 20 sections, the two opening principles, and ten supplemental closure criteria. Four substantive lines previously grouped as introductory text now have individual rows. Each ledger entry describes its implementation, evidence and remaining action. [Specification ledger](SPECIFICATION_LEDGER.md)

| Section | Verified | Verification gap | Partial | Missing | External | Out of scope |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Product vision and principle | 1 | 0 | 1 | 0 | 0 | 0 |
| 1. Product Definition | 5 | 1 | 0 | 0 | 0 | 0 |
| 2. User-Facing Experience | 25 | 12 | 1 | 0 | 0 | 0 |
| 3. Core Commerce Platform | 42 | 7 | 0 | 0 | 0 | 0 |
| 4. MCP Interoperability | 42 | 2 | 0 | 0 | 0 | 0 |
| 5. Genie Agentic Intelligence | 37 | 26 | 3 | 0 | 0 | 0 |
| 6. Genie Guard — Deterministic Safety and Transaction Policy | 29 | 10 | 4 | 0 | 0 | 0 |
| 7. Retrieval Intelligence | 21 | 14 | 0 | 0 | 0 | 0 |
| 8. Memory and Personalization | 10 | 15 | 0 | 0 | 0 | 0 |
| 9. Genie Bench — Evaluation and Regression Platform | 44 | 48 | 10 | 0 | 1 | 0 |
| 10. Simulation and Digital Twin | 21 | 3 | 0 | 0 | 0 | 0 |
| 11. Recommendations and Meal Intelligence | 8 | 3 | 0 | 0 | 0 | 1 |
| 12. Advanced Experiences | 35 | 5 | 1 | 0 | 0 | 0 |
| 13. Genie Control Room — Agent Observability | 18 | 10 | 10 | 0 | 0 | 0 |
| 14. Experimentation and Agent Optimization | 4 | 0 | 4 | 0 | 0 | 1 |
| 15. Restaurant Operations Console | 7 | 2 | 0 | 0 | 0 | 0 |
| 16. Product Design and Interaction | 8 | 16 | 0 | 0 | 0 | 0 |
| 17. Security, Privacy, and Reliability | 9 | 3 | 4 | 0 | 0 | 0 |
| 18. Suggested Technical Components | 3 | 5 | 0 | 0 | 1 | 5 |
| 19. Product Boundaries and Non-Goals | 5 | 4 | 0 | 0 | 0 | 0 |
| 20. Definition of a Complete Product | 0 | 1 | 1 | 0 | 0 | 0 |
| Additional closure criteria | 1 | 0 | 6 | 0 | 3 | 0 |
| Total | 375 | 187 | 45 | 0 | 5 | 7 |

## Open acceptance work

- **Agent and commerce.** Qualify multilingual edits to partially executed workflows and operation-specific recovery of uncertain non-plan writes. Keyed HTTP replay covers the 23 former unkeyed routes. Browser reload after a lost preference response is one demonstrated flow. Direct clients may omit optional keys.
- **Bench and Twin.** Captured runs record fixture inputs, profile, catalogue and reviewed food evidence. New runs bind replay to application sources, dependency lockfile and installed text-encoder content. Reconstructing other historical environments, recording all relevant fixture memory and recovering unfinished events outside composed Twin scenarios remain partial.
- **Control Room and experiments.** Cross-service failure correlation, authorized recovery from the operator UI and independent multi-component promotion across arbitrary safety suites remain partial.
- **Recommendations and spending.** Cohort labels are synthetic. Cold-start, longitudinal and group evidence is limited. Explicit cart replacements now retain the original meal estimate. Receipt comparison counts excess quantities separately.
- **External qualification.** Reviewed production-derived cases, authorized supplier and kitchen evidence, physical microphone and mobile trials, and human assistive-technology sessions still require external input. Public hosting and billing are deferred. Real payments and courier dispatch are outside the local simulator scope.
- **Independent review.** Earlier SkyDive reviews apply to their named commits. Full-product approval remains open.

## Verification and reproduction

The last packaged run before this handoff passed 155 source tests, eight Chromium workflow scripts and all 21 Inspector tools. The official offline run achieved 34/40, 5/5 approved checkouts, zero observed constraint violations and zero duplicates. Four missing dish matches, one restaurant mismatch and one budget/availability conflict account for the six failures. Multilingual retrieval NDCG@5 was 0.8782. The 24- and 12-case synthetic recommendation cohorts scored 0.6441 and 0.5544. That exact image had zero HIGH or CRITICAL findings. These records identify commit `c8afd75c514feda32aa9dc2480cfaaa40975a5ab`. [Prior exact CI](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51605983997)

Use the head-specific run and artifact commands in the [handoff](ENGINEERING_HANDOFF.md) for subsequent candidates. Run `python3 scripts/check_specification.py` from the repository root to validate coverage and reproduce this table. The [release guide](../operations/RELEASE.md) covers package checksums, fresh installation, backup and restore. The [documentation map](DOCUMENTATION_MAP.md) distinguishes module references from historical audits.

The **verification-evidence** artifact includes `ANTIGRAVITY_EXACT_HANDOFF.md` and `EXACT_SPECIFICATION_LEDGER.md`, generated from the checked-out SHA after clean-install qualification. It also includes a separate receipt check against all 40 official scenarios in a clean database.
