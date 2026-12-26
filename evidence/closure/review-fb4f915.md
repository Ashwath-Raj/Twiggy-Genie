# Independent acceptance decision

**Source** fb4f915bc2a86cf7b7388e5101d73b88d1cbbc6a. Read-only archive final-review, disposable final-work, existing local dependencies, Node 24.21.0. **Decision** Approve the two specific original fixes, the tested assistant journey and the genuine paired prompt comparison. Full local product and deployment approval remain withheld.

## Confirmed findings

- The original erasure probe now leaves live and restored counts A/B at 0/1. Restaurant search accepts a complete catalogue-derived result while rejecting the identical result with the undeclared nested field. The older minimal valid fixture is no longer a positive control because required fields were added. The rerun used the fully populated new contract.
- **New privacy finding**. Under the host default umask, a newly initialized erasure journal is mode 0644 while the archive/key are mode 0600. Across a traversable deployment directory this exposes account references and erasure records to other local users. The synthetic directory was itself mode 0700. This finding concerns file permissions and does not establish actual unauthorized access. Source is server/persistence/erasures.ts, where DatabaseSync creates the file using default permissions.
- Fourteen fresh acceptance, backup and provider tests passed, with zero failures or skips. The genuine local assistant used six model-selected MCP calls. A separate synthetic shopper verified the persisted cart and plan, issued one approval, and independently checked a single ₹272 receipt and cleared cart.
- Paired prompt comparison actually invoked Gemma 4 E2B for both arms, under the same model and dataset, with distinct prompt contents. Forward comparison scored 5 vs 4 with zero violations and promotion refused. The multi-provider requirement is independent of this result.

## Decisions for the twenty original requirements

| ID | Exact decision |
|---|---|
| 0-003 | Accept for this independently run local MCP assistant and synthetic commerce journey. Compatibility with other clients requires separate evidence. |
| 1-014 | Open. Positive operator investigation and foreign-workflow negative control passed. No complete correlated workflow including Twin and experiment observations. |
| 5-202 | Open. Budget and cancellation controls exist. No independently qualified nested specialist shutdown matrix or reconciled provider charges. |
| 5-250 | Open overall. Original nested output defect fixed. Exhaustive invalid specialist decisions and malformed results on every real transport remain unverified. |
| 6-339 | Open. Adapter fault and recovery tests passed. All in-flight worker interruptions and cleanup effects unverified. |
| 8-427 | Open overall. Pre-deletion snapshot honored later erasure and preserved unrelated data. Protect sidecar permissions. Qualification excludes rollback/loss of both current journal and database. |
| 9-467 | Open. Equivalent menu reads and cyclic handoffs tested. Cross-specialist semantic loops and legitimate similar transitions lack full qualification. |
| 9-516 | Open. Structured private-input test passed. Additional journal permission finding and incomplete coverage of legacy and export sinks. |
| 9-557 | Open. Startup tests reject changed configuration evidence. Out-of-band prompt mutation triggering evaluation remains unqualified. |
| 9-558 | Open. Same limitation for out-of-band changes of model, provider and parameters. |
| 9-562 | Open. Direct production startup now invokes verifyRelease outside evaluation-only mode. No complete independent binding of every launch to image, security and external eligibility. An immutable package can reuse its historical qualification timestamp. |
| 13-684 | Open. Real local assistant returned time, model and token counts; assistant printed unknown cost. Every actual product invocation still lacks demonstrated end-to-end correlation. |
| 14-728 | Open. Multiple prompts on one model/runtime provide no independent second provider. |
| 14-729 | Accept local same-model, same-dataset comparison of distinct prompts. No remote provider qualification. |
| 16-759 | Open. Complete per-secondary-view state matrix absent. |
| 18-806 | Open. Specific adapter and SQLite contracts exercised; full alternate persistence/vector/speech substitutions unqualified. |
| 18-814 | Open. Genuine tool selection through an external local test client and production fault-handling tests passed. Full genuine production provider failover remains unverified. |
| C-01 | Open. Selected Hindi/Hinglish pending-draft edits, ownership and consent tested. Complete supported correction/interruption/session matrix absent. |
| C-05 | Open. Independent effect reader checks several expected domain values and ownership. No independently rerun complete per-route first-effect matrix in this review. |
| 20-836 | Partial. Exact tested local controls and assistant pass. Outstanding requirements and independent deployment verification block completion. |

## Reproduction and limits

Run from final-work. Use a fresh temporary directory d for the two-account encrypted restore, DB_PATH="$d/live.sqlite" PROBE_DIR="$d" node restore-probe.mjs. Use stat -c '%a %F' "$d"/*.erasures "$d"/archive "$d"/private.key to reproduce journal permissions. No account identifiers or journal contents are included in this report.

Run node final-schema-probe.mjs for the positive and negative search payloads. Run env -u OPENAI_API_KEY -u GENIE_SECONDARY_API_KEY node --test --test-concurrency=1 tests/{acceptance,backup,provider-contract}.test.ts for the 14 tests. Logs are final-restore.log, final-schema.log and final-targeted.log beside this report.

Unset remote provider credentials. Export BUILD_REVISION equal to the source SHA, PORT=39863, HOST=127.0.0.1, BASE_URL=http://127.0.0.1:39863, DB_PATH to a fresh SQLite path, and DISCOVERY_MODELS=/home/ashwathraj/twiggy-wave2-review/var/discovery-model. Start node server/main.ts, then run python3 tests/synthetic-shopper.py. Run REVERSE=0 node tests/local-prompts.mjs and REVERSE=1 node tests/local-prompts.mjs. The already installed model was contacted only on loopback. Prior logs were not counted as fresh executions. This source review does not independently qualify a CI image, hosted service, physical device, or third-party human approval.

Fresh reverse run also passed. Baseline 3, candidate 5, zero violations in either arm, promotion and rollback both succeeded.
