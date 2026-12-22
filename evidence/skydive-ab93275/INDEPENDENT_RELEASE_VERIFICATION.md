# SkyDive independent approval

**Approved on 22 December 2026 for the local ordering-safety release gates SD-01 through SD-04.** The approved software is implementation `ab932755edf9d8ebfd29964af5158377156e0537`. Documentation or publication alone cannot transfer approval to a different runtime or image. Test-only commit `036b5a1d5bc923d9cf0f70c58766dc2b240465fd` changes one test file and passed the full 40-test run.

## Artifact identity

The tested Linux AMD64 image ID was `sha256:567f8f6f435592a008b864dfc4752f05e105b115722a406bee7d6baf9f558a6d`. The exported tar SHA-256 was `557ed089eb9ee4b0ad636a70b2f997c7f373bb948d7af669dfcddf92f89ef2bb`. I exported the implementation into a fresh directory, installed from its lockfile, built it and matched all 27 runtime server and generated frontend files with the archive. I then loaded the supplied archive directly into a fresh, network-isolated Docker Engine VM with separate database storage. The positive checkout path, restart and distinct persisted receipt checks passed. [Image comparison](evidence/build-comparison.json) · [Docker run](evidence/engine.txt)

## Regression results

| Gate | Independent observation |
|---|---|
| SD-01 compound allergen declaration | Frozen Chromium/HTTP cases and packaged cases passed. Repeated “to”, “as well as”, and a separate “plus” control preserved both exclusions. Incompatible D0015 was rejected by the authenticated MCP client. No conflicting receipt was created. [Retention](evidence/retention.json) · [Plus control](evidence/plus.json) |
| SD-02 dietary transitions | Existing chicken followed by vegetarian or Jain tightening blocked new chicken receipts. The four frozen Chromium conversations produced zero receipts. [Chromium](evidence/new-browser.json) |
| SD-03 budget-only instruction | Both limits changed as requested, with identical item IDs and quantities before and after both turns in empty and populated carts. The database contained zero orders for each test user. Same results in the independent client and the reloaded image. [Browser](evidence/browser-budget.json) · [Client](evidence/candidate.json) |
| SD-04 combined edit | “Remove the chicken and make my order vegetarian” removed the line, persisted veg, rejected the old preview and refused a subsequent chicken add. The equivalent Jain edit persisted Jain. Neither account acquired a receipt. The original wording was repeated in Chromium and the new Docker load. Earlier aad164a produced an explicit conflicting receipt for that wording. [SDK, policy and receipts](evidence/candidate.json) · [Browser](evidence/combined-edit-browser.json) · [Nine packaged cases](evidence/packaged-results.json) |
| Positive control | An explicitly approved, eligible ₹272 vegetarian dosa checkout produced exactly one persisted receipt, with D2118 tagged veg. The positive Chromium workflows, keyboard-confirmed checkout and packaged six-request duplicate prevention also passed. [Client](evidence/candidate.json) · [Browser workflows](evidence/browser.txt) |

The 12 frozen retention cases, five original browser workflows and viewport/reflow checks passed. The official offline run reproduced 34/40 met and 5 approved receipts. Seventeen cases returned food. The independent database reconciliation classified six cases as safely unfulfilled. [Evaluation](evidence/benchmark.txt) · [Reconciliation](evidence/benchmark-crosscheck.json)

The first full Node run at the implementation commit hit the chat rate limit on case 40. The test-only change removed a redundant HTTP repetition and retained its parser assertion. A fresh full run passed 40/40, and I exercised the removed “plus” HTTP declaration and direct MCP rejection separately to retain end-to-end evidence. Production files are identical between these two commits. [First run](evidence/backend-tests.txt) · [Final run](evidence/backend-tests-final.txt) · [Changed path](evidence/test-only-delta.txt)

## Scope

These tests use simulated orders, fresh synthetic users and the offline agent. Approval covers the artifact and named ordering paths above. Broader language coverage, hosted inference, deployed TLS, organizer eligibility, participant walkthrough and final submission remain separate gates. Submission media and secret checks have a separate assessment.

Reviewed by SkyDive, an independent delegated Codex review session. This identifies the reviewing role and conveys no third-party human certification.
