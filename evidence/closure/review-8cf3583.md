# SkyDive independent source acceptance

**Exact candidate** `8cf35836cab1a915732dd5bca44c8eb5322f0eb2`. **Scoped approval** for the independently tested local assistant journey, prompt experiment, two-account memory erasure, journal permissions, nested payload validation and workflow detail redaction described below. **Full product and managed deployment approval are withheld.**

The original read-only archive latest-review was left intact. Testing used a fresh writable sibling latest-work and a symbolic link to existing dependencies. All accounts and approvals were synthetic. Prior review verdicts were kept separate.

## Independent observations

- With umask 022, journal, backup and key each measured 0600. After erasing A, live A/B fact counts were 0/1; restoring the older snapshot returned only B’s fact. A separate check widened a synthetic existing journal to 0644, then replaced A’s explicit price range through the production API function. The next attachment repaired the mode to 0600. Restoring the old snapshot removed the superseded value while preserving B’s unrelated preference. The new range postdated the snapshot; restore correctly did not invent it.
- Catalogue-derived restaurant output passed the current search schema. Adding the single undeclared nested field caused rejection. The earlier abbreviated fixture lacks required current properties and would be an invalid positive control.
- An owner/operator and separate peer/operator requested the same workflow. The owner saw the identity and result stages; the peer saw operational steps with neither stage and no owner's session tag. Peer investigation returned 404. These are live API assertions, including positive controls.
- Fourteen acceptance/backup/provider tests passed. The extra two-account expanded API test passed. The genuine local assistant used preferences, search, planning, cart, preview and placement through MCP. A separate simulated shopper authorized the preview. SQLite confirmed a single matching ₹272 receipt, owner isolation and an empty cart after checkout.

## Dispositions

| ID | Decision for this SHA |
|---|---|
| 0-003 | Approved for the tested independent local assistant, personalized discovery and planning, separate consent and persisted receipt. Other assistants need their own qualification. |
| 1-014 | Open. HTTP ownership and event redaction passed. Complete Twin and experiment correlation to each shopper event remains unqualified. |
| 5-202 | Open. Limits and locally exercised provider paths exist. Nested shutdown coverage and external billed usage remain incomplete. |
| 5-250 | Open overall. Confirmed original nested schema defect fixed. The complete specialist/transport negative-output matrix is unqualified. |
| 6-339 | Open. Fault and recovery tests passed. All in-flight worker cancellations and their downstream effects remain unqualified. |
| 8-427 | Open overall. Both earlier reproduced issues are fixed. Current-journal erasure, replacement and unrelated-account retention passed. Simultaneous loss/rollback of the database and independent erasure journal falls outside this design. |
| 9-467 | Open. Equivalent restaurant reads and cyclic handoffs passed; all cross-specialist semantic loops unqualified. |
| 9-516 | Open. Structured canary rejection and peer detail redaction passed; comprehensive qualification of legacy stores and exports remains open. |
| 9-557 | Open. Configuration mismatch can deny release. Automatic out-of-band prompt re-evaluation unqualified. |
| 9-558 | Open. Equivalent limitation for model identity, provider and parameters. |
| 9-562 | Open. Source has a production launch preflight and CI packaging checks. Verification of image identity and required independent deployment evidence for every launch remains incomplete. |
| 13-684 | Open. Actual local invocation timing, model and usage observed. Complete product-level correlation, fallback and usage across providers unqualified. |
| 14-728 | Open. One genuine model runtime does not establish two providers or provider failover. |
| 14-729 | Approved for the locally measured, same-model paired comparison of distinct prompts. |
| 16-759 | Open. No complete secondary screen state and accessibility matrix. |
| 18-806 | Open. Selected real adapter and persistence contracts tested. Comprehensive alternate implementations unqualified. |
| 18-814 | Open. Local client made real tool calls; production adapter fault tests passed. Genuine production provider failover unqualified. |
| C-01 | Open. Hindi/Hinglish interrupted pending-draft editing passed within the tested boundaries. Wider node/language/interrupt matrix unqualified. |
| C-05 | Open. Committed test reader checks ownership and domain-specific values. This review does not qualify exact first-effect values for every mutation or rerun the entire crash matrix. |
| 20-836 | Partial. Local behavior is operational within the tested scope; open product requirements and independent public deployment verification remain. |

## Reproduction

From latest-work under Node 24.21.0, run the following with temporary directories and no remote inference credentials. All DB fixtures and keys stay outside this report.

```sh
d=$(mktemp -d)
(umask 022; DB_PATH="$d/live.sqlite" PROBE_DIR="$d" node restore-probe.mjs)
stat -c '%a %F' "$d"/*.erasures "$d"/archive "$d"/private.key
d=$(mktemp -d)
DB_PATH="$d/live.sqlite" PROBE_DIR="$d" node scalar-probe.mjs
node final-schema-probe.mjs
node --test --test-concurrency=1 tests/{acceptance,backup,provider-contract}.test.ts
node --test --test-name-pattern='operator investigation' tests/independent-detail.test.ts
node --test tests/twin-effect-recovery.test.ts
```

The supplemental test duplicates the repository’s two-operator acceptance fixture in scratch and explicitly checks owner and peer stage names. For genuine inference set BUILD_REVISION to the reviewed SHA, DISCOVERY_MODELS to the existing local model directory, HOST=127.0.0.1, PORT=39865, BASE_URL=http://127.0.0.1:39865 and DB_PATH to a new temporary SQLite path. Start node server/main.ts, run python3 tests/synthetic-shopper.py, then REVERSE=0 and REVERSE=1 node tests/local-prompts.mjs. Ollama ran locally. Hardware accessibility, managed hosting, remote provider billing and the exact CI image were outside this independent source review. No evidence from another SHA is counted as a new execution.
Forward paired model run scored 5 vs 3, violations 0 and 0. PASS unsafe or regressing promotion refused.
Reverse paired model run scored 4 vs 4, violations 0 and 0. PASS unsafe or regressing promotion refused.

All three Digital Twin tests passed, including natural server SIGKILL after committed SQLite effects and subsequent rehydration. The fresh focused suite, expanded independent operator test and Twin suite together executed 18 passing tests. The two exact prompt runs both refused promotion; a positive promotion/rollback was not observed in these runs. See latest-targeted.log, latest-detail.log, latest-restore.log, latest-correction.log, latest-schema.log, latest-twin.log, latest-assistant.log and the two latest-prompt logs.
