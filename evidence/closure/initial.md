# Initial independent SkyDive review

**Reviewed source:** 9e1481e62a25bf9c66a2a91bc3148a6083800564. **Decision:** withhold full local product acceptance. This is a delegated Codex review of the original PR #6 candidate. The original archive remained read-only. All new fixtures, generated state and tests ran outside the primary checkout.

| Requirement | Independent decision and basis |
|---|---|
| 0-003 | Partial. Inspector/SDK commerce evidence covers those clients. The archive lacks a complete personalized planning journey using an independently operated compatible assistant. |
| 1-014 | Keep open. Existing correlation evidence connects requests, tools and account context. It does not include one scoped operator investigation joining the experimental arm, Twin event, memory and receipt, with negative controls for an unrelated account. |
| 5-202 | Keep open. Control enforces repeated calls, deadlines and a pre-call price bound. Such a bound does not measure emitted usage or cancellation of already running nested specialists. |
| 5-250 | Reproduced schema weakness. On the real production search output schema a synthetic valid restaurant with an additional nested property was accepted and the property retained. No downstream unsafe operation was observed. Output validators for other entries also use loose objects. SDK error-envelope tests and one positive Inspector call per tool do not establish closed nested shapes. |
| 6-339 | Keep open. Controlled read failures and agent journals cover useful cases. In-flight cancellation, worker shutdown and cleanup across every supported specialist need independent observable effects. |
| 8-427 | Reproduced lost erasure. Two accounts each had one explicit spice preference. After creating an encrypted backup, erasing account A left live counts 0/1. Restoring the older archive yielded 1/1, reviving the erased preference. Existing backup.test.ts verifies a backup taken after erasure. Peer retention was a positive control. |
| 9-467 | Keep open. runtime/limits.ts includes the literal tool name in the repeat signature. It normalizes search arguments and validates topological order, but identical semantics reached through different tools do not share a repeat key. No evidence classifies such a loop while preserving valid discovery-to-cart navigation. |
| 9-516 | Keep open. Present canaries and structured trace redaction support the tested sinks. Arbitrary legacy evidence and each allowed download/export path still need independently checked synthetic sentinels. |
| 9-557 | Keep open. Prompt bytes contribute to version fingerprints and source changes trigger CI. A fingerprint alone does not execute evaluation on an out-of-band prompt change. |
| 9-558 | Keep open. Model identity contributes to a fingerprint. Runtime provider, model identity and parameter changes need automatic recorded re-evaluation and stale-evidence denial. |
| 9-562 | Source-level gap. Archive has preflight in scripts/ci/release.sh. Dockerfile and Compose do not enforce equivalent release evidence directly on production startup. The verified package pathway remains valid. |
| 13-684 | Keep open. Loopback and deterministic traces do not verify actual per-invocation usage, cost availability and account/session linkage for the locally available model. |
| 14-728 | Keep open. Installed Ollama lists multiple model identities. This is a single runtime and does not by itself supply a genuine two-provider comparison. |
| 14-729 | Keep open. Distinct prompt fingerprints exist. The recorded paired local arms do not prove the same genuine model was run on both sets of actual prompt bytes and matched samples. |
| 16-759 | Keep open. Documented browser probes target particular transitions. The recorded states.txt covers the shopper’s main tasks and restart cases, not a per-screen loading, empty, retry and success matrix for secondary views. |
| 18-806 | Keep open. There are real transport, recovery and SQLite contracts. The architecture documentation alone does not verify interchangeable persistence, retrieval and speech contracts. An unsupported alternate should be recorded as unavailable. |
| 18-814 | Keep open. Loopback provider fault injection is an adapter test. A live runtime advertises tool-capable models, but a paired live multi-turn tool/result path with failure/fallback has not been shown by this review. |
| 20-836 | Partial. Supported core ordering has executable local evidence. Reproduced defects and absent cross-product acceptance block full approval. Hosted qualification remains separately deferred. |
| C-01 | Keep open. Supported Hindi/Hinglish and English pending-task correction plus policy checks do not establish safe edits at every requested supported node type, interruption point and concurrent boundary. |
| C-05 | Keep open. tests/crash-matrix.mjs compares the effect digest of a completed retry and a restart. Both can agree if the first run omitted or mispopulated a secondary effect. Add operation-specific first-run expectations for values and ownership. Prior 216-case evidence is genuine bounded coverage. |

## Reproduction

Use the disposable work/ directory adjacent to this report. Its node_modules link points at the existing checkout dependencies. Source rows were matched against docs/product/FEATURES.md, docs/quality/SPECIFICATION_LEDGER.md and evidence/final/decisions.json. Evidence marked historical in this report was inspected without inheriting historical approval.

- Run `DB_PATH="$d/live.sqlite" PROBE_DIR="$d" node restore-probe.mjs` with a fresh directory d. See restore.log. Two initial invalid fixture values were rejected by normal validation before the successful run using the valid numeric spice value.
- Import coreOutput from server/mcp-output.ts and run search_restaurants.safeParse on an ordinary search result with one restaurant containing id R001, name Fixture, is_open true and additional field unlistedFixtureField 42. The other fields were dishes [], count 1 and excluded []. Observed acceptance and preservation are in schema.log. This probe exercises the actual production schema, not an end-to-end SDK call.
- Local GET /api/tags on 127.0.0.1:11434 returned gemma4:e2b-it-q4_K_M and other model IDs. No paid provider inference was performed.
- Node 24.21.0 targeted run used `env -u OPENAI_API_KEY -u GENIE_SECONDARY_API_KEY DISCOVERY_MODELS=/home/ashwathraj/twiggy-wave2-review/var/discovery-model node --test --test-concurrency=1 tests/{specification-closure,provider-contract,bench-inspection,control}.test.ts`. Raw outputs are in targeted.log.

No public deployment or source edit was made. The two reproduced defects, bounded earlier test coverage, and unresolved external qualifications have different evidence strength. CI and the complete 216-case restart inventory were not rerun for this initial review.

**Fresh suite result:** 16 tests passed, 0 failed, 0 skipped. The positive baseline includes complete Bench evidence capture, real agent/MCP policy event separation, selection of safe read plans, gated promotion and rollback, provider transport faults, and the six specification-closure checks. These tests passed alongside the two separately observed defects.
