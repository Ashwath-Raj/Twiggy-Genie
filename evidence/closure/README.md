# Acceptance evidence for PR 6

The [ledger](../../docs/quality/SPECIFICATION_LEDGER.md) records 589 verified requirements, 17 verification gaps, one partial implementation, five external qualifications and seven exclusions. The earlier [decisions](../final/decisions.json) describe the starting candidate. This update changes two classifications. A release bundle is a local simulator.

## Reproducible decisions

* **0-003** passed at e0e91fd8278d3e947f868560847d8bf7189315a3. Start an isolated loopback server on a fresh file database. With BASE_URL and DB_PATH pointing to it, run `python3 tests/synthetic-shopper.py` with the installed Ollama Gemma 4 E2B model. The [assistant](assistant.txt) chose among allowed tools at each step. A separate process checked the displayed preview against storage before returning one synthetic approval. The model never saw credentials. One receipt matched the ₹272 cart. This qualifies the tested independent MCP assistant only.
* **14-729** passed at d98ef40e5f6e394b3adfe3f379fd4aa25047f209. Set BUILD_REVISION to that checkout SHA and run `REVERSE=1 node tests/local-prompts.mjs` and `REVERSE=0 node tests/local-prompts.mjs`. [Promotion and rollback](promote.txt) and [denial](reverse.txt) used different prompts, the same installed model and six paired search cases plus one deterministic planning control. The second execution scored 5 versus 2. A [prior execution](refuse.txt) at e0e91fd8278d3e947f868560847d8bf7189315a3 scored 5 versus 4. These measurements vary. Zero local provider fees exclude electricity and compute.

## Remaining evidence boundaries

The [starting review](initial.md) reproduced an obsolete snapshot resurrecting a deleted preference and a nested schema retaining unknown properties. The restore and schema changes have regression tests in [backup](../../tests/backup.test.ts) and [acceptance](../../tests/acceptance.test.ts). The [release instructions](../../docs/operations/RELEASE.md) explain the separately retained erasure journal.

| IDs | Verified scope and remaining limitation |
|---|---|
| 1-014 | Operator investigation joins owner, session, requests, tasks, policy and workflow steps. A shopper workflow has no automatic Twin counterpart. |
| 5-202, 6-339 | Disconnect and shutdown cancellation propagate to model and MCP calls. Full nested worker interruption, deadlines and billed reconciliation remain unqualified. |
| 5-250 | Nested tool schemas reject extra fields. Exhaustive agent decision validation remains open. |
| 8-427, 9-516 | Restore reconciles erasures against a current journal. Legacy snapshots, simultaneous storage loss, other retained histories and every export sink lack comprehensive evidence. |
| 9-467 | Equivalent restaurant reads share a repeat signature. Arbitrary cross-specialist loops remain unproved. |
| 9-557, 9-558, 9-562 | CI evaluates source changes. Packaged startup checks preflight. Out-of-band re-evaluation and independent attestation of every launch remain open. |
| 13-684, 14-728, 18-814 | Measured local model samples include invocation metadata. One runtime cannot qualify a second provider, true provider failover or billing. |
| 16-759, 18-806 | Selected browser states and technology contracts have tests. No universal state or substitution matrix. |
| C-01 | Selected Hindi, Hinglish and English edits do not establish arbitrary workflow changes across all scripts and interruptions. |
| C-05 | [Recovery reader](effects.py) checks owner and receipt state, integrity and domain changes before and after retries. Independent value expectations remain incomplete. |
| 20-836 | Local installation and simulated transactions are distinct from independently reachable deployment. |
| 9-550, 18-820, C-08, C-09, C-10 | Production cases, managed hosting, physical devices, human accessibility and authoritative kitchen evidence remain external. |

[Catalogue checks](catalogue.txt) use the original data. The six failures remain visible. Run `python3 evidence/closure/diagnose.py` from the checkout. No fixture or safety threshold was changed.

## Independent verification

[SkyDive’s follow-up on fb4f915](review-fb4f915.md) reproduced both repairs, the local assistant and the paired prompt comparisons. It also found a file-permission defect. The updated journal uses exclusive owner-only creation, rejects non-regular files and hard links, and restricts existing permissions on attachment. The backup regression checks the file mode. Operator summaries omit foreign identity and result steps. The office-order explanation distinguishes alternatives from matching items. The restart tests close health probe connections before deliberate process termination.

[SkyDive’s review of 8cf3583](review-8cf3583.md) verified owner-only journal permissions and the legacy permission repair. A separate [live local function test](ungrounded-8cf3583.txt) found a model inventing price, timing and spice constraints. Search now sources those limits from parsed shopper statements and prior choices only. Run `node tests/local-grounding.mjs` against the installed local model to check the boundary. The model may still suggest poor dish and cuisine terms. Run `node tests/interruptions.mjs` to check cancellation during provider, tool, retry and shutdown activity.

[Independent review of cde2da1](review-cde2da1.md) verified the constraint guard and found that “under 400 rupees each” became a total cap. The declaration parser now separates currency-suffixed item limits before parsing a second overall budget. The structured constraint test checks five currency spellings alongside a delivery deadline, spice choice and separate total. The assistant can still narrow a vague search to a model-suggested dish or cuisine.
