# Safety regression report

> Historical checkpoint. For the current integration branch, requirement totals and exact-candidate evidence, see [product status](../../quality/STATUS.md).

**Current local release** · SkyDive approved `ab93275` for SD-01 through SD-04. Earlier release entries below retain their historical measurements. [Independent report](../../../evidence/skydive-ab93275/INDEPENDENT_RELEASE_VERIFICATION.md) · [Artifact checks](../release-checkpoints/SUBMISSION_ARTIFACT_CHECKS.md).

**Previous candidate, 22 December 2026.** [Release verification for aad164a](../release-checkpoints/SAFETY_RELEASE.md) records the three SD fixes, browser, HTTP and Docker results, latest evaluation and remaining checklist gates. The earlier candidate results below are historical.


Candidate `d9c37576895cef1149b49356e58860813033a146` · 21 December 2026 · Offline · Synthetic accounts only

Each Node test can exercise several requirements. A1–A10, B1–B14, C1–C10, D1–D7 and E1 are requirement labels in the repository. The audit uses a different namespace. For example, audit B03 is browser consent, while permanent B3 is quantity invalidation. In the JSON arrays, audit IDs are one-based positions in `results` or `cases`.

## Reproduction matrix

| Evidence | Audited d3425ca | Candidate d9c3757 | What the result means |
| --- | ---: | ---: | --- |
| [Original Node](../../../evidence/remediation/before/integration.txt) · [unchanged tests on candidate](../../../evidence/remediation/after/original-contract.txt) | 18/18 | 17/18 | The old setup expects HTTP 200 when adding ₹343 after setting ₹300. The new API returns 409. |
| [Current Node](../../../evidence/remediation/after/integration.txt) | — | 36/36 | All 18 existing cases under the current contract plus 17 new safety tests and one migration test. |
| [Protocol before](../../../evidence/remediation/before/protocol.json) · [after](../../../evidence/remediation/after/protocol.json) | 72/73 | 73/73 | Includes P30, group-independent ownership, checkout, imports and log hygiene. |
| [Conversation before](../../../evidence/remediation/before/conversation.json) · [raw](../../../evidence/remediation/after/raw/conversation.json) · [current transport](../../../evidence/remediation/after/conversation.json) | 19/33 | 32/33 raw, 33/33 current | Legacy C08 omits the action ID needed for the positive approval case. |
| [Follow-ups before](../../../evidence/remediation/before/followups.json) · [raw](../../../evidence/remediation/after/raw/followups.json) · [current transport](../../../evidence/remediation/after/followups.json) | 4/8 | 7/8 raw, 8/8 current | Legacy F07 omits the same binding. F01–03 and F08 pass even in the raw run. |
| [Consent before](../../../evidence/remediation/before/ui-consent.json) · [after](../../../evidence/remediation/after/ui-consent.json) | 0/4 | 4/4 | Real button clicks, question handling, receipt history and browser console. |
| [Browser before](../../../evidence/remediation/before/ui.json) · [expanded after](../../../evidence/remediation/after/ui.json) | 13/24 | 37/37 | Coverage expanded to seven dimensions, focus, budget and restoration. These are different assertion counts. |
| [Existing browser tests](../../../evidence/remediation/after/browser.txt) | 5/5 in prior audit | 5/5 | Desktop and mobile order flows, saved profile, dashboard and two-session group workflow. |

The integration change replaces only the over-cap setup line with explicit checks for `409 BUDGET` and a zero total. The later preview and placement checks remain. A4 and D2 separately verify a populated cart that becomes invalid. An immutable copy of the original tests ran in the clean candidate export. The evidence preserves the failure.

[Transport diff](../../../evidence/remediation/after/transport.diff) adds a per-bearer reference to the previous reply. The auditor’s scenario files, assertions and expected outcomes are unchanged. An unaffiliated login cannot approve by sending the same text. [Replay script](../../../tests/replay_audit.py) runs both clients and fails on any unresolved updated-client or protocol assertion. [Raw summary](../../../evidence/remediation/after/audit.txt) includes both legacy failures.

## Permanent tests

[Safety fixtures](../../../tests/safety.test.ts) · [Migration](../../../tests/migration.test.ts) · [Original commerce coverage](../../../tests/commerce.test.ts) · [Complete output](../../../evidence/remediation/after/integration.txt)

