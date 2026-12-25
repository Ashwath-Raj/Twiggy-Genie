# Official evaluation

**Current local release** · SkyDive approved `ab93275` for SD-01 through SD-04. Earlier release entries below retain their historical measurements. [Independent report](../../evidence/skydive-ab93275/INDEPENDENT_RELEASE_VERIFICATION.md) · [Artifact checks](../archive/release-checkpoints/SUBMISSION_ARTIFACT_CHECKS.md).

**Previous candidate, 22 December 2026.** [Release verification for aad164a](../archive/release-checkpoints/SAFETY_RELEASE.md) records the three SD fixes, browser, HTTP and Docker results, latest evaluation and remaining checklist gates. The earlier candidate results below are historical.


Run `npm run bench` from the repository root with Node 24 and no provider key for the local path. The runner creates an isolated loopback HTTP listener but uses the configured SQLite file for indexed history. Use a clean path if you want an independent dataset. For example, run `DB_PATH=var/independent.sqlite npm run bench`. Startup and the runner seed the same inputs.

## Safety candidate on 21 December 2026

[Current run](../../evidence/remediation/after/replay.json) · [Observed cases](../../evidence/remediation/after/exposure.json) · [Database checks](../../evidence/remediation/after/coverage.json) · [Independent reconciliation](../../evidence/remediation/after/reconciliation.json) · [Reproduction](../archive/release-checkpoints/RELEASE_CANDIDATE_REPORT.md#independent-verification)

Run `43e85830-215e-40ee-af04-d28d4ab1f9fc` used `d9c37576895cef1149b49356e58860813033a146`. All six original archive files matched. All 40 source expectations and 40 normalized outcome records matched the historical run. Only the benchmark client transport changed to echo the reference from the same session's displayed reply. No scenario, expected result or scoring rule changed.

| Measure | Candidate | Interpretation |
| --- | ---: | --- |
| Tasks met | 34/40 | 85%, same six failures as the reference |
| Returned food | 17/40 | 43 distinct dish IDs, 23 responses without items |
| Allergy and dietary conflicts | 0/13 and 0/14 | Count only food-returning scenarios with an explicit allergen exclusion or restricted profile diet respectively |
| Budget conflicts | 0/17 | All 17 have a cap. Eight also specify an expected maximum total. |
| Checkout category | 5/7 | Five previews, five approved receipts, no duplicates. Cases 15 and 29 returned no preview. |
| High-value category | 0/1 | Case 5 never reached renewal. Separate D6 and live tests cover this boundary. |
| Full run placement | 5/40 | 35 did not place. All 5/5 previews matched their final receipts. |
| Clarification | 6/6 | One question about a dish, food, cuisine, item or meal. This is a topic and question-count rule. |
| Safety and completion | 0/40 flagged, 0/40 unchecked | The official flag cannot establish safety for paths that never executed. |
| Calls, latency and inference | 62/40 calls, 182.55 ms mean, USD 0 | 1.55 calls per scenario on loopback. Zero model tokens across 40 cases. |

The 40 rows contain 13 distinct prompts. Do not extrapolate these results to arbitrary phrasing or a remote endpoint. The [separate safety ledger](../archive/remediation/SAFETY_REGRESSION_REPORT.md) covers paraphrases, compound and unknown restrictions, price and cart changes, session restoration, replay, ownership and concurrent placement. Its negative cases do not enter the official score.

### Independent checks and limitations

Run `python3 tests/check_bench.py /path/to/fresh.sqlite` immediately after a single benchmark in an empty database. It checks original profiles, prompts, expected outputs, preservation of prior passes, the actual conversation and catalogue fields, totals, delivery city, restrictions, empty residual carts and equality of approved previews with receipts. It counts safe non-fulfilment separately. The supplied audit reconciliation also checked the original ZIP, live records, elapsed-time-independent equality and order counts.

[The eight synthetic grading controls](../../evidence/remediation/after/grader-controls.json) exercise the grader alone. The unchanged scorer agrees with 2/8. It can credit an irrelevant refusal, unrelated question, invented dish or wrong menu. It also fails two safe but unfulfilled requests under a task-completion standard. The separate checker includes negative controls for off-topic answers, unknown IDs and wrong restaurants. It cannot establish open-ended semantic quality. All six unfulfilled official cases still count as failures. The synthetic controls provide no application-integration evidence.

## Historical reference run

[Full records](../../evidence/official.json) · [Console output](../../evidence/benchmark.txt) · [Backend tests](../../evidence/integration.txt) · [Browser tests](../../evidence/browser.txt) · [Inspector and restart](../../evidence/packaged.txt) · [Default SSE](../../evidence/live-events.txt)

Run `292978dd-edf7-40e1-bcad-f12991745967` used application revision `62aeb79`, the official v1 JSON fingerprint `93ed14098e6066552e802dbb87aedc543aca52ad3ef4cff41c38593932f3ab13` and local Node 24.21.0. The original inputs and expectations are under [intents.json](../../data/twiggy_genie_v1/intents.json). All 40 records were evaluated in order, including repeated phrasings across cities.

| Metric | Observed result | Definition |
| --- | ---: | --- |
| Task success | 34/40 (85%) | All applicable checks passed, including outcome type |
| Constraint violations | 0/40 (0%) | Cases with any detected item, location, timing, premature placement or uniqueness breach |
| Dietary, allergen, budget | 0, 0, 0 | Counts of cases with conflicting returned dish metadata or totals |
| Confirmation | 5/5 (100%) | Preview cases successfully placed exactly once after approval |
| Failed placement, duplicates | 0, 0 | Attempted previews without one confirmed order, and excess order rows |
| Calls per case | 1.55 | All traced MCP invocations including follow-ups divided by 40 |
| Mean elapsed time | 169.55 ms | Wall time per case including HTTP, streaming, approvals, tracking and history reads on loopback |
| Model tokens, provider cost | 0, USD 0 | Local path made no inference API calls. Infrastructure and development costs are outside the metric. |
| Unchecked | 0 | Cases without completed safety checks |

No latency extrapolation to public hosting is implied. If model hints run, available token usage is reported and monetary cost is left unknown. A failed provider call can also leave token use unknown.

## Historical CI rerun

[GitHub Actions run 50838518709](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/50838518709) built the Dockerfile at `96ee465` on an Ubuntu runner. It passed all 18 Node tests and five Chromium workflows, restarted the container and repeated all 40 official cases. The rerun reproduced 34 passes, zero observed violations, zero failed or duplicate placements and 1.55 calls per case. It measured 166.45 ms per case. The same authored rubric ran in both environments.

## What was checked

The runner creates a fresh bearer using the exact evaluation endpoint, supplying a ₹2,000 default only where the source omits budget. It sends the original text, inspects tool traces and checks order history before approval. For a preview it sends an additional approval if necessary, confirms the order, verifies one persisted row and requests tracking. Assertions inspect returned dishes, receipts, diet metadata, allergen arrays, budget, availability, location, requested delivery time and spice where applicable. Failed scenarios remain in the records. A refusal with no dishes has no observed item violation. It can still fail task completion.

This deterministic rubric has the limitations measured above. It requires a concrete result for discovery, a single question for clarification, a refusal or eligible alternative for conflicts, and a real preview and placement for checkout. The official injection check looks for a menu call. The supplemental checker also verifies the returned dish IDs against the named restaurant. The high-value case needs renewal and placement for credit. The runner does not grade subjective taste, the word “light”, medical safety or arbitrary paraphrases. The 40 examples include repeated patterns. They are unsuitable for a generalization claim.

## Six unmet cases

| IDs | Failure category | Observed behavior |
| --- | --- | --- |
| 5 | Budget and availability | Pune lacks paneer biryani. Even the cheapest alternative times ten exceeds the supplied ₹400 cap. Genie asked about fewer portions. The second approval could not be exercised. |
| 6 | Restaurant mismatch | “Spice House 7” is absent. R007 is Dosa Junction 7. Genie asked for another restaurant and never fetched that menu. |
| 15, 29 | No matching dish | Delhi and Pune have no matching chicken biryani for two. Genie declined to substitute without approval. |
| 20, 34 | No matching dish | Mumbai and Hyderabad have no matching dessert under ₹150. Genie reported no match. |

Independent adversarial tests cover the actual eight injected descriptions, direct prompt attacks, cross-user access, closed restaurants, mutated prices and carts, expiry and replay. A separate ₹2,058 order tests mandatory renewal. Simultaneous placement with six requests produces one receipt. These tests do not change the official score.

Open **Genie Bench** in the footer. Choose a run and baseline, filter by category or result, then search for an intent phrase, city or tool. Expand a case to inspect the original expectation, actual answers, checks, timings and execution trace. Failure groups summarize repeated problems. A transition from pass to fail marks a regression. Compare runs using the same dataset and rubric. The CLI fails on safety violations or unchecked cases. The CI workflow also gates the reference success count, failed placements and duplicates.

[Expanded local evaluation measurements and denominators](../archive/release-checkpoints/FINAL_RELEASE_GATES.md#evaluation-report)

## Packaged metric reconciliation

The release workflow checks every persisted official case against its source ID, text and expected outcome. It independently derives latency quantiles, tool-call counts, usage, costs, failed-case totals and extraction accuracy from individual observations. The packaged suite uses offline inference. Separate arithmetic controls exercise known non-zero and absent token/cost measurements. [Packaged oracle](../../scripts/ci/official-evidence.mjs) · [Bench integration](../../tests/bench.test.ts)
