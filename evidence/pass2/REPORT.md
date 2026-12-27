# Twiggy Genie acceptance report · Pass 2

**Decision — incomplete.** [PR 6](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/6) remains open. No merge, deployment, infrastructure or billing change. Commerce, payment and delivery are simulated. The evidence applies to [9fe6fb6cb4cfed6773d5baf9f98d7f6225875fc4](https://github.com/Ashwath-Raj/Twiggy-Genie/commit/9fe6fb6cb4cfed6773d5baf9f98d7f6225875fc4). The follow-up commit contains acceptance scripts, results and documentation. Its own CI revision is distinct.

| Classification | Start at 23ff1cf | After testing |
| --- | ---: | ---: |
| Verified in the ledger | 407 | 579 |
| Implemented with verification gaps | 198 | 26 |
| Partial implementation | 2 | 2 |
| Missing | 0 | 0 |
| External qualification required | 5 | 5 |
| Outside the specification | 7 | 7 |
| Total | 619 | 619 |

612 in scope, 33 unresolved. I added 172 verification decisions, 33 in the earlier ledger update and 139 in this report. The 407 inherited decisions have rerun coverage of varying depth. I cannot substantiate 579 **independent end-to-end** acceptances. Some requirements have only a component assertion or a shared workflow and some historical citations use stale source line numbers. No test count establishes complete product acceptance.

- [The ledger](../../docs/quality/SPECIFICATION_LEDGER.md) preserves the original clauses and decisions. [The crosswalk](crosswalk.json) indexes every criterion, implementation, test, observation and decision. Line references in observations refer to the retained outputs or the CI artifact. Use the test source to see what was actually asserted.
- [Open criteria](OPEN.md) lists the 33 outstanding rows individually. A passing observation on one of these rows covers a subset. The generated CI snapshot predates this reconciliation and therefore has different status totals.
- [Verification script](verify.py) checks row coverage, input/output tool coverage, receipt evidence, both process matrices and build identity. It does not grade the adequacy of a test.

## Repairs and retests

| Change | Evidence |
| --- | --- |
| Fixed concurrent menu recovery and bounded the cold operator experiment timeout. Extended job interruptions, disclosure and metadata checks. | [5fc3cf9](https://github.com/Ashwath-Raj/Twiggy-Genie/commit/5fc3cf9), [recovery records](effects.jsonl), [experiments](experiment.txt) |
| Scoped spoken language to the session. Connected workflow, MCP and policy spans to Control Room and split protocol checks. | [4c11d5b](https://github.com/Ashwath-Raj/Twiggy-Genie/commit/4c11d5b), [browser](browser.txt), [continuity](continuity.txt) |
| Restored opaque correlation IDs. Case 12 exposed a second failure when a UUID contained a phone-like digit sequence. Restricted the exception to structured workflow and order UUIDs. | [bae06ca](https://github.com/Ashwath-Raj/Twiggy-Genie/commit/bae06ca), [9fe6fb6](https://github.com/Ashwath-Raj/Twiggy-Genie/commit/9fe6fb6), [all 40 case comparisons](reconciliation.txt) |
| Reported revised simulated ETA during tracking while preserving the original receipt. Exercised effective feedback deletion. | [7723020](https://github.com/Ashwath-Raj/Twiggy-Genie/commit/7723020), [browser and HTTP](continuity.txt) |
| Two processes could race the same Twin restart. Serialized recovery using a separate SQLite transaction lock, refreshed durable state and checked cancellation. The lock releases on process death. | [63bf65f](https://github.com/Ashwath-Raj/Twiggy-Genie/commit/63bf65f), [matrix indices 16–18](effects.jsonl), [full suite](full.txt) |

## Execution and package

Local Node 24.21.0 build, type checks and formatting passed. [182 tests](full.txt) passed with no failures, cancellations or skips in a clean source archive using cached dependencies and models. [42 pytest checks](acceptance.txt) independently compared the versioned report to SQLite, verified receipt counts and rejected an unrelated revision. These are evidence checks. The official task score is reported separately below.

[GitHub Actions run 51983288554](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51983288554) tested the package in Docker. The source checkout had no local Docker daemon available. The CI handoff reports 182 passing tests inside Docker. The packaged browser, real Inspector, clean installation, stop and restart, replacement with persistent storage, encrypted backup, restore and package reload passed. The Docker image ID is `sha256:e113c121d738b63812f4a0757eeacca6419c81b6fc447a17fcb5c6f35785d22f`. The scan reported zero HIGH or CRITICAL findings. The verification artifact includes the image SBOM and detailed scan.

CI official results matched the local score and order counts with 277.85 ms mean, 206 ms median and 506 ms p95. Retrieval NDCG@5 was 0.8782 with 4/4 correct abstentions. The retained labelled fixtures are limited in scope. No production relevance claim is implied.

The dependency audit reported zero vulnerabilities. Actionlint passed. The CI change-range secret scan covered 27 commits with no findings. The local full-history Gitleaks scan at the application revision reported five generic-key matches across 103 commits. Four were tokenizer SHA-256 checksums in scripts/voice-model.mjs and one was a server/auth.ts checksum in evidence/skydive-ab93275/evidence/build-comparison.json. No credentials were confirmed. No new exclusions were added.

**Exact run artifacts** require GitHub access and are subject to retention.

- [twiggy-local-candidate-9fe6fb6cb4cfed6773d5baf9f98d7f6225875fc4](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51983288554/artifacts/17926242018)
- [crash-recovery-evidence](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51983288554/artifacts/17925658825)
- [integrity-evidence](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51983288554/artifacts/17925582426)
- [verification-evidence](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51983288554/artifacts/17925329207)

## MCP transport

Ran MCP Inspector 2.20.0 over HTTP against the core eight and the extended 21. [Inspector output](inspector.txt) and [independent transport and database checks](tools.txt) cover list, valid results, JSON text parity and negative requests. Each tool rejected unauthenticated access and unknown keys. Zero in an input column means no mutation of that class ran. Some schemas have no required arguments or numeric limits. The boundary column counts numeric out-of-range probes, not all possible string or nested combinations.

| Tool | Inspector | Omitted | Wrong type | Bounds | Malformed | Keyed replay |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| `search_restaurants` | Pass | 0 | 19 | 11 | 12 | — |
| `get_menu` | Pass | 1 | 19 | 11 | 14 | — |
| `add_to_cart` | Pass | 1 | 6 | 2 | 12 | Pass |
| `update_cart_item` | Pass | 2 | 2 | 2 | 12 | Pass |
| `remove_from_cart` | Pass | 1 | 1 | 0 | 12 | Pass |
| `get_user_preferences` | Pass | 0 | 0 | 0 | 20 | — |
| `update_user_preferences` | Pass | 0 | 8 | 1 | 8 | Pass |
| `get_recommendations` | Pass | 0 | 14 | 5 | 8 | — |
| `get_delivery_estimate` | Pass | 0 | 1 | 0 | 8 | — |
| `get_restaurant_availability` | Pass | 1 | 1 | 0 | 10 | — |
| `create_group_order` | Pass | 2 | 2 | 2 | 6 | Pass |
| `join_group_order` | Pass | 2 | 2 | 2 | 22 | Pass |
| `get_group_cart` | Pass | 1 | 1 | 0 | 22 | — |
| `generate_meal_plan` | Pass | 5 | 6 | 4 | 22 | Pass |
| `view_cart` | Pass | 0 | 0 | 0 | 12 | — |
| `preview_order` | Pass | 0 | 1 | 0 | 18 | — |
| `place_order` | Pass | 1 | 1 | 0 | 20 | Pass |
| `track_order` | Pass | 1 | 1 | 0 | 20 | — |
| `cancel_order` | Pass | 1 | 1 | 0 | 20 | Pass |
| `get_order_receipt` | Pass | 1 | 1 | 0 | 8 | — |
| `get_order_history` | Pass | 0 | 0 | 0 | 6 | — |
| **Total** | **21** | 20 | 87 | 40 | 292 | **9** |

The malformed column counts invalid copies rejected by independent schema validation per unique tool. In addition, a [test-only second server](invalid.mjs) supplied one invalid handler output for each tool. The real SDK rejected all 21 before returning any success payload. Normal requests still went to the unmodified server. Tests include denied cross-account receipt, tracking, cancellation and group reads, restricted and mixed carts, single-use confirmations and nine keyed retries. Each keyed tool had six concurrent result-to-owner comparisons across its three termination boundaries. This is not a per-field or per-session exhaustiveness claim for every read. [Strict core](strict0.txt) reported zero errors and 19 warnings across eight tools. [Extended strict](strict15.txt) reported zero errors and 38 warnings across 19 tools about permissive schema keywords. These portability warnings remain visible.

## Crash recovery

Both the downloaded CI matrix and [local independent observations](effects.jsonl) passed 216 unique operation/boundary pairs on the tested revision. Each includes 189 HTTP cases across 57 patterns and 27 MCP cases across nine writes. All 66 use before receipt, before commit and after commit. Six async operations add before reservation commit, after reservation commit and before recording the job result. The outcomes were 132 absent and retryable, 66 committed and replayed, and 18 reserved and refused as uncertain. The two runs cover the same pairs.

[Local harness](effects.py) uses real SIGKILL and two fresh processes contending on first retry, then two additional process starts. Checks include invalid and revoked access, alternate session, unrelated synthetic user, stable domain snapshots and result references. The five counts per row are before termination, at restart, after contention and after each later process. The digest detects changes even at constant row count. Additional checks cover linked Bench cases, experiment calls, saved menu source, simulation arm attempts and cancellation. For plan recovery the comparison uses stored dates, meals, IDs, quantities and planned costs because the public representation adds live dish details.

[Four additional terminations](publication.txt) surround both filesystem renames when replacing a live projection. All retained copies matched across 46 families including the full vectors. The uncertain key stayed blocked. In the interval with no live directory a new explicit rebuild restored service. C-05 remains open for exhaustive secondary effects and policy or authorization changes between the first crash and simultaneous retries. Tests use fixture-relative clocks and one representative request per pattern. They do not cover every variant, arbitrary hardware failures or all interleavings.

## Shopper, intelligence and operator findings

- [Supervisor](supervision.txt) exercised deadline, call limit, invalid result, unavailable reads, one retry, loop cutoff and no retry of an uncertain write. Only the funded test reached the loopback model endpoint. The synthetic response cannot establish hosted cost or success. [Mixed requests](regression.txt) produced one draft through three dependent task types, with no duplicate on replay. Chat and order SSE agreed and a peer saw no orders.
- [Six isolated Bench scenarios](scenarios.txt) and six replays cover missing references, mixed approval refusal, Devanagari and English, Hinglish dependencies, quantities and saved preferences. The preferred dish led the recommendations. A tighter budget returned no picks. [Restart tests](states.txt) checked Hindi language selection, diet and compound exclusions, trusted profile edits, pending confirmation and stale approval. Full free-form multilingual editing remains open. Search language evidence does not imply conversational fluency.
- [Retrieval](signals.txt) checked 155 returned candidates from 36 labelled queries, including 107 lexical, 155 semantic and 56 phonetic signal matches. Final scores reversed adjacent fusion ordering on 13 queries. [Memory](context.txt) tied inferred facts to actual orders and checked confidence, expiry and correction. [Reasons](reasons.txt) changed on explicit preference and deletion. [Separate kitchens](kitchens.txt) required two approved previews and rejected three stale or consumed tickets.
- [Bench and Control Room](investigate.txt) checked six retrieval scopes, correction and deletion, approval and refusal, revenue, intent, constraints, grouped failures and exported replay identity. [Regression comparison](regression.txt) measured success, exhausted retries and recovery on the same case. [Twin](twin.txt) blocked both variants on missing metadata and concurrent cart removal. An undeclared hidden ingredient remains a different unverified condition.
- [Experiments](experiment.txt) ran four suites twice per arm, measuring 15 calls, seven hits and zero violations per arm per execution. Verified sample equality, isolated accounts, rejection of missing evidence, promotion, durability, stale baseline rejection and rollback. The full tests also corrupt measured evidence and exercise safety gates. Real provider comparisons and unrestricted suite combinations remain open.
- [Browser checks](browser.txt) include 40 UI checks and four consent checks, desktop and mobile widths from 320×568 to 1920×1080, overflow, keyboard, focus return, reduced motion and fault recovery. Chromium axe scans found no violations in the storefront and preview scopes. [Speech](stream.txt) began native playback about 505 ms before the chat response ended. A second utterance played and the separate streaming endpoint returned a WAV segment and matching completion count. Browser speech tests use generated input, with no human microphone or assistive-technology sign-off.

## Official benchmark

[Local output](official.txt) matched the previous score of **34/40 (85%)**, 5/5 approved checkouts, no observed constraint, dietary, allergen or budget violations, no premature or failed placements and no duplicates. 1.55 calls per task, 412.98 ms mean, 305 ms median, 806 ms p95, USD 0 offline inference. [Independent reconciliation](reconciliation.txt) compared all 40 exported records to the database, with 39 extraction labels, 62 tool outcomes, 82 policy and tool events, 639 candidate observations and seven empty retrievals. No official fixtures or scoring were relaxed.

| Case | Finding |
| --- | --- |
| 5 | Ten portions exceed ₹400 even at ₹92 each. Pune also lacks the requested paneer biryani. |
| 6 | R007 is Dosa Junction 7. Spice House 7 is absent. The similar names have suffixes 64 and 94. |
| 15, 29 | The requested chicken biryani is absent in Delhi and Pune respectively. |
| 20, 34 | No eligible requested dessert in Mumbai and Hyderabad respectively after checking brownie, fruit custard, rasmalai, gulab jamun and peanut chikki. |

The six failures are retained. A safe refusal can still fail the task metric.

## External and release limits

No reviewed, anonymized production cases (9-550), authorized hosting (18-820), physical device trial (C-08), human screen-reader session (C-09) or authoritative restaurant submission (C-10) were available. Hosting remains expressly deferred. Neither configured provider credential was available for live qualification. No paid call was made. The model and prompt comparisons remain verification gaps. The two partial rows are product-level rollups. See [all open IDs](OPEN.md) before release.

## Reproducing these results

Use a disposable Linux checkout of the tested SHA with the supplemental files from this directory copied into the same relative location. Use Node 24.21.0, Python with pytest, jsonschema, Playwright and Chromium, local models and eSpeak. Run from the repository root. Unset provider credentials and isolate the database. The Inspector CLI path goes in MCP_INSPECTOR. Use the [CI workflow](../../.github/workflows/verify.yml) for the package checks. Keep raw synthetic DBs, capture fixtures, temporary browser state and server logs private.

```bash
set -eu
umask 077
unset OPENAI_API_KEY GENIE_SECONDARY_API_KEY
export BUILD_REVISION=$(git rev-parse HEAD) DB_PATH=:memory: QUIET=1
npm ci
npm run models
npm run build
npm run lint
export MATRIX_TMP=$(mktemp -d)
node --import ./tests/capture-mutations.mjs --test --test-concurrency=2 tests/*.test.ts
python3 evidence/pass2/effects.py > "$MATRIX_TMP/results.jsonl"
python3 evidence/pass2/publication.py
for check in context reasons twin supervision regression kitchens
do
  node "evidence/pass2/$check.mjs"
done
python3 evidence/pass2/continuity.py
CHECK_STATES=yes python3 evidence/pass2/continuity.py
python3 evidence/pass2/scenarios.py
python3 evidence/pass2/experiment.py
export BENCH_DB="$MATRIX_TMP/bench.sqlite"
DB_PATH="$BENCH_DB" node bench/run.ts
export BENCH_REPORT=$(ls -t var/*.json | head -1)
python3 evidence/pass2/reconcile.py "$BENCH_DB" "$BENCH_REPORT"
python3 -m pytest -q evidence/pass2/acceptance.py
BENCH_COPY_SOURCE="$BENCH_DB" python3 evidence/pass2/investigate.py
```

For each of inspector_contract.py in tests, tools.py, signals.py and stream.py start server/main.ts with a fresh disposable DB_PATH and loopback HOST, set BASE_URL accordingly and stop the server afterwards. Pass the absolute SQLite path as the only argument to tools.py. To repeat the negative output run, set FAULT_TEST=yes in tools.py's environment and run invalid.mjs in a second loopback process with the same disposable DB_PATH, HOST=127.0.0.1, PORT=3989 and FAULT_TEST=yes. This server deliberately replaces the handlers for fault injection. Never use it against real data.

Run `python3 evidence/pass2/verify.py` in the evidence commit, optionally passing the directory containing the extracted verification-evidence and crash-recovery-evidence subdirectories. The official run IDs and timings change on rerun. The retained files contain selected assertion output and exclude credentials and raw server logs.

## Remaining verification work by ID

| IDs | Why the evidence stops here |
| --- | --- |
| 0-003, 20-836 | Product-wide completion depends on the unresolved workflows and qualifications below. Both broad rollups remain partial. |
| 1-014 | Separate investigations worked. A single operator investigation connecting all five systems to the same event was not established. |
| 5-202, 5-250 | Local caps and classifications passed. Real hosted spend and output handling across all specialist decisions remain unqualified. |
| 6-339, C-05 | All enumerated pairs passed. No exhaustive demonstration of secondary worker effects under changing authorization, policy and simultaneous dependency loss. |
| 8-427 | Preference override and expiry were exercised. No comprehensive evidence that every memory source excludes unnecessary sensitive input. |
| 9-467 | The supervisor stopped the loop. No labelled Bench case verifies the corresponding loop classification for each repetition path. |
| 9-516 | Redaction and structured correlation have regression coverage. The complete set of contact and token canaries across browser, stored records and exports has not been verified. |
| 9-523, 9-533 | Pass/fail deltas and individual protocol checks ran. Detection across five regression dimensions and an explicit persisted unauthorized transaction count still need separate proof. |
| 9-557, 9-558, 9-562 | No enforced external configuration trigger or production pre-deploy gate was demonstrated. |
| 10-582 | Dropping metadata was tested. Intact metadata hiding a known allergen has no independent Twin oracle. |
| 13-684, 14-728, 14-729, 18-814 | No live provider call to inspect, paired provider or prompt trial, or real model failover. Registry digests and loopback faults cover only configuration and transport. |
| 16-754, 16-759 | No independent brand assessment or complete keyboard and state matrix for every secondary view. |
| 18-806 | Specific transport and storage contracts ran. The full substitution inventory still lacks a contract-by-contract review. |
| 19-831, 19-832, 20-838 | This report identifies the clients and measurements actually exercised. Historical claims and module labels throughout the repository have not all been individually reconciled. |
| C-01 | Explicit edit and restart tests cover selected reads and dependent actions. Arbitrary multilingual corrections during other partially executed tasks remain unqualified. |
| C-07 | Local mandatory and registered comparisons ran. Arbitrary module combinations and hosted profiles remain unverified. |

The other five entries are external qualifications described above. No failed or untested requirement was moved outside scope.
