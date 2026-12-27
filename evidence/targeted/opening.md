# Independent SkyDive opening review

**Source:** e19066f99c741abc481ada7fccd1177992962592. The archive SHA-256 was cf93f40aea4a807153a99a8955ecbf84442e5d05645c9c2235541bcdf70c1941. The embedded Git archive revision matched. Reviewed the fresh archive in a private temporary directory and the supplied read-only local acceptance directory. **Decision:** all seventeen verification gaps remain open and 20-836 remains partial. Existing scoped assistant and paired-prompt acceptance is preserved. This initial review did not rerun genuine model inference or reach any remote service.

| ID | Finding and decision |
|---|---|
| 1-014 | The investigation queries workflow owner, session and experiment. Existing evidence ties 50 workflows to 162 MCP requests. No positive persisted Twin-to-shopper investigation spanning successful, failed and delayed events plus peer negatives. |
| 5-202 | Workflow.before/remaining enforce per-workflow calls/deadline. No complete parent/child reservation, cancellation and actual-usage reconciliation with simultaneous specialists. |
| 5-250 | Typed tool outputs and numeric hint grounding exist. No complete map demonstrating each invalid specialist decision is rejected at the actual downstream boundary. |
| 6-339 | Selected disconnect and shutdown fixtures verify interruption without later writes. Evidence does not establish all selected worker classes' cancellation and committed receipt recovery under process loss. |
| 8-427 | An independently retained lineage journal is required for restore, and a missing journal fails. Multiple deletions, restore racing erasure, corruption and simultaneous journal/backup rollback remain material qualification boundaries. |
| 9-467 | actionKey explicitly aliases selected restaurant reads. Repeated cross-specialist equivalent tasks beyond that mapping have no general semantic cycle acceptance matrix. |
| 9-516 | Account redaction and scoped canaries have coverage. No exhaustive sink inventory with independently traversed historical exports, failures, events and retained backups. |
| 9-557 | Runtime prompt fingerprint detects drift. Out-of-band change does not demonstrate an automatic completed evaluation and linked evidence before subsequent production use. |
| 9-558 | Same missing lifecycle proof applies to runtime model/provider/parameter changes. |
| 9-562 | Startup validates source and configuration with verifyRelease. The runtime release record and checker have no image digest, scan status or migration record input. The externally validated archive is stronger than the direct-start eligibility check. |
| 13-684 | Invocation information exists in sampled real and fixture traces. Every applicable model call with stable owner, request, actual usage and retry/fallback provenance remains unqualified. |
| 14-728 | Real paired prompts on the same model/runtime do not establish comparison of two independent providers. |
| 16-759 | Recorded browser flows and accessibility evidence cover selected panels. Full secondary-screen-by-state testing and physical assistive technology qualification remain outstanding. |
| 18-806 | Real SQLite/PGlite, local speech and transport paths have individual tests. Complete common contract and replacement matrix preserving policy/recovery unqualified. |
| 18-814 | Genuine local tool choice, adapter contracts and simulated provider faults have evidence. Independent genuine multi-provider failover remains unqualified. |
| C-01 | Fresh deterministic price-scope test passed. Existing Hindi/Hinglish edits cover specific pending nodes, without a complete supported graph, language, conflict and restart matrix. |
| C-05 | The measured fault matrix does not close individual authoritative-value gaps. See below. |
| 20-836 | Partial. Qualified local package and guarded commerce, but local gaps and independent public deployment remain outstanding. |

## Recovery, benchmark and package

The supplied checker joined the archived 216 distinct crash-boundary observations, including 162 role denials and 864 owner-scope observations, against 66 independent first commits and four publication boundaries. This fresh invocation read prior records; it did not repeat the crashes. In evidence/closure/first.py the checks for operation IDs 27/44 assert ownership of the changed cart, without checking the exact dish/quantity set, ID 48 checks reminder ownership rather than the edited fields, and ID 53 checks group host rather than the state transition. Passing these assertions cannot independently distinguish several wrong first-commit values from the expected values. No actual duplicate order was observed. The archive’s own MATRIX records its limited table scope.

Read the original fixture, packaged applied-policy, candidate counts, final dialogue and receipt records for each of the six official failures. Fresh offline diagnosis on the supplied catalogue gave:

| Case | Diagnosis and recorded outcome |
|---|---|
| 5 | No Paneer Biryani in Pune. Ten portions subject to ₹400 cap. Recorded broader candidate counts 25/3. Agent offered to reduce portions and correctly distinguished alternatives; no receipt. |
| 6 | Zero exact Spice House 7 matches among 20 Bengaluru restaurants. R007 is Dosa Junction 7. Clarification; no receipt. |
| 15 | Zero Chicken Biryani matches in Delhi. Broader candidate counts 4/3. No exact availability; refusal and no receipt. |
| 20 | No dessert-category match in Mumbai. Vegetarian, tree-nut exclusion, ₹150 maximum applied. Zero retrieval candidates; refusal and no receipt. |
| 29 | Zero Chicken Biryani matches in Pune. Broader candidates 25/3. Refusal and no receipt. |
| 34 | No dessert-category match in Hyderabad. Vegetarian, tree-nut exclusion, ₹150 maximum applied. Zero candidates; refusal and no receipt. |

Package CI official measurements remain 34/40, zero constraint violations and zero duplicate placements. Fresh data diagnostics do not constitute another 40-case execution. The CI evidence for this SHA records success, including container replacement and restored-database MCP receipt checks. Independently rehashed the local release tarball, checked internal checksums, and checked the Docker image config digest and revision. Tarball 779f6ae40d79ea86681e3774b568399b40b78e0a4fe4d86ed17c218d273c8e94. Image sha256:96d4a6c4567f106ce74d79b70995ae2d9df29f6eeabea0c41e1f60e6806c3142. The release scan summary reports zero HIGH/CRITICAL findings. The original package-verifier routine ran out of temporary file quota after verifying the outer checksum; the streaming substitute completed the inner checksum and image provenance checks without a temporary image copy. No new deployment or container launch in this opening review.

## Commands and reproducibility

From a disposable archive extraction with node_modules symlinked to the installed checkout dependencies:

- gzip -dc /tmp/tg-start-e19066f.tar.gz | git get-tar-commit-id
- sha256sum /tmp/tg-start-e19066f.tar.gz
- python3 evidence/closure/f5ae47e/verify_effects.py
- python3 evidence/closure/diagnose.py
- node --test --test-name-pattern='structured constraints' tests/specification-closure.test.ts (1 passed, zero failed)
- Inspected ci-run.json, ci/verification-evidence/{official.json,release-security.json,release-smoke.log} and first.py. Used jq to read each of the six case IDs and their applied filters, candidate counts, actual dialogue and receipts.
- python3 /tmp/sky-start-package.py (streaming release verification). Private disposable directory is recorded in /tmp/sky-start-dir; effects.log, benchmark.log, focused.log and stream.log record outputs.

No hosted/paid provider or primary workspace writes were used. Existing five external qualifications remain open: production-derived cases, managed deployment, physical devices, human accessibility and authentic restaurant/supplier evidence.
