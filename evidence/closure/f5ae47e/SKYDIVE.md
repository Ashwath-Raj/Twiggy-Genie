# SkyDive independent acceptance review

Exact source **f5ae47e40963f56329eaca4cf83d0e9918fff4bc**. Approve the tested price-scope fix, numeric/spice grounding, independent assistant journey and genuine local prompt comparison. **Full product and public deployment approval are withheld.** An independent delegated Codex session executed synthetic tests in release-reviewer-work, a fresh copy of the read-only input.

## Independent price and account checks

| Shopper request | Measured per-item / overall amounts |
|---|---|
| Find mild dosa in 25 minutes under 400 rupees each | 400 / unspecified. Search price 400, ETA 25, mild. |
| Same request followed by “total budget 650” | 400 / 650. Search price, ETA and spice unchanged. |
| Find dosa with a total budget of 650 rupees | Unspecified / 650. No per-item search price. |
| Find dosa, with ₹320/22 minutes/hot from earlier filters | No new price declaration. All three earlier filters survived. |

A separate two-account HTTP test verified persistent effects. On POST /api/chat the first account retained its ₹900 whole-order ceiling for the item-only query. The second account’s ceiling changed to ₹650 for the mixed query. Both returned HTTP 200. SQLite had zero cart rows and zero receipts for each account. The structured-constraint suite additionally tests five currency spellings.

## Other measured behavior

Raw local Gemma function output proposed ₹100, 30 minutes and mild for neutral paneer/dosa queries. Three neutral interpreter queries produced none of those numerical/spice limits. For “suggest something tasty” the model offered biryani and Indian cuisine. Choosing a food on an open-ended request is a discretionary suggestion. It establishes neither an explicit preference nor strong relevance.

Four live loopback interruption cases for model work, tool work, retry and shutdown each completed interrupted with no later mutation or retry. Restoring an encrypted backup after memory erasure returned A/B fact counts 0/1. Under umask 022 the erasure journal, key and archive measured 0600. A previously 0644 journal was repaired to 0600 at the next attachment. Restoring after a price-range replacement suppressed the obsolete value and retained the peer’s value. Nested search validation accepted a complete restaurant and rejected the same record with an unknown field. Two-operator API assertions verified owner-only identity/result stages, a 404 for peer investigation and a sanitized peer operational trace.

The genuine independent assistant selected six MCP operations, including personalized discovery and planning. A separate synthetic shopper authorized the ₹272 preview. SQLite contained one matching receipt for the correct account, a saved plan and an empty cart.

## Twenty requirement decisions

| ID | Decision for this source |
|---|---|
| 0-003 | Approve for the exercised local independent assistant, saved plan and confirmed checkout. Other clients require their own evidence. |
| 1-014 | Open. Owner/peer trace controls passed. Full operator investigation across shopper, experiment and Twin unqualified. |
| 5-202 | Open. Selected caps and cancellations work. All nested worker limits and provider billing unqualified. |
| 5-250 | Open overall. Original nested schema and numerical grounding defects qualified. Exhaustive agent-output validation unverified. |
| 6-339 | Open. Four interruption cases passed. Full worker and downstream fault matrix unqualified. |
| 8-427 | Open overall. Erasure, peer preservation and private journal permissions passed. Simultaneous loss/rollback of the independent current journal is outside the guarantee. |
| 9-467 | Open. Equivalent reads and cyclic handoffs tested. Arbitrary cross-specialist loops unqualified. |
| 9-516 | Open. Selected ingestion and peer detail redaction verified. All legacy stores and export surfaces unqualified. |
| 9-557 | Open. Fingerprint drift can invalidate evidence. Out-of-band prompt re-evaluation remains unqualified. |
| 9-558 | Open. Same limitation for out-of-band model/provider changes. |
| 9-562 | Open. Local package/startup gates exist. Independent attestation of every direct launch and hosted environment unqualified. |
| 13-684 | Open. Genuine local usage, timing and unknown cost observed. All product calls, retries and provider bills unqualified. |
| 14-728 | Open. Only one genuine provider runtime exercised. |
| 14-729 | Approve compared distinct prompts on the same model and paired dataset; measured runs below. |
| 16-759 | Open. A complete secondary-screen state and accessibility matrix remains outstanding. |
| 18-806 | Open. Selected adapter and storage contracts passed. Remaining substitutions unqualified. |
| 18-814 | Open. Genuine local tool calling plus controlled provider fault handling passed. Genuine provider failover unqualified. |
| C-01 | Open overall. Earlier per-item wording defect fixed, including separate whole-order policy. Broader language/node/interrupt combinations remain unqualified. |
| C-05 | Open. Selected receipt and interruption behavior qualified. First-effect values for the complete mutation inventory were not independently verified here. |
| 20-836 | Partial. Supported local shopper journey is operational. Remaining local requirements and external qualifications block full approval. |

## Reproduction

Run in release-reviewer-work under Node 24.21.0, with remote provider keys unset and the installed dependencies symlinked. All temporary databases and keys remain private.

```sh
node release-reviewer-controls.mjs
node release-reviewer-chat.mjs
node tests/local-grounding.mjs
node tests/interruptions.mjs
node --test --test-concurrency=1 tests/{acceptance,backup,provider-contract,specification-closure}.test.ts
node --test --test-name-pattern='operator investigation' tests/independent-detail.test.ts
d=$(mktemp -d)
(umask 022; DB_PATH="$d/live.sqlite" PROBE_DIR="$d" node restore-probe.mjs)
stat -c '%a %F' "$d"/*.erasures "$d"/archive "$d"/private.key
d=$(mktemp -d)
DB_PATH="$d/live.sqlite" PROBE_DIR="$d" node scalar-probe.mjs
node final-schema-probe.mjs
```

For the independent model workflows set BUILD_REVISION to the exact source SHA, HOST=127.0.0.1, PORT=39871, BASE_URL=http://127.0.0.1:39871, DB_PATH to a fresh file and DISCOVERY_MODELS=/home/ashwathraj/twiggy-wave2-review/var/discovery-model. Start node server/main.ts. Run python3 tests/synthetic-shopper.py, REVERSE=0 node tests/local-prompts.mjs, and REVERSE=1 node tests/local-prompts.mjs. Logs beside this report begin with release-reviewer-. No paid calls, external deployments, physical devices or independent reinstallation of a CI image were performed.

The four source suites passed 20/20 tests, 0 skipped. The expanded two-operator test passed 1/1. Both independent chat budget scenarios and four additional interpreter controls passed.

Prompt trial: baseline 5, candidate 5, observed violations 0 / 0. PASS genuine local paired prompt comparison, promotion, rollback.

Reverse trial: baseline 5, candidate 5, observed violations 0 / 0. PASS genuine local paired prompt comparison, promotion, rollback.
