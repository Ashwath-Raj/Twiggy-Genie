# SkyDive integration checkpoint

Candidate `5b454c9b6ce880393eb3dd523f98174643cf754d` on `feature/local-intelligence`. Review used an isolated Git archive, synthetic accounts, loopback services, local retrieval models and no remote inference. Source and PRs were left unchanged.

## Findings

- **Release decision — hold.** Product coverage is incomplete in FINAL_EXECUTION_VERIFICATION.md. Exact-SHA release dispatch [51547622118](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51547622118) passed integrity and failed its Chromium/accessibility verification: storefront .cartBtn triggered axe label-content-name-mismatch. Later package steps were skipped. The PR run 51547624798 was still in progress at the final check. This is a high-severity release-gate blocker. A passing earlier image cannot qualify this revision. The candidate may be uploaded after the fixable-vulnerability check but before the final zero-high/critical approval step. The upload is therefore insufficient as release evidence.
- **Medium — interrupted chat after a page reload.** The server journal scopes status reads to the request owner and session. The frontend creates a UUID locally and retains an interrupted UUID only in React state after a caught failure. A page reload while the request is in flight discards that UUID. The progress endpoint accepts only an exact ID, so a returning shopper can check the cart or order history but cannot use the interruption inspector for that request. This source finding concerns recovery UX. The positive test did not produce duplicate orders.
- **Low — authored Bench test order dependence.** The test at tests/bench.test.ts:186 uses the first public history row while checking that a private baseline is hidden. When run alone the public history is empty and it fails with an undefined ID, after successfully verifying authored cases and shopper access denial. The complete checked-in Bench file passed 5/5 when run in its normal order, including authored replay and the deliberately failing scenario assertion.
- **Evidence boundary.** The Actions integrity job scans the Git change range. The Trivy image job inventories package vulnerabilities. Neither check substantiates comprehensive secret review of every submitted video, visual, archive and container layer. A separately documented scan with matching artifact digests is needed for that claim.

## Scope and results

The request-journal tests exercised a completed mixed turn, changed-payload refusal, owner isolation, no approval token in a replay and the startup recovery handler declining to retry an uncertain write. The interruption test initialized an unfinished journal state; it was not an end-to-end machine-crash exercise. Mixed-intent selection produced a preview and awaited a separate confirmation. A dependent dish conflicting with vegetarian policy was skipped.

An independently authored checkout probe made an ordinary vegetarian, peanut-excluding shopper request. SQL contained zero orders before confirmation and exactly one ₹272 receipt for one unit after identical confirmation replay. The replay returned the original order ID. The stored replay response omitted the approval credential.

The two-member household test generated Jain/vegetarian meals excluding dairy and peanut, rejected too few portions, checked owner scope and substitution options, preserved constraints on plan reuse, and tightened both restrictions on preparation of the scheduled cart. Preparing the cart created zero orders. Separate approval produced one persisted two-portion order.

The authored Bench case included expected preview with zero receipts, approved order with one receipt and a deliberate assertion failure. The runner uses an isolated process and in-memory database with offline inference. Operator creation and replay are role-gated. Ordinary shoppers see neither authored records nor their run comparisons.

The runtime workflow builds and tests the Docker image, starts it, exercises browser and MCP entry points, tests container replacement, and gathers benchmark, SBOM and image scan results. Release dispatch additionally saves and reloads an image with checksums, verifies the expected OCI source revision, smoke-tests Compose and applies a stricter scan gate. These steps were read from source. The GitHub run subsequently failed its accessibility gate. No successful release artifact from that run was available to verify.

## Commands and records

The commands run from the checkout root after copying journal-receipt.mjs there. The adjacent review.txt contains the selected test invocation results, bench-full.txt the complete Bench file results, and journal-receipt.mjs and journal-receipt.txt the independent receipt probe.

```sh
node --test --test-concurrency=1 --test-name-pattern='a mixed turn|unsafe mixed requests|request IDs replay|startup recovery|authored datasets|household restrictions|a lost checkout response' tests/agent-supervisor.test.ts tests/bench.test.ts tests/planning.test.ts tests/commerce-extensions.test.ts
node --test tests/bench.test.ts
DB_PATH=:memory: QUIET=1 node journal-receipt.mjs
```

No public hosting, real supplier or medical verification, production restore certification, physical-device accessibility or speech qualification, or full submission-artifact clearance was undertaken.

**Local scope decision.** SkyDive approves the exercised backend journal, authorization, household and authored Bench behavior for integration. Full release approval is withheld. Six of seven individually selected tests passed, with the isolated Bench test exception above. The complete Bench suite passed all five tests, and the independent SQL receipt probe passed.
