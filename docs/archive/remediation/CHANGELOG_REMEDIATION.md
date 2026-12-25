# Safety remediation changelog

> Historical checkpoint. For the current integration branch, requirement totals and exact-candidate evidence, see [product status](../../quality/STATUS.md).

21 December 2026 · Build commit `d9c37576895cef1149b49356e58860813033a146` · Parent `d3425cacb04039ca971b8c9f310b7c24e95af5f1`

## Ordering and consent

| File | Change |
| --- | --- |
| [server/policy.ts](../../../server/policy.ts) | Added the transactional upgrade, current-order limits, effective policy merge, version invalidation, metadata checks and confirmed empty-cart reset. |
| [server/declarations.ts](../../../server/declarations.ts) | Added literal allergen phrases and combinations, safety ambiguity, diet and spend parsing. |
| [server/intent.ts](../../../server/intent.ts) | Distinguished questions, negative and positive actions, unknown locations, dish and restaurant constraints, replacements and ambiguous edits. |
| [server/agent.ts](../../../server/agent.ts) | Persisted declarations before interpretation. Bound preview, renewal and cancellation to the corresponding login and reply. Kept action IDs out of history. |
| [server/catalogue.ts](../../../server/catalogue.ts) | Applied shared eligibility and cap filtering, including restaurant and city intersection. |
| [server/commerce.ts](../../../server/commerce.ts) | Added blocked cart detail, totals, revalidation, login-bound snapshot, single-use placement, renewal checks and order cleanup. |
| [server/auth.ts](../../../server/auth.ts) | Exposed a verified login digest internally. |
| [server/mcp.ts](../../../server/mcp.ts) | Passed that digest to checkout operations without changing tool names or public tool inputs. |
| [server/app.ts](../../../server/app.ts) | Bound REST calls to sessions, added order reset and applied current policy to item detail. |
| [server/groups.ts](../../../server/groups.ts) | Checked pending cart and guest limits at the relevant proposal and host approval steps. |

## Browser

| File | Change |
| --- | --- |
| [web/main.tsx](../../../web/main.tsx) | Echoed the displayed action, invalidated stale buttons, followed final preview geometry, requested affordable add-ons and surfaced the active cap and deliberate reset. |
| [web/cards.tsx](../../../web/cards.tsx) | Displayed blocked reasons, guarded increases, labeled controls and restored dialog focus. |
| [web/style.css](../../../web/style.css) | Adjusted contrast, disabled controls, limits and focus styling. |
| [web/vite.config.ts](../../../web/vite.config.ts) | Emitted assets as local files for the existing content security policy. |

## Validation and packaging

| File | Change |
| --- | --- |
| [bench/evaluate.ts](../../../bench/evaluate.ts) | Updated only the simulated chat client’s reply binding. All original samples, expectations and grading remain. |
| [tests/commerce.test.ts](../../../tests/commerce.test.ts) | Required a 409 and unchanged cart on the formerly permitted over-cap setup. |
| [tests/safety.test.ts](../../../tests/safety.test.ts) | Added 17 permanent tests spanning allergens, diets, pricing, consent, grouped ordering, disambiguation and concurrency. |
| [tests/migration.test.ts](../../../tests/migration.test.ts) | Added a pre-upgrade dialogue, approval and foreign-key test. |
| [tests/check_bench.py](../../../tests/check_bench.py) | Checked real dialogue, recorded outcomes, source metadata, amounts and persisted receipts separately from grading. |
| [tests/replay_audit.py](../../../tests/replay_audit.py) | Replayed the supplied audit with both original and action-aware clients. Saved the transport diff. |
| [tests/consent_browser.py](../../../tests/consent_browser.py) | Added the two-login stale button, allergy, question and console regressions. |
| [tests/safety_browser.py](../../../tests/safety_browser.py) | Checked seven sizes, keyboard, dialogs, focus, contrast, limits, reload and a manual retry. |
| [tests/live.mjs](../../../tests/live.mjs) | Checked high-value stages and all five real-time simulated delivery states via SSE. |
| [tests/container.mjs](../../../tests/container.mjs) | Verified health, ownership, approval, restrictions, eight tools, concurrency and persistence in three Engine phases. |
| [Dockerfile](../../../Dockerfile) | Pinned base defaults, allowed verified offline builder and runtime tags, and recorded the build revision in image metadata. |

## Documentation and preserved evidence

The follow-up documentation commit updates [README.md](../../../README.md) for setup, [ARCHITECTURE.md](../../architecture/ARCHITECTURE.md) for state and transactions, [STATUS.md](../../quality/STATUS.md) for verified scope, [API.md](../../api/API.md) for clients, [EVALUATION.md](../../quality/EVALUATION.md) for test and score interpretation and [AI_USAGE.md](../../quality/AI_USAGE.md) for provenance. The original user-supplied feature and checklist documents remain intact.

New reports are [REMEDIATION_REPORT.md](REMEDIATION_REPORT.md), [SAFETY_REGRESSION_REPORT.md](SAFETY_REGRESSION_REPORT.md), [RELEASE_CANDIDATE_REPORT.md](../release-checkpoints/RELEASE_CANDIDATE_REPORT.md) and this [CHANGELOG_REMEDIATION.md](CHANGELOG_REMEDIATION.md). [evidence/remediation/SHA256SUMS](../../../evidence/remediation/SHA256SUMS) lists every preserved run file under `before/` and `after/` plus the pinned base verification record. The original `evidence/official.json` remains the shipped reference. The separate [candidate replay](../../../evidence/remediation/after/replay.json) identifies the new build.
