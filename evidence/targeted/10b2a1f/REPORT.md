# Targeted release closeout evidence

This record describes application and package tests on **10b2a1f4dd1cfb43a4322f857e04653e9b93d519** and the repair of a Docker 29 compatibility defect. The last ordering application change was **f988c22886f172d9ea8a6a697b074ccc53e42bee**. The targeted work started at **e19066f99c741abc481ada7fccd1177992962592**. A release that includes the repaired verifier has its own Actions run, artifact and image identity. [GitHub Actions 52082218470](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/52082218470)

## Decision for the original archive

**SELF-HOSTED RELEASE BLOCKED on the default Docker 29 image store.** A fresh Ubuntu 24.04 guest with Docker 29.1.3 and Compose 2.40.3 stopped at the unchanged bundled verifier. Docker returned OCI manifest digest sha256:537aa9f649bbccee38f98acb3424f72840c42fe471452e65ffe6c0d3296b8c3c. The preflight and scan use the image configuration digest sha256:cb89c7065f8992a3088655fe61b0ca8e9aa6e8445470c8be10cc7a87bfee0a0e. The OCI manifest in the verified archive references that exact configuration. CI's classic Docker test accepted the package.

The repair supports both representations. It authenticates the Docker-reported manifest descriptor against the exact blob in the checksummed archive and verifies that it references the qualified image configuration. Platform, revision, assessment, scan, SBOM and preflight checks remain mandatory. Separate tests cover both image stores and six errors. SkyDive independently reproduced and reviewed the blocker and tested the repair. [Failure output](ci/ubuntu-original.txt) · [Independent review](SKYDIVE.md) · [Regression test](../../../tests/release_image_identity.py) · [Verifier](../../../scripts/ci/verify-image.sh)

The untouched original container image and manifests were also exercised on the same default Docker 29 store with the repaired verifier supplied separately. The Compose log records the installation and product checks from that run. This tests the repair against the actual failure while retaining the original archive bytes. [Ubuntu Compose checks](ci/ubuntu-compose.txt)

## Artifact identity

| Item | Value |
| --- | --- |
| GitHub Actions 52082218470 | Integrity, keyed HTTP/MCP recovery, application/package and verify all succeeded |
| GitHub archive artifact | 17966315484, 581,863,070 bytes |
| GitHub artifact ZIP SHA-256 | cb79b56681293305d4de70b3aa6ef0d463bb48fba5090458ea09ab045e8d1362 |
| Inner archive | twiggy-10b2a1f4dd1c.tar.gz, 581,862,697 bytes |
| Inner archive SHA-256 | 4011c31eeecf22f31fdf95b2080c5b53bcf513bdc9ff1124752478e751ae418f |
| Image tag | twiggy:10b2a1f4dd1cfb43a4322f857e04653e9b93d519 |
| CycloneDX | 327 components, SHA-256 567e0941c4c74df6b81b5b6c1055b2fe83f78beeee270917d4df647c03ed4211 |
| Scans | Zero release-policy and zero HIGH/CRITICAL image findings. All 22 raw layers and 18,177 regular layer files inspected with zero unresolved secret matches. Three exact dependency test markers reviewed. |
| Archive contents | 11 expected regular files with normalized archive owner/group, restrictive modes and only an image tag and port in the generated .env. Independent Gitleaks metadata scan passed. |

[Artifact metadata and digests](ci/release.json) · [Archive contents](ci/contents.json) · [Preflight](ci/preflight.json) · [Image scan](ci/container-vulnerabilities.json) · [SBOM](ci/container.cdx.json) · [Raw-layer checks](ci/layers.json) · [Original Actions artifact](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/52082218470/artifacts/17966315484)

## Acceptance evidence

- Local and CI each passed 236 application tests with zero fail, cancellation or skip results. Local Python acceptance passed 42 checks. CI passed 18 startup rejection controls. Chromium recorded 20 panels, 53 layouts, 102 screen-state observations, 39 recovered reads, 159 scoped axe scans with zero violations and 44 additional browser safety assertions. [Checks](CHECKS.txt) · [Screen coverage](ci/SCREEN_STATES.md) · [CI release smoke](ci/release-smoke.txt)
- All 21 MCP tools passed Inspector. The actual SDK rejected 637 malformed tool-result variants. An independent local Gemma client selected six tools and produced one matching ₹272 receipt after explicit synthetic approval. [Inspector](ci/inspector.txt) · [Malformed output](local/mcp.txt) · [Linux package](ci/linux.txt)
- English, Hindi and Hinglish edits cover pending discovery, menu selections, dependent reads and recovered plans or carts. A ₹500 total prevented a ₹544 basket from being staged or approved. Tightening a prior ₹544 review blocked stale consent. A separate approval produced one ₹544 SQLite receipt after reload. [Workflow restart](local/workflow-restart.jsonl) · [Packaged shopper](ci/linux.txt)
- Local and CI recovered all 66 keyed operations across 216 terminations, 432 competing requests and 864 observations. The expected values cover every recorded secondary state. The matrix adds 2 protected first placements, 6 further terminations and 26 related observations. [Per-operation matrix](secondary/MATRIX.md) · [CI secondary effects](ci/secondary/effects.jsonl)
- Local and CI scored 34/40, with zero constraint violations, five matching approved receipts and zero duplicates. Cases 5 and 6 reflect a budget/availability conflict and a missing restaurant. Cases 15, 20, 29 and 34 lacked eligible dishes in the named cities. Original cases and scoring remain preserved. [Six diagnoses](ci/diagnoses.json) · [Official case records](ci/official.json) · [Receipt check](ci/receipt-check.json)
- Actual local provider invocations include cancellation, validation, retries and measured tokens where available. Unknown cost remains unknown. Paired prompt arms scored 6/7 and 5/7 on the same Gemma runtime, with regression rejection, promotion and rollback. A second genuinely distinct provider comparison remains a verification gap. [Prompt comparison](local/local-prompts.txt) · [Drift](local/local-recheck.jsonl) · [Invocations](local/local-correlated.jsonl)
- Restore exercised a current private erasure journal separate from the encrypted snapshot, and preserved two receipt owners while removing erased preferences. Fault tests covered interrupted, missing and damaged journal/key cases. The current journal and protected key are required. [Isolated Linux](ci/linux.txt) · [Ubuntu Compose](ci/ubuntu-compose.txt)

The [ledger](../../../docs/quality/SPECIFICATION_LEDGER.md) tracks the partial product-completion criterion, the distinct provider gap and five external qualifications. Local release tests exercise simulated operations. Managed hosting, external uptime, production data, supplier provenance and physical or human accessibility checks have separate gates. [Ubuntu operator guide](../../../docs/deployment/SELF_HOSTED.md)
