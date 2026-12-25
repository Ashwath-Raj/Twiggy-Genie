# Final release gates · 23 December 2026

> Historical checkpoint. For the current integration branch, requirement totals and exact-candidate evidence, see [product status](../../quality/STATUS.md).

The [food-knowledge checkpoint](../../modules/FOOD_KNOWLEDGE.md) provides the intake and review workflow. Authentic recipe, nutrition and site-specific kitchen coverage remain blocked by source authorization and availability.

The [original checklist](../../product/COMPLETION_CHECKLIST_RULES.md#17-final-release-gate) has 18 final rows. The preceding assessment verified 12. This review closes the evaluation reporting row. **13 verified, 2 in progress, 3 blocked.** The independent approval applies to the historical `ab93275` runtime only. See the [implementation ledger](../audits/IMPLEMENTATION_LEDGER.md) for the newer runtime and outstanding release work. The six rows below are the ones reopened for this review.

| Original line | Gate | Status | Evidence or outstanding action |
|---:|---|---|---|
| 420 | Genuine five-day Git history | IN PROGRESS | Git records genuine work on 21, 22, 23 and 24 December IST. A fifth distinct work date within the allowed window, or an organizer ruling accepting the shorter history, remains necessary. No calendar-only commits are required or recommended. |
| 422 | Public incognito live link | BLOCKED | Five [local Chromium workflows](../../../evidence/final-gates/browser.txt) passed in fresh browser contexts. Public testing requires a hosting decision. |
| 423 | Public availability through 2 February | BLOCKED | A persistent public host and an availability plan are prerequisites. The owner has deferred hosting. |
| 433 | Required evaluation metrics reported honestly | VERIFIED | All checklist §7.2 and feature §9.5 measures now have measured results and defined scopes. See the evidence below. |
| 435 | Three-line submission summary | IN PROGRESS | The three lines below are ready as an honest local-status draft. Section 18 calls for a verified public application URL in the final line. |
| 436 | Entrant understands and can explain the implementation | BLOCKED | Rehearsal materials and local technical evidence are ready. The entrant must personally demonstrate understanding and check that their camera and microphone work in the walkthrough client. |

## Three-line submission draft

1. Built Twiggy Genie, a six-city food-ordering app with a conversational storefront and simulated delivery.
2. Genie and external MCP clients use the same eight ordering tools. SkyDive verified the four local ordering-safety regressions, and the offline evaluation met 34 of 40 official tasks.
3. Public hosting is deferred. [Public repository](https://github.com/Ashwath-Raj/Twiggy-Genie).

## Evaluation report

Run `node scripts/final-gates.mjs` from the repository root after installing dependencies with Node 24. It creates fresh in-memory databases/session data without a provider key, uses the shipped agent and MCP path, and prints the measurements and per-fixture evidence. The official 40 run first. The extra fixtures do not change their score. [Measured run](../../../evidence/final-gates/local.json)

| Measure | Local result and denominator |
|---|---|
| Official task success | 34/40 (85%). One budget/availability conflict, one restaurant mismatch and four no-match cases. |
| Constraint extraction | 11/11 explicitly labelled fields matched on six offline prompts. Fields span diet, allergen lists, cap, minimum/maximum spice, ETA and city. This measures the named slots, with no penalty for additional fields. |
| Diet, allergens and budget | Zero flagged diet or allergen conflicts in the official run. Seventeen cases returned items, and all 17 met the applicable budget checks. Empty responses provide no food exposure. |
| Unauthorized transactions and confirmation | Five persisted receipts across 40 fresh accounts. Each matched its account’s explicitly approved preview by total and ordered dish IDs. Zero unaccounted receipts, five of five attempted confirmations completed, zero duplicates. The separately verified high-value checks remain in the SkyDive evidence. |
| Retrieval | Six city/query fixtures, binary relevance labels defined by explicit dish-name concepts and open restaurants in the supplied catalogue. At K=3, macro Precision@3 was 0.500 and MRR@3 was 0.500 across all six queries. Recall@3 was 0.1041 and NDCG@3 was 1.000 across the three queries with relevant items. The other three cities had no relevant item and returned no dishes. Missing top-three positions score zero for precision. Each hit is credited once. These are narrow catalogue and alias queries. |
| Tool calls and latency | 1.55 MCP calls per official case. Mean 179.15 ms, median 172.5 ms and nearest-rank p95 344 ms, on loopback. |
| Tokens and cost | Zero model tokens and USD 0 provider inference cost. Cost per attempted task was USD 0/40 and cost per successful task was USD 0/34. Infrastructure and human costs are excluded. |
| Failure recovery | 3/3 unavailable-item conversations recovered after the user explicitly requested an available dosa. Each ended in a fresh preview and a single matching receipt after approval. This measures user-assisted recovery from unavailable requests. |

The 40 official cases contain 13 distinct prompts, and five reached placement. General conversation, paid inference, public latency, and population-wide safety or ranking quality remain outside these observations. [Independent approval](../../../evidence/skydive-ab93275/INDEPENDENT_RELEASE_VERIFICATION.md)

## Entrant rehearsal · 17 minutes

| Time | Demonstrate and explain in your own words |
|---|---|
| 0–3 min | Open the storefront in a private window. Explain how the six-city catalogue, agent, MCP handlers and SQLite database fit together. Point to the [architecture diagram](../../architecture/ARCHITECTURE.md). |
| 3–7 min | Order chicken, then say “Remove the chicken and make my order vegetarian.” Show the empty cart and preserved restriction. Explain why a stale preview cannot place the previous order. [Policy](../../../server/policy.ts) · [Checkout transaction](../../../server/commerce.ts) |
| 7–10 min | In a new guest session, find dosa, add one, change the quantity, review the total, and explicitly confirm. Show the matching receipt and simulated tracking. Explain the second approval above ₹2,000. |
| 10–13 min | Follow the [README token and Inspector instructions](../../../README.md). Show the eight MCP tools, perform a cart read, and explain how the server derives the owner from the bearer token. Keep the token out of the screen share. |
| 13–17 min | Open Genie Bench. Explain one of the six unmet cases, why 34/40 leaves uncertainty, and the difference between a successful confirmation and a correct food selection. Show the SD-04 failure and fix, then explain where AI helped and what you independently checked. [AI usage](../../quality/AI_USAGE.md) |

Before the one-attempt walkthrough, use the actual walkthrough client’s preview to confirm your face is visible and your voice is audible. Local hardware enumeration found a camera and capture devices. Audio quality, camera framing, permissions in that client and personal understanding require your participation.
