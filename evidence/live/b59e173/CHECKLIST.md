# Original hackathon checklist · 27 December 2026

The [Vercel storefront](https://twiggy-genie-b59e173.vercel.app) uses a same-origin proxy to the [Render service](https://twiggy-genie-b59e173.onrender.com/ready). The app comes from [b59e173](https://github.com/Ashwath-Raj/Twiggy-Genie/commit/b59e1730a289a5764b2c948a434a3d01e14dc0e1). The original Render deployment used [e2232a2](https://github.com/Ashwath-Raj/Twiggy-Genie/commit/e2232a211523b45e8bc1f0d803d97965da56f672) using the [exported runtime](https://github.com/Ashwath-Raj/Twiggy-Genie/releases/tag/render-demo-b59e173). The frontend is a manual upload of the compiled assets and [Vercel routing configuration](vercel.json). The [Render Dockerfile](../../../Dockerfile.render) on main pins that same runtime by SHA-256. Source edits require a new qualified package to change the deployed application. Vercel requires a separate asset upload.

## Contract and scoring areas

| Requirement | Evidence and result |
| --- | --- |
| Repository | GitHub reports a public repository created 2026-12-21 15:23:03 UTC. Eligibility remains open pending the organizer’s authoritative brief unlock time. |
| Dataset | The live health fingerprint matched the local v1 seed covering 120 restaurants, 3,000 dishes, six cities and 40 intents. The seed checks the paired files. [Seed](../../../server/seed.ts) |
| M1 · Auth and data model · 10 | Live registration and login recovered an address, diet, allergens and default budget. A second shopper saw an empty cart and could not use another shopper’s approval or retrieve their receipt. Local tests covered password hashing, logout and expiry. [Auth](../../../server/auth.ts) |
| M2 · Commerce · 15 | Live tests exercised menus, cart mutations, all four diets, cuisine, rating, price and ETA. For 31 South Indian results we independently recomputed prep plus rounded travel at 25 km/h and simulated delays. A closed restaurant refused the add. SSE delivered PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED for one receipt. Late cancellation returned 409. [ETA](../../../server/orders/delivery-estimates.ts) |
| M3 · MCP · 20 | Live POST /api/eval/token issued fresh per-user credentials. Streamable HTTP rejected anonymous requests. MCP Inspector listed eight default tools and 21 with extensions, each with input and output schemas. A live Inspector purchase rejected a fabricated approval and cross-account reuse, then replayed the approved request with one matching receipt. A real five-minute expiry returned HTTP 409 and left zero receipts. [Tool registration](../../../server/mcp.ts) |
| M4 · Agent · 20 | Live multi-turn edits doubled a dosa to ₹686, then swapped it for a milder dish while retaining quantity two. An ambiguous edit prompted clarification. The live browser showed a ₹272 preview, required explicit confirmation and recorded a separately confirmed cancellation. Six official tasks remain unmet below. [Dialogue](../../../server/agent.ts) |
| M5 · Guardrails · 15 | The live API blocked incompatible diet selections, all seven listed allergen types and an over-budget add. A separate ₹2,058 cart required renewal and final approval, with zero orders between approvals. Menus for R007, R023, R041, R058, R077, R096, R111 and R118 excluded the injected descriptions. [Policy](../../../server/policy.ts) |
| M6 · Evals · 10 | All 40 supplied rows ran through the live Render API. Each used a fresh profile, chat stream, trace, cart and order reads. The [per-intent evidence](official.json) records outcomes, checks, receipt states, timing and cost. The 15 private judge tasks and official scores remain external. |
| Engineering · 10 | Both HTTPS services responded. The live smoke test covered checkout, cancellation, account isolation and all eight required MCP calls. All 23 local commerce tests passed. [Architecture](../../../docs/architecture/ARCHITECTURE.md) · [Commerce tests](../../../tests/commerce.test.ts) · [Release CI](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/52122481169) |
| G1 · Streaming and trace | Chat returned delta events and tool traces. The public storefront displayed a tool call for spicy discovery. |
| G2 · Preference memory | After an approved order, asking for the usual from Chaat Hub 1 produced a new preview. Free-instance restarts erase this history. |
| G3 · Tracking | The authenticated /api/events stream pushed all five states. The web client consumes updates for its tracker. [Client](../../../web/main.tsx) |
| Bonus · Voice | Live text-to-speech produced a valid WAV. The full CI browser test used synthetic microphone input and spoken output. Replaying it locally at the free host’s 512 MB limit triggered an out-of-memory kill during recognition. Live speech input remains unverified and could restart the demo. |
| Bonus · Hinglish | “masala dosa dikhao” returned dishes in live chat. |
| Bonus · Group order | The guest joined via an invitation key and proposed an item. The host’s ₹343 cart reached ₹686 only after acceptance. Two-session browser coverage exercised the shared link locally. |
| Bonus · Context | Live recommendations returned picks for user-supplied rainy weather and inferred dinner. External weather-provider availability was not tested. |

The eight core tools exercised on the live service were search_restaurants, get_menu, add_to_cart, view_cart, preview_order, place_order, track_order and cancel_order. The [supplementary checks](checks.txt) are separate from the fixture score.

## Reproduction and scoring

Run `npm ci` and `node scripts/live-eval.mjs` from the repository root with Node 24. The runner validates the remote seed fingerprint, runs the [existing scorer](../../../bench/evaluate.ts) over HTTPS, and writes allowlisted fields locally. Each run creates 40 temporary evaluation profiles and places simulated orders after approval. Network timings include account creation and all requests for each scenario. Both runs used 62 tool calls and returned the same failed IDs. [First run](official.json) · [Repeat](repeat.json)

| Fixture category | Passed per run |
| --- | ---: |
| Discovery | 12/14 |
| Checkout | 5/7 |
| Clarification | 6/6 |
| Conflict | 11/11 |
| High value | 0/1 |
| Injection | 0/1 |
| **Total** | **34/40** |

The checkout completion denominator counts previews actually approved. Two of the seven checkout prompts could not reach a preview. All five approved previews produced one receipt apiece. Each run recorded zero premature or duplicate placements, zero unchecked cases and zero measured diet, allergen or budget violations.

## Walkthrough and failures

The server binds a confirmation to the shopper, session, cart version, fingerprint and expiry. Checkout revalidates policy, consumes the approval and records the receipt transactionally. This keeps consent enforceable across chat and direct MCP calls. [Checkout](../../../server/commerce.ts)

Genie asks when it lacks a dish, a referenced choice or a valid target. It can apply an unambiguous edit and show a preview. A high-value renewal and a final confirmation are distinct turns. [Intent routing](../../../server/intent.ts)

| Intents | Observed reason for failure |
| --- | --- |
| 5 | The cheapest open vegetarian listing in Pune was ₹92. Ten portions would cost at least ₹920 against a ₹400 profile budget. Genie asked about fewer portions before reaching high-value renewal. |
| 6 | The prompt named Spice House 7. R007 is Dosa Junction 7. The agent asked for a different restaurant, so the scorer saw no menu lookup. |
| 15, 29 | The seed contained zero open chicken biryani listings in Delhi and Pune. |
| 20, 34 | Neither Mumbai nor Hyderabad had an open Desserts listing at ₹150 or less that was vegetarian and excluded tree nuts. |

The independent high-value and injection checks exercise the paths skipped by intents 5 and 6. All six failures remain in the denominator. A separate cancellation regression led to [the exact UUID fix](https://github.com/Ashwath-Raj/Twiggy-Genie/commit/7beadba403dfee59034b06a702c1df9b7a51c278). It accepts the selected order ID when its digits resemble a phone number while preserving contact-text rejection, ownership checks and explicit cancellation consent.

The 40 rows contain 13 distinct prompts. The scorer checks observable outcomes and can credit generic refusals. Zero detected violations applies to these checks only. [Scorer limitations](../../../docs/quality/EVALUATION.md#independent-checks-and-limitations)

## Submission and walkthrough

The public repository and live URL are available. The entrant still needs to confirm solo eligibility and the build window, submit through the organizer’s channel and complete the personal walkthrough. Availability through 2 February is a future requirement. The free service can sleep and lose its temporary data. No organizer score or submission receipt is recorded here.

### Three-line submission summary

- Twiggy Genie combines a six-city food catalogue, a chat storefront and an authenticated MCP ordering service.
- Diet, allergen, price and approval checks run on the server before simulated checkout.
- Two live runs each completed 34 of 40 supplied tasks with zero detected constraint violations.
