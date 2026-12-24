# Release status

The [local product checkpoint](LOCAL_PRODUCT.md) adds graph traversal, a durable reminder inbox, OCR review and weekly restaurant service schedules. See the [current matrix](LOCAL_PRODUCT_MATRIX.md) for remaining scope.

The [food-knowledge checkpoint](FOOD_KNOWLEDGE.md) adds source-backed review and stricter allergy enforcement when a dish has active evidence. Real recipe and kitchen evidence is still needed.

**Local product audit, 23 December 2026.** The current candidate passed 86 integration tests and the checked Chromium, Firefox and WebKit flows. The official dataset scored 34/40 with zero recorded policy violations. The [full specification audit](FEATURE_COVERAGE.md) records implemented, partial and deferred requirements. The [updated video showcase](evidence/feature-showcase/README.md) contains 30 feature chapters. The [release checklist](completion_checklist_rules.md) and [public release gates](FINAL_RELEASE_GATES.md) track submission qualification.

The [24 December implementation checkpoint](IMPLEMENTATION_LEDGER.md) adds a durable catalogue index and shared HTTP/MCP cart retry auditing. Its independent retest has a narrower scope than a full release review.

## Historical core ordering evidence

SkyDive approved the ordering runtime at `ab93275` for SD-01 through SD-04. Its image, media scan and approval are specific to that runtime. The table records earlier checks, including those at `d9c3757`. [Independent report](evidence/skydive-ab93275/INDEPENDENT_RELEASE_VERIFICATION.md) · [Artifact checks](SUBMISSION_ARTIFACT_CHECKS.md).

| Area | Status | Evidence or boundary |
| --- | --- | --- |
| Source data and evaluation | VERIFIED locally | [Reconciliation](evidence/remediation/after/reconciliation.json) checked all six files, 120 restaurants, 3,000 dishes and 40 official cases. |
| Auth, ownership, commerce and approvals | VERIFIED locally | [36/36 Node](evidence/remediation/after/integration.txt), [73/73 independent protocol](evidence/remediation/after/protocol.json). The unchanged old suite passed 17/18 because it expects an over-cap write to succeed. |
| Current-order limits and migration | VERIFIED locally | Active limits survive a failed edit, reload, another login and restart. Existing stored restrictions migrate. Previously forgotten limits cannot be reconstructed. |
| Conversational clients | VERIFIED with new contract | [33/33 and 8/8](evidence/remediation/after/audit.txt) when echoing the displayed action. The prior text-only clients passed 32/33 and 7/8. |
| Browser and group flows | VERIFIED in Chromium | [5/5 existing](evidence/remediation/after/browser.txt), [4/4 consent and console](evidence/remediation/after/ui-consent.json), [37/37 expanded checks](evidence/remediation/after/ui.json). Screen readers and other engines unverified. |
| Streamable HTTP and token contract | VERIFIED locally | [Inspector CLI](evidence/remediation/after/inspector.json) exercised 8/8 tools. The Docker client used the SDK on container loopback. |
| Live order lifecycle | VERIFIED locally | [All five SSE states](evidence/remediation/after/live.txt) at default speed. Separate tests cover cancellation and late refusal. |
| Evaluation and comparison | PARTIAL | [34/40 tasks](evidence/remediation/after/replay.json), 17 returned food, five approved receipts. The unchanged rubric agrees with 2/8 synthetic controls. See [supplementary checks](EVALUATION.md). |
| Versioned AMD64 archive | VERIFIED locally | [Engine runtime](evidence/remediation/after/docker-engine.txt) loaded the new save, passed health, restart, replacement and persisted receipt checks. [Provenance](evidence/remediation/after/artifact.json). The original tar is superseded. |
| Candidate hosted CI | NOT VERIFIED | [Run 50838518709](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/50838518709) covered earlier `96ee465` only. No candidate push. |
| Retrieval and preference memory | IN PROGRESS | Metadata filters, local spelling and alias retrieval, recent orders, usual-order path, remembered spice, cuisine, spend and dislikes implemented. No independent ranking-quality study or long-term memory deletion UI. |
| Free-form understanding and multilingual input | IN PROGRESS | Bounded English commands and selected Hinglish terms. Unusual phrasings can be misunderstood. Optional model path has no hosted verification. |
| Voice input and read-aloud | IMPLEMENTED — UNVERIFIED | Controls use browser speech APIs where available. Microphone permission, local voices and speech accuracy were not tested. |
| Diagnostics | VERIFIED | Sanitized structured events, per-turn tool summaries, timing and synthetic execution records. |
| Public application and HTTPS MCP | BLOCKED | Hosting deferred by owner. No provider resources, public URL, billing changes, remote fresh-session test or uptime guarantee. |
| Five-day history and submission | IN PROGRESS | Genuine work is recorded on one date. No fabricated history, event submission, walkthrough recording or calendar commitments. |
| Payments, real restaurant integrations, live couriers, OCR and computer vision, graph database, vector service, model training, full operator console | NOT IN SCOPE | The brief uses static synthetic menus and simulated orders. The optional experiments and operations suites were excluded to keep the tested deployment small. |

## Operating limits

- Use one process per persistent database. There is no multi-region failover, backup automation, distributed abuse prevention or production load-test evidence.
- One restaurant per cart. Closed-state checks use the dataset flag. No stock vendor, routing network, taxes, payment provider or address geocoder is connected. Address coordinates can be entered manually.
- The guest session expires in 24 hours. Sign-in opens a different account cart. The browser stores credentials for the current tab and favorites for the current session. Account recovery and email verification have no implementation.
- The app stores profiles and chat data in SQLite. Limit database access. Use only synthetic addresses and preferences in walkthroughs. Profile changes reset dialogue and can remove incompatible items.
- Approval protects the transaction and rechecks ownership and state. A third-party program with a bearer can simulate approval steps. No out-of-band human attestation is implemented.
- The [evaluation](EVALUATION.md) reports observed failures. A case with an unavailable dish can be handled appropriately and still fail the requested outcome.
- There is no live URL to submit. A future release requires authorized persistent hosting, TLS, an external Inspector session, fresh browser verification and an uptime plan through 2 February. Verify competition eligibility and the required build window separately.

## Historical handoff

Use the revision-tagged archive alongside the local checkout. The expanded candidate requires its own independent verification. Public release remains deferred. Follow the [verification commands](RELEASE_CANDIDATE_REPORT.md#independent-verification) on disposable data.
