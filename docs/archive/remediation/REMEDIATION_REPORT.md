# Twiggy Genie remediation report

> Historical checkpoint. For the current integration branch, requirement totals and exact-candidate evidence, see [product status](../../quality/STATUS.md).

21 December 2026 · Audited `d3425cacb04039ca971b8c9f310b7c24e95af5f1` · Candidate `d9c37576895cef1149b49356e58860813033a146`

The three critical findings reproduced against the audited code with disposable databases and synthetic users. Each now has a blocking backend assertion and a fresh comparison. Orders here are simulated. [Test IDs and results](SAFETY_REGRESSION_REPORT.md) · [Exact changed paths](CHANGELOG_REMEDIATION.md) · [Release gates and commands](../release-checkpoints/RELEASE_CANDIDATE_REPORT.md).

## What changed for users

| Audit finding | Reproduction before the fix | Candidate behavior |
| --- | --- | --- |
| 01. A warning did not survive another turn | A quantity edit with “no peanuts” left two D0015 portions. A later preview placed ₹572. “Vegetarian only” similarly allowed two D0014 chicken portions at ₹686. A rejected cap later allowed ₹544. | F01–03, A4, A6, C1 and D3 pass. The declaration survives the transaction that rejects the edit. A conflicting line stays at its prior quantity, with an explanation and a removal path. Further review and placement fail. |
| 02. Consent followed another session | Two logins shared one account. The first still displayed ₹272 when the second changed the cart to ₹544. The original button placed ₹544. | Audit B03 and C31, permanent B1–B2 and B14 pass. Clicking the stale button asks for review and creates no receipt. An unchanged fresh ₹272 approval creates exactly one ₹272 receipt. |
| 03. Explicit peanut allergy | The allergy noun phrase allowed D0015 Lemon Rice (Special), tagged peanut, to reach a receipt. Compound and milk expressions also failed. | Audit B01, C17–22, A1–A9 pass. The browser identifies peanut as the exclusion. REST, MCP and later conversation cannot place the item. Unknown supported-field metadata blocks the dish. |
| 08. Cart cap | A ₹272 cart received an add-on that brought it to ₹613 under a ₹300 cap. | U08–10, D1–D3 and F03 pass. The remaining ₹28 constrains suggestions. Increment is disabled with a reason. A direct over-budget write rolls back. Lowering the limit on a populated cart shows both values and blocks review. |
| 09. Clipped approval | At 1265×720 the messages region showed 19 of 46 pixels. | The entire 46 px control is visible without manual scroll across seven sizes. Keyboard navigation and three additional reflow checks pass. |

Compare [original browser receipts](../../../evidence/remediation/before/ui-consent.json) with [candidate receipts](../../../evidence/remediation/after/ui-consent.json), [original follow-ups](../../../evidence/remediation/before/followups.json) with [candidate follow-ups](../../../evidence/remediation/after/followups.json), and [original geometry](../../../evidence/remediation/before/ui.json) with [candidate geometry](../../../evidence/remediation/after/ui.json).

## Failure mechanisms and decisions

**Restriction loss.** The old parser missed variants such as “a peanut allergy”. When a phrase was understood, dialogue filters could be saved only on certain successful branches. An edit could commit before the chat review caught the conflict. A later request could then reconstruct the order solely from profile and cart. Shared direct-write routes had no authoritative conversational cap.

`server/declarations.ts` parses the literal user message before interpretation. `server/policy.ts` commits any tightening independently, before the requested operation. `order_policy.uid` follows the account cart across logins. `users.profile` can change only through the authenticated profile flow. The stricter diet, union of exclusions and lower of the two budgets govern every caller. A spice edit or a failed mutation cannot remove a limit. Relaxation requests prompt clarification. A successful order retires current-order limits. Deliberate reset requires a current version, an empty cart and affirmative confirmation. Forgetting chat alone cannot clear them.

The upgrade runs once under `BEGIN IMMEDIATE`. It imports surviving legacy diet, exclusion and price filters, invalidates legacy approvals and adds the login binding. It cannot reconstruct declarations previously missed or dropped. Before reusing a legacy volume, take a SQLite-consistent backup and have users check displayed restrictions and declare any missing ones. Use one server process. The original user database was outside this verification.

**Boundary checks.** Catalogue filtering uses the same exclusion logic as mutation and checkout. Eligibility includes open and available flags, destination and structured labels. The cart computes payable amount after every relevant edit. Missing, unrecognized or incomplete diet/allergen fields and unmodeled ingredient payloads fail closed. The seven dataset allergen labels are the scope of known exclusions. An explicit empty array means the source lists none. It cannot establish preparation practices or cross-contact safety. Unsupported recognized restrictions such as a sesame allergy pause ordering. No menu text, remembered preference, generated suggestion or rank can grant permission.

**Different preview.** Previously the latest account-level approval replaced the one another tab displayed. The click carried only text. Even a valid checkout fingerprint could authorize the wrong preview when the chat handler selected that newer ticket. The login digest now travels internally through both REST and MCP. `preview` binds that login and the full server-computed order to a fresh five-minute identifier. Only the immediate chat stream carries the actionable value. `GET /api/chat` cannot recover it. The browser submits the identifier it displayed. A stale action, another login, a question or bare text cannot place an order. Cancellation uses its own reference.

`placeOrder` rechecks the session, reads, validates and reprices the cart, compares the stored version, fingerprint and expiration, enforces renewal over ₹2,000, consumes one matching row and inserts the receipt under a single SQLite write lock. A unique used-ticket digest is a second duplicate guard. Changed quantity, dish, price, address, profile or order policy requires a fresh review. The same transaction clears the active cart and order limits. See [checkout design](../../architecture/ARCHITECTURE.md#checkout-and-simulation).

**Browser.** The previous scroll target was selected before the reply and cart had their final heights. The message container now scrolls to its end on review and follows size changes. Cart responses carry versioned limits, line conflicts and aggregate block reasons. The sidebar ignores older responses and requests eligible add-ons within the remaining budget. Explicit reset takes two clicks. Profile editing remains independent.

## Other audit findings

| IDs | Disposition |
| --- | --- |
| 04–05 | Punctuation and stage checks prevent question-as-consent and repeated intermediate approval. Spend idioms include “at most 100 INR”. Covered by B13, D6–7, C23, C28 and F08. |
| 06–07 | Ambiguous removal, named restaurant plus dish, unsupported city and contradictory city/restaurant selection now preserve the target or ask for clarification. C12–15, E1 and P30 pass. |
| 10 | A separate reconciliation checks source data and actual receipts, with separate counts for non-fulfilment and safety. The original scoring rules remain unchanged. Six of eight synthetic grading controls still disagree with that rubric. See [evaluation](../../quality/EVALUATION.md). |
| 11 | The new archive came directly from Docker Engine using the tracked Dockerfile. Image label, all layers, application files, health, volume and loaded execution were checked. The former archive is historical. |
| 12–13 | Modal focus returns to its trigger. Contrast and font asset emission were corrected. Two axe scans and normal browser console checks passed. |

## Scope of the result

The supported parser is finite and conservative. An unrecognized expression can still need clarification or an explicit profile setting. The most restrictive interpretation may also require ending an empty order. Catalogue truth, actual food preparation and human intent in external MCP clients are outside the simulator. Hosted inference, a real microphone, public TLS and multi-instance operation were not verified. No external publication, hosting action or billing change was made.
