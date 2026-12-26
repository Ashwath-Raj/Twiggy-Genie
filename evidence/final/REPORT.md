# Twiggy Genie acceptance and release evidence

PR [#6](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/6) · feature/specification-closure-wave-2 · [Ledger](../../docs/quality/SPECIFICATION_LEDGER.md) · [Module status](../../docs/quality/STATUS.md) · [Every reviewed decision](decisions.json)

**Implementation incomplete. Acceptance incomplete. Managed deployment unqualified. External qualification incomplete.** This is a simulator. No payment, courier dispatch, paid inference, public deployment, merge or billing change occurred.

## Revisions and scope

The starting revision was ec7e1dd9c73671791d103470ac6bc3d6590c76df. The [historical evidence](../pass2/REPORT.md) remains tied to its original source. Changes were made in the Linux checkout. Local tests used isolated source archives and disposable databases.

| Source | Results and limits |
|---|---|
| a70421762248bb2d59699b6841df51f0ef45fd73 | [189 Node tests](full.txt), [42 independent checks](acceptance.txt), [browser](browser.txt), [Inspector](inspector.txt) and [216 recovery cases](MATRIX.md). The final five additional role-sensitive route checks used the updated worker on these same fixtures. |
| d7519e3944a24e726a9693a9a7f68292f647e0fc | Added a pinned OCR mirror after a 503 during asset installation in [superseded CI](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51992257305). The fallback test simulated the outage and supplied cached bytes under the original digest check. |
| c7ad98b2c595d83321d1a3e5db0deee6965a9551 | Production startup, readiness, backup erasure, scoped export and additional role assertions. [Focused startup](startup.txt), [restore and export](extra.txt), [official evaluation](official.txt), [independent checks](pytest.txt), [release decision](preflight.json). The initial reconciliation encountered unrelated historical report symlinks in the scratch directory. The recorded run uses the unique matching export and SQLite run ID. |
| Exact PR revision | The [workflow](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/workflows/verify.yml) binds the checkout, image, test logs and package to the PR head. See verification-evidence/ANTIGRAVITY_EXACT_HANDOFF.md, requirement-evidence.json, preflight.json, release-security.json and release-SHA256SUMS for the revision-specific result. Earlier checks are not transferred to another image. |

The 619 rows include 612 in scope. Eight of the 33 reviewed rows now meet the stated criterion. The resulting inventory is 587 verified, 18 implemented with verification gaps, two partial, zero missing, five external and seven outside scope. The 579 inherited classifications retain their evidence boundaries. This report does not independently certify every one.

## Decisions

- **Verified in scope** — 9-523, 9-533, 10-582, 16-754, 19-831, 19-832, 20-838, C-07.
- **Verification gaps** — 1-014, 5-202, 5-250, 6-339, 8-427, 9-467, 9-516, 9-557, 9-558, 9-562, 13-684, 14-728, 14-729, 16-759, 18-806, 18-814, C-01, C-05.
- **Partial** — 0-003 and 20-836. A complete assistant journey and the public product are unqualified.
- **External** — 9-550 needs authorized anonymized production examples and review. 18-820 needs a managed persistent host and live checks. C-08 needs a physical mobile microphone session. C-09 needs a human screen-reader trial. C-10 needs authoritative supplier and kitchen evidence.

### Execution, recovery and experiments

**C-01.** [Continuity](continuity.txt) and [states](states.txt) show Hindi corrections, English continuation, reload, restrictions, stale consent rejection and account separation. [Node checks](full.txt) cover pending Hindi and Hinglish meal drafts, spend limits, owner checks and interrupted recovery. The editor operates on supported reads and drafts. Arbitrary rewriting of already executed or dependent actions is unproved.

**C-05.** [Matrix](MATRIX.md) maps 57 HTTP patterns and nine keyed MCP writes to actual SIGKILL boundaries. All 216 cases passed, including 132 absent, 66 committed and 18 reserved. Reserved jobs remained uncertain. Two first-retry processes competed, then two workers restarted. Invalid, expired and revoked credentials returned 401. Removed privileges returned 403 on 162 worker observations. The role supplement repeated 15 cases for catalogue, food evidence and menu publication. These are included once in the matrix. Four [projection publication cases](publication.txt) passed separately. [Worker](../../tests/crash-worker.mjs) and [observers](../pass2/effects.py) compare owner rows, terminal journals, references and domain digests. Trace, FTS and advancing simulation tables are excluded from broad snapshot comparisons. Stable snapshots detect duplicate effects but cannot establish all initial side-effect values. C-05 stays open.

**C-07.** [Two real paired comparisons](experiment.txt) ran discovery, constraints, planning and repeat-budget. Each arm executed eight samples with 15 calls, seven hits and zero violations. Evidence survived restart. Missing evidence, invalid samples, a safety violation and stale configuration blocked promotion. Promotion selected classic and rollback restored catalogue. [Control tests](../../tests/control.test.ts) exercise each corruption and retry. Both arms were local. Registration, different provider and prompt digests, and [loopback failures](supervision.txt) do not qualify genuine hosted comparisons.

**Supervision.** Canonical search actions reject a third equivalent invocation. Dependency ordering rejects cyclic handoffs. Invalid outputs and transient outages are distinguished. [Transport checks](regression.txt) measured recovery and exhausted retries. The five comparison dimensions use controlled deterioration, with unavailable prices represented as null. The protocol fixture recorded two attempted peer transactions, two rejections and zero acceptances on both original and filtered replay. The official dataset does not collect this event and returns null. The comparison is scoped to instrumented attempts.

**Privacy.** [Context](context.txt), [preference reasons](reasons.txt), [operator investigation](investigate.txt) and the backup test cover correction, expiry, removal, owner isolation and a new encrypted snapshot. No claim covers resurrecting older snapshots or arbitrary personal data in all historical stores.

## Product and evaluation

[Reconciliation](reconciliation.txt) matched all 40 cases and [receipts](receipts.json). Task success was 34/40 with zero recorded constraint violations, premature placements, failed orders or duplicates. All five approved checkouts completed. Case 5 exceeded budget and availability, 6 mismatched a restaurant, and 15, 20, 29 and 34 had no eligible dish. The offline run averaged 1.55 tool calls, with median 345 ms and p95 876 ms. No inference spend occurred. The [correlation check](correlation.txt) joined 50 workflows, 162 MCP requests including protocol traffic, 82 policy and tool events, 37 retrieval events and 25 receipt memory links across five owners. It matches the first eight ranked IDs retained by the workflow and accounts for the terminal save span. Operator and Twin evidence remain distinct.

**MCP.** [Inspector](inspector.txt) and [fault tests](tools.txt) exercised all 21 tools, including the eight default tools, negative inputs, invalid server outputs, schema parity, receipt ownership and nine keyed writes. Strict listings had zero errors with [19 default warnings](strict0.txt) and [38 extended warnings](strict15.txt) about permissive schemas. [Client scope](../../docs/api/CLIENTS.md) is limited to the tested clients.

**Visual review.** In the [desktop render](home-1265x720.png), the headline and white search field lead into the orange action. The illustration stays clear of the input and the photo row shows distinct dishes, timing badges and favorites. In the [320px render](home-320x568.png), the wordmark stacks, the heading wraps and the illustration shrinks. The action stays visible. The placeholder truncates and the last filter is partly offscreen in the horizontal strip. [Browser evidence](browser.txt) includes reduced motion, focus return, keyboard interaction and scoped axe checks. These are neither a complete contrast audit nor human assistive-technology qualification.

| Screen inventory | Exercised states | Unconfirmed combinations |
|---|---|---|
| Home, results, menu, filters and favorites | Render, empty filters, retry, focus, dish imagery | Favorite sync failures |
| Sign-in, registration, account, preferences and memory | Registration, returning user, revision, deletion, lost response | All recovery and validation states by viewport |
| Chat, voice, photos and menus | Busy, correction, restart, recorded speech, [WAV playback](stream.txt) | Physical permissions, device errors and every upload failure |
| Cart, approval, orders and tracking | Budget, refusal, stale preview, delay, cancellation and success | Every network failure during tracking |
| Groups, meal plans, reminders, recommendations and spending | Guest proposal, host decision, [plan receipts](kitchens.txt) and reasons | Empty, pending and failure states across all tabs |
| Bench, Control Room, experiments and Twin | Filter, replay, failure, comparison, policy denial, simulation receipt | Every timeout and retry path |
| Operations, catalogue, graph, menu drafts and publishing | Stock edit, role denial, keyboard review, [ranking](signals.txt) | Complete per-dialog focus, conflict and loading coverage |

## Release and reproduction

The [deployment guide](../../docs/deployment/README.md) describes storage, preflight, readiness, backup and rollback. No local Docker executable was available. Packaged evidence belongs to the Actions run, including SBOM, vulnerability findings and smoke logs. Local npm audit reported no known vulnerabilities. The history scan matched four voice model checksum entries and one historical build checksum. No credential was identified among those matches.

Use the [development guide](../../docs/development/README.md) and [isolated harness instructions](../pass2/REPORT.md#reproducing-these-results) against the named source. Run python3 evidence/final/correlate.py with the disposable SQLite path and matching official JSON. Run python3 evidence/final/verify.py from the final checkout. Optional arguments are an extracted Actions artifact root and its full Git revision. Do not distribute databases or credentials.

The [README](../../README.md), [documentation index](../../docs/README.md), [ownership inventory](../../docs/architecture/BOUNDARIES.md), [client contract](../../docs/api/CLIENTS.md), [status](../../docs/quality/STATUS.md) and [deployment runbook](../../docs/deployment/README.md) describe the current structure. The server retains shared composition and domain entry points with discovery, orders, persistence, planning, preferences, providers, runtime, security and simulation subdirectories. Bench, web, tests, scripts, data, docs and evidence remain separate.
