# Independent SkyDive source review

**Exact SHA** `cde2da16bddefeb04365a5fce353e9eeece49e5f`. **Scoped approval** for rejecting invented numeric/spice limits, the tested independent assistant and paired prompt comparison, and the verified erasure, schema and identity controls. **Full product and deployment approval withheld.** Review used a fresh writable copy of the immutable input with local dependencies. All provider addresses used for this review were loopback. Records below distinguish current executions from historical comparisons.

## Independent findings

- A genuine Gemma 4 E2B function call for “paneer please” proposed ₹1,000, 60 minutes and mild spice. For “dosa chahiye” it proposed ₹100, 30 minutes and mild spice. The effective interpreter never applied corresponding numeric/spice limits on three neutral English and Hinglish requests. A separate contract test exercised both adapter APIs, explicitly injected incorrect numeric/spice fields and recovered after provider failures. Saved ₹300, vegetarian and peanut constraints stayed intact.
- **Retained discovery limitation.** On “suggest something tasty” the real interpreter set dish query “curry” and cuisine “Indian”. These retrieval filters have no explicit user provenance. This is not an observed unauthorized order or added dietary constraint.
- **Separate parsing defect.** “find mild dosa in 25 minutes under 400 rupees each” yielded totalBudget=400, perItemPrice=null and no max_price filter. ETA 25 and mild were correct. The identical independent probe on the preceding 8cf3583 produced the same result, establishing that the numeric safety fix did not introduce the defect. A positive control with prior ₹320/22 minutes/hot preserved all three prior limits.
- Four live loopback interruption tests passed for in-flight model work, tool work, retry after failure and shutdown. Each request finalized as interrupted, with no late mutation/retry. These selected cases do not cover all specialist worker transitions.
- The two-account encrypted restore probe retained only the peer’s fact from an old backup after erasure. Journal/backup/key each had mode 0600 under umask 022. The existing-journal test observed 0644 repaired to 0600 after an explicit scalar preference replacement. Restoring prevented the obsolete preference from returning. Current representative search output passed; one undeclared nested field was rejected. The peer operator could not inspect the owner’s identity/result or session tag, and the owner retained those stages.
- Fourteen focused acceptance, backup and provider tests passed. The expanded independent two-operator test passed. The separate local assistant used six genuine model tool choices and an independently approved ₹272 preview, creating one matching simulated receipt and clearing the cart. The two emitters of model charges, configured fixture pricing and local inference, have different semantics. Unknown cost remained null in genuine function output.

## All twenty decisions

| ID | Independent disposition |
|---|---|
| 0-003 | Approve for the tested local MCP assistant journey. Coverage includes personalized discovery, a saved plan, independent shopper approval, one receipt and owner isolation. |
| 1-014 | Open. Operator investigations and redacted peer operational steps qualified. Twin and experiment correlation across the full journey unqualified. |
| 5-202 | Open. Tested cancellations and selected budgets work. Complete nested worker/billing accounting unqualified. |
| 5-250 | Open overall. Original malformed nested field is rejected and numeric/spice hallucinations ignored. Other model-generated discovery fields can still narrow results without user provenance. |
| 6-339 | Open. Model/tool/retry/shutdown interruption tests passed. Full specialist fault and first-effect matrix unverified. |
| 8-427 | Open overall. Old-snapshot erasure and journal permissions qualified under tested conditions. Current independent journal availability and integrity remain prerequisites. |
| 9-467 | Open. Equivalent menu reads and cycle detection passed. Arbitrary loops across specialists remain unqualified. |
| 9-516 | Open. Peer redaction and selected secret rejection passed. All legacy/export sinks unverified. |
| 9-557 | Open. Five configuration perturbations and rollback were tested. Fingerprint drift does not establish automatic out-of-band evaluation. |
| 9-558 | Open. Same qualification boundary for runtime provider/model/parameter changes. |
| 9-562 | Open. Local preflight rules exist. Independent image-specific and hosted release authorization remain unqualified. |
| 13-684 | Open. Real local function invocations yielded usage and timing. Every product call, correlation and measurable cost across providers unqualified. |
| 14-728 | Open. One model runtime does not qualify two independent providers. |
| 14-729 | Approve the tested same-model, same-dataset comparison of distinct prompts. |
| 16-759 | Open. No complete secondary UI state/assistive-technology matrix. |
| 18-806 | Open. Selected adapters and storage functions verified. No comprehensive substitution qualification. |
| 18-814 | Open. Real local tool selection and two adapter fault fixtures passed. Genuine remote provider failover outside scope. |
| C-01 | Open. Scoped Hinglish/Hindi edits passed. Per-item wording can be interpreted as total budget; broader interruption/language matrix unqualified. |
| C-05 | Open. Selected receipt and retry behavior qualified. This candidate review did not cover first-run secondary effects for every business mutation. |
| 20-836 | Partial. Open local requirements and external qualification preclude product-wide approval. |

## Reproduction

From end-reviewer-work with existing local dependencies and remote provider keys unset, use fresh, private temporary paths:

```sh
node tests/local-grounding.mjs
node end-reviewer-controls.mjs
node tests/interruptions.mjs
node --test --test-concurrency=1 tests/{acceptance,backup,provider-contract}.test.ts
node --test --test-name-pattern='operator investigation' tests/independent-detail.test.ts
d=$(mktemp -d)
(umask 022; DB_PATH="$d/live.sqlite" PROBE_DIR="$d" node restore-probe.mjs)
stat -c '%a %F' "$d"/*.erasures "$d"/archive "$d"/private.key
d=$(mktemp -d)
DB_PATH="$d/live.sqlite" PROBE_DIR="$d" node scalar-probe.mjs
node final-schema-probe.mjs
```

For the assistant and prompt runs set BUILD_REVISION to the exact SHA, HOST=127.0.0.1, PORT=39867, BASE_URL=http://127.0.0.1:39867, DB_PATH to a fresh path, and DISCOVERY_MODELS=/home/ashwathraj/twiggy-wave2-review/var/discovery-model. Start node server/main.ts, then run python3 tests/synthetic-shopper.py, REVERSE=0 node tests/local-prompts.mjs and REVERSE=1 node tests/local-prompts.mjs. The disposable server is stopped on exit. The evidence files next to this report use the end-reviewer- prefix. No physical device, paid inference, external host, or independently reinstalled release image is included in this scope.

Prompt trial scored 5 vs 5, violations 0 and 0. PASS genuine local paired prompt comparison, promotion, rollback.

Reverse trial scored 4 vs 5, violations 0 and 0. PASS genuine local paired prompt comparison, promotion, rollback.
