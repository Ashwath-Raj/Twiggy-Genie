# Release status

This is the evidence ledger for the supplied [feature vision](features.md), [release checklist](completion_checklist_rules.md) and [problem statement](problem_statement.md). The source checklist is retained verbatim. A verification claim here is limited to the path and evidence listed.

| Area | Status | Evidence or boundary |
| --- | --- | --- |
| Original v1 data and validation | VERIFIED | 120 restaurants, 3,000 dishes, 40 intents, paired CSV and JSON, repeatable imports. See [seed](server/seed.ts) and [test log](evidence/integration.txt). |
| Commerce API, passwords, sessions and ownership | VERIFIED | Local HTTP tests for registration, login, logout, token expiry, foreign IDs and separate carts and profiles. |
| Dietary rules and limits | VERIFIED | Tests for all four profiles, every source allergen, blocked items, manual edits and price changes. Only explicit metadata is available. |
| Preview, approval, fraud and replay checks | VERIFIED | Five-minute expiry, renewed approval above ₹2,000, concurrent replay, stale and foreign previews. Six concurrent requests yielded one receipt. |
| Remote protocol and eval token contract | VERIFIED | SDK client and MCP Inspector CLI 2.20.0 against a local Streamable HTTP server. All eight tools invoked. See [package checks](evidence/packaged.txt). |
| Genie web flow | VERIFIED | Fresh desktop and mobile Chromium sessions, real tools, edits, checkout, order tracking and cancellation. [Browser output](evidence/browser.txt) and [mobile view](evidence/mobile.png). |
| Live order lifecycle | VERIFIED | [Default-speed event stream](evidence/live-events.txt) shows all five statuses. Cancellation and invalid transitions also tested. |
| Group suggestions | VERIFIED | Two isolated browser sessions, host acceptance, guest isolation and diet rejection tested. Invites authorize proposals only. |
| Indexed benchmark and regression detection | VERIFIED | [Full record](evidence/official.json), lookup, filtering, trace viewing and comparison tests. Six scenarios remain unmet. |
| Retrieval and preference memory | IN PROGRESS | Metadata filters, local spelling and alias retrieval, recent orders, usual-order path, remembered spice, cuisine, spend and dislikes implemented. No independent ranking-quality study or long-term memory deletion UI. |
| Free-form understanding and multilingual input | IN PROGRESS | Bounded English commands and selected Hinglish terms. Unusual phrasings can be misunderstood. Optional model path has no hosted verification. |
| Voice input and read-aloud | IMPLEMENTED — UNVERIFIED | Controls use browser speech APIs where available. Microphone permission, local voices and speech accuracy were not tested. |
| Diagnostics | VERIFIED | Sanitized structured events, per-turn tool summaries, timing and synthetic execution records. |
| Dockerfile and hosted CI | VERIFIED | [GitHub Actions run 50838518709](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/50838518709) on commit `96ee465` built the image, ran 18 tests, started with a named volume, passed five browser workflows, restarted and reran 40 official scenarios. The runner was temporary. |
| Portable Linux AMD64 archive | VERIFIED | Crane validated the archive. Its exported filesystem served the app in an isolated root with packaged Node 24.24.0. Chromium, Inspector and restart checks ran against this instance. Loading this separate tar with Docker Engine remains unverified. |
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

## Three-line handoff

1. Twiggy Genie connects a conversational food-ordering UI, authenticated Commerce API and eight Streamable HTTP MCP tools across six cities.
2. The local reference run passed 34 of 40 official scenarios, with zero measured constraint violations and five successful approved checkouts.
3. [Public repository](https://github.com/Ashwath-Raj/Twiggy-Genie) · Container prepared · Public hosting pending.