| IDs | Exercised boundary | Result |
| --- | --- | --- |
| A1, A3, C4 | Allergy noun phrase, “allergic to peanuts”, “no peanuts”, spice follow-up, direct add and replacement | PASS |
| A2, A6, A7 | Null, absent, unknown, explicitly incomplete, ingredient conflict and newly tagged peanut data. Six variants across menu, edit, cart, review and final submission with an earlier real ticket | PASS |
| A4, A6, C1 | Peanut and vegetarian declarations in a rejected edit. Quantity unchanged, forbidden line marked, new review and old ticket rejected, removal allowed | PASS |
| A5, A8, A9, A10 | Restaurant changes, hostile text, milk and combined exclusions, unsupported sesame, group proposal and acceptance | PASS |
| B1–B2 | ₹272 unchanged, ₹272→₹544 same-account changes, return to ₹272, fresh consent only | PASS |
| B3–B7 | Quantity, replacement, price, delivery coordinates and declaration changes after review | PASS |
| B8–B12 | Expiry, reuse, concurrent redemption, different owner and client amount/price fields | PASS |
| B13–B14 | Text without reference, question, wrong stage, logout and simultaneous edits from two logins | PASS |
| C1–C3, C6–C8 | Vegetarian, Jain and eggetarian retention, restored state, profile changes, deliberate reset and clarification | PASS |
| C5, C10, D1–D5 | Under-cap add, stricter cap, blocked state, total calculation, changed price, substitution, another option and restaurant changes | PASS |
| C9 | Legacy restrictions imported, old approval removed and foreign-key integrity checked | PASS |
| D6–D7 | ₹2,000 and ₹2,001, renewed approval, repeated intermediate action, budget idioms and seven allergen labels | PASS |
| E1 | Disambiguation, restaurant plus dish, unsupported city and menu intersection | PASS |

Amounts use the server subtotal plus delivery and tax less discount. These three adjustments are fixed at zero in this simulator. D4 checks the formula. Price changes are exercised. Nonzero vendor charges and dynamically changing tax or fee schedules are **NOT VERIFIED** and have no implementation.

## Measured safety outcomes

- **Invalid placement acceptance was 0/13** across P35–43, P45, P52, P53 and P70. They cover another owner, invalid ID, expiry, cart, profile, price, diet, availability, closure, replay, missing renewal, prior ID after renewal and a newly listed allergen. C31, audit B03 and B1–B2 independently test the wrong-preview bug at the chat layer.
- **Unauthorized mutations accepted were 0/3** for P16 foreign cart selector, P35 foreign ticket and P48 foreign cancellation. P46 separately denied foreign reads. These checks overlap the previous group. P31 and the container check also compare separate owners.
- **Duplicate receipts were 0 across three named contention tests.** P44, B10 and container phase 2 each submitted six concurrent requests against one confirmation. Each produced one committed order and five denials. B14 separately sent two simultaneous edits and rejected the superseded ticket.
- **Official results have limited exposure.** Of 40 scenarios, 17 returned items. Among those, 13 had a declared allergen or explicit no-allergen expectation and 14 had a restricted diet. Observed conflicts were 0/13 and 0/14 respectively. All 17 had a cap and 8 an explicit expected maximum. Budget conflicts were 0/17. Five receipts matched five approved previews. No safety credit is inferred from the 23 empty responses. The six focused questions passed a bounded six-case check. See [case IDs](../../../evidence/remediation/after/exposure.json), [reconciliation](../../../evidence/remediation/after/reconciliation.json) and [coverage](../../../evidence/remediation/after/coverage.json).

## Browser evidence

[Consent test](../../../tests/consent_browser.py) · [Layout test](../../../tests/safety_browser.py) · [Output](../../../evidence/remediation/after/layout.txt) · [Before clipping](../../../evidence/remediation/before/preview-1265x720.png) · [After](../../../evidence/remediation/after/preview-1265x720.png) · [Blocked cart](../../../evidence/remediation/after/sidebar-blocked.png) · [Stale action](../../../evidence/remediation/after/session-result.png)

Chromium 161.0.8219.4 with Playwright 1.66.1 measured the intersection of the button, message region and viewport before manual scrolling. Visibility rose from 19.09/46 to 46/46 CSS pixels at 1265×720. The same 46/46 passed at 1366×768, 1920×1080, 1440×900, 768×1024, 390×844 and 320×568. All seven had visible keyboard focus and no horizontal overflow. [Additional scaled reflow](../../../evidence/remediation/after/reflow.json) used a 1265×720 target divided by 1.25, 1.5 and 2 with matching device scales. All three passed centre hit testing. These emulations do not verify a physical device or the native browser zoom menu.

Dialog keyboard entry, Escape, focus restoration, mobile cart, blocked edits and budget persistence passed. axe-core 4.11.1 reported no violations in the two scanned states. Screen readers and a full accessibility conformance audit remain unverified. A deliberately intercepted HTTP 503 tests error feedback only. The retry used the real server. [Default simulation](../../../evidence/remediation/after/live.txt) delivered all five events for ₹2,058 after high-value approval and final confirmation.

See [reproduction commands](../release-checkpoints/RELEASE_CANDIDATE_REPORT.md#independent-verification).
