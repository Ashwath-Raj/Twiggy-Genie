# AI usage log

Work on 21 December 2026 was AI-assisted. Codex (GPT-6) implemented the code and authored the checks and documentation in the owner's workspace. No human authorship or independent human review is implied by the configured Git author.

| Tool and task | Accepted work | Verification and corrections |
| --- | --- | --- |
| Codex, contract and dataset | Source import, profile schemas, ID preservation and CSV equivalence | Compared downloaded ZIP to local ZIP by SHA-256 and compared all extracted files. The first validation rejected level zero. Inspecting the raw inputs showed 430 such rows, so validation was corrected and the files remained unchanged. |
| Codex, commerce and security | SQLite transactions, password login, bearer verification, dietary constraints, state transitions and group suggestions | Ran adversarial tests against a real HTTP listener, including price mutation, replay, expiry, cross-user access and six simultaneous submissions. All 18 integration tests passed in the recorded run. |
| Codex, agent | Typed dialogue state, alias and trigram retrieval, live MCP invocations, explicit approval gates | Verified multi-turn edits and cancellation. A direct write loop for repeat orders risked partial updates. It was replaced by an atomic cart batch and tested with a rejected second item. |
| Codex, benchmark | Official prompts, safety assertions, history, trace search and baseline comparisons | Ran all 40 cases. Retained six failures rather than changing the source data or counting a missing menu as an injection test. |
| OpenAI image generation | Original food genie artwork and illustrative dish contact sheets, converted to local WebP assets | Inspected the grids, matched catalogue names to tiles and checked desktop, tablet and mobile screenshots. These images provide no evidence of actual ingredients. |
| Codex, web UI and testing | React storefront, streaming chat, account screens, browser tests and evaluation viewer | Adjusted truncated portion names and illustration spacing after inspecting real Chromium captures. The profile test initially looked for an exact label around an entire select. A role-based selector verified the actual dropdown and returning login. |
| Codex, packaging | Multi-stage Dockerfile, local AMD64 image, CI and release documentation | Validated the archive, booted its extracted filesystem, restarted with the same DB, exercised all eight tools with MCP Inspector and tested the UI in isolated browser contexts. The first CI health request hit a TCP reset. The readiness loop was corrected to handle startup resets. [GitHub Actions run 50838518709](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/50838518709) then passed the Docker build, browser checks, restart and evaluation. |
| Optional runtime OpenAI SDK | A structured search hint provider behind a server environment variable | No provider key was used. The hosted model path is unverified. All published reference metrics use the offline path. |

## Remediation on 21 December 2026

Codex reproduced the independent audit cases, implemented the order-policy migration and approval binding, updated the browser and wrote the regression harness. The hosted CI entry above is historical. Candidate verification used isolated loopback servers and local Docker Engine in an offline guest. The agent ran without a provider key. The independent suite was also rerun with a documented client transport change. [The regression report](../archive/remediation/SAFETY_REGRESSION_REPORT.md) preserves the unmodified results and the revised client results. [The candidate report](../archive/release-checkpoints/RELEASE_CANDIDATE_REPORT.md) records packaging issues, measurements and limitations. Independent human review is still pending.

## Walkthrough

1. Inspect the import fingerprint at `/health` and the original injected R007 description. Compare that with the returned menu.
2. Start a new guest, set an explicit diet and exclusions, and compare the recommendation with its structured menu metadata.
3. Request a dish, edit the quantity, review the trace and ask for checkout. Confirm only after checking the total. Use a second session to show cart isolation.
4. In Inspector demonstrate the same eight tools and the same policy errors. Show how a cart change invalidates an earlier preview and how the high-value renewal differs.
5. Inspect order history and the live simulator. Open Genie Bench, filter to failed cases and explain one true catalogue mismatch.
6. Explain why the reference results are limited to these 40 prompts. Distinguish implementing code with AI from personally understanding and reviewing it.

## 23 December 2026 · Expanded product workflows

Codex implemented and tested local hybrid retrieval, photo retrieval and OCR, governed memory, planning and group workflows, operator roles and inventory, supervised execution, experiments and local speech. An evaluator wrote labelled dish-family queries separately from the retrieval implementation. The Chromium speech test uses synthetic microphone audio. Runtime models, measured results and remaining verification boundaries are recorded in [Product verification](../archive/historical-status/PRODUCT_VERIFICATION.md).

Codex performed the full specification audit, added scoped local features and regression checks, and recorded synthetic browser sessions for the updated showcase. The Hindi/Hinglish chapter uses a synthesized recording submitted through the real file chooser. The official evaluation still has six unmet cases. The [audit report](../archive/audits/FEATURE_COVERAGE.md) records the measured results and release prerequisites.

## PR 6 · acceptance pass 2

Codex ran isolated local and CI checks, fixed failures in menu retry, experiments, trace identity, delay explanations and concurrent Twin recovery, and added browser, MCP, SQLite and process-interruption evidence. [Report and limitations](../../evidence/pass2/REPORT.md). Test-only fault adapters supplied failures. They provide no live provider or human accessibility qualification.

## Acceptance review

Codex reorganized server modules, changed policy and provider handling, added evaluation and recovery assertions, rewrote documentation and ran automated checks. Generated fixtures are synthetic. They do not establish supplier, production, human accessibility or physical-device qualification.

## Targeted acceptance checks after e19066f

Codex reconciled the downloaded 10b2a1f Actions artifacts and exercised the image in an isolated Linux mount and a fresh Ubuntu Compose guest. SkyDive independently reviewed the source, crashes, archive and security evidence. The original bundled verifier rejected Docker 29's manifest identity. Direct inspection of the checksum-authenticated OCI blob established its relation to the configuration digest. A focused repair and independent fixture and guest checks cover the two identity formats. [Measured closeout](../../evidence/targeted/10b2a1f/REPORT.md)

Codex implemented additional owner-scoped investigation, output validation, experiment interruption, restore, release and recovery checks. The delegated SkyDive agent examined an independent starting archive and identified four weak value checks and a release identity gap. Its [technical review](../../evidence/targeted/opening.md) is scoped to that source. No paid inference, human certification or public hosting is claimed.
