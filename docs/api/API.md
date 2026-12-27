# Commerce and MCP contracts

JSON requests use `Content-Type: application/json`. Protected routes require `Authorization: Bearer <token>`. Session ownership comes exclusively from that header. Unknown fields fail strict validation. Typical HTTP errors include 400 for bad input, 401 for invalid or expired sessions, 403 for unapproved browser origins, 404 for missing or foreign orders, 409 for policy conflicts and 429 for rate limits. Errors use an `error` object with `code` and `message`. The SDK can return a protocol validation error before a tool handler runs.

## Sessions and profiles

- `GET /health` returns readiness and the import fingerprint.
- `POST /api/eval/token` requires exactly `diet`, `allergens`, `city`, `budget` and returns `{"token":"..."}`. Every call creates a new profile with a 24-hour session.
- `POST /api/register` takes `email`, `password` and `profile`. `POST /api/login` takes the same email and password. Both return a token with a seven-day session. `POST /api/logout` revokes the current session.
- `GET /api/profile` reads your profile. `PUT /api/profile` replaces it, invalidates previews and chat context, and returns the profile plus any removed cart lines. An incompatible diet or city drops affected items. A saved budget below the remaining total clears the cart. Profile edits do not clear current-order limits.
- `GET /api/memory` gives bounded preference statistics. Turn off the profile’s `memory` flag to stop using order history for ranking and usual-order lookup.

| Profile field | Accepted values |
| --- | --- |
| diet | `veg` allows only veg, `jain` requires veg and jain_friendly, `eggetarian` permits veg and egg, `nonveg` permits all three types |
| allergens | Array of `dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy`, `tree_nut` |
| city | Bengaluru, Mumbai, Delhi, Hyderabad, Chennai or Pune |
| budget | Positive rupee amount up to 1,000,000. Hard per-order cap |
| Other profile fields | Outside the eval endpoint, optional `name`, `addresses` (up to six objects with label, lat and lng), `dislikes` (up to 30 strings), `memory` (boolean) |

## Tools

The official SDK serves eight core tools over stateless Streamable HTTP at `/mcp`. Use `/mcp?extensions=all` for all 21 tools. A [local stdio bridge](CLIENTS.md) forwards to the same server. Initialize normally and use `tools/list` to fetch live JSON Schemas. Results contain structured content and a text serialization. Domain errors set `isError`. The corresponding HTTP routes below are all POST and accept the same input.

| Tool | API route | Arguments and result |
| --- | --- | --- |
| `search_restaurants` | `/api/restaurants/search` | Optional filters. Returns restaurants, eligible dishes, count and exclusion explanations. |
| `get_menu` | `/api/menu` | Required `restaurant_id` such as R001 plus filters. Returns restaurant and filtered dishes. Closed menus can be inspected. |
| `add_to_cart` | `/api/cart/items` | Required `dish_id` such as D0001. `quantity` defaults to 1. `mode` is add or set. Set zero to remove. Optional `replace_dish_id`, `max_total`, and `also` array of additional dish_id/quantity lines. Atomic. |
| `view_cart` | `/api/cart` | Empty object. Returns version, items, subtotal, delivery_fee, tax, discount, total, ETA, destination, limits and optional blocked reasons. GET also accepted. |
| `preview_order` | `/api/orders/preview` | Empty object for first preview. Returns cart, `confirmation_id`, `expires_at` (Unix ms), `requires_renewal`. |
| `place_order` | `/api/orders` | Required `confirmation_id`. Returns one order with `order_id`, receipt and status. |
| `track_order` | `/api/orders/track` | Required UUID `order_id`. Returns simulated current order. |
| `cancel_order` | `/api/orders/cancel` | Required UUID `order_id`. Only PLACED and ACCEPTED can be cancelled. |

Search accepts `query`, `city`, `cuisine`, `restaurant_id`, `diet`, `exclude_allergens`, `min_price`, `max_price`, `min_rating` (restaurant), `min_dish_rating`, `min_spice`, `max_spice`, `max_eta`, `max_prep`, `open_only`, `limit` (1–100) and `sort` (recommended, rating, price, eta or prep). Times are minutes. Searching another city is allowed. A simultaneous restaurant ID and city must both match. Structured menu filters can tighten effective policy. Adding requires a matching profile city. There are no additional charges. Only one restaurant can supply a cart and each dish has a maximum quantity of 100.

An HTTP relative cart edit can include `Idempotency-Key` on `POST /api/cart/items`. Replay the same key and body within 24 hours to read the current cart without a second edit. A successful replay sets `Idempotency-Replayed: true`. Reusing the key with different inputs returns 409. For MCP or a browser quantity control, repeat an absolute `mode: "set"` edit to the same quantity. See the [commerce workflows](../modules/COMMERCE.md) for operating hours and preview revocation.

### Shared order restrictions

`GET /api/cart` and `view_cart` include `limits` with `diet`, `allergens`, `budget`, `unresolved` and an optional `perItemPrice`. An order-level cap of zero keeps the cart readable and prevents spending. The profile budget remains positive. A ₹400 per-dish limit with a ₹900 budget allows two ₹272 dishes and rejects four. Quantity changes and checkout recheck both constraints. The receipt retains the limits applied at placement. An optional `blocked` reason on the cart or a line indicates a conflict after a restriction or catalogue change. Remove conflicting lines by setting quantity to zero. Positive edits must leave a valid cart. Totals use `subtotal + delivery_fee + tax - discount`. Current adjustments are zero. A passed `max_total` can further restrict a write. A client cannot raise the active limit, choose a user or supply prices.

A chat declaration tightens the authenticated account’s current order even if the accompanying edit fails. All logins share the cart and active limits. Saved exclusions survive temporary reset. `POST /api/order-policy/reset` accepts `{"version":7,"confirm":true}` using the current cart version. It requires an empty cart and clears temporary limits, dialogue, approvals and pending host collaboration state. Stale versions return `STALE` and a populated cart returns `NOT_EMPTY`. Successful placement also ends that order.

### Approval protocol

Use the same bearer that requested review. Every new preview supersedes the account’s prior ticket. Show the returned item quantities, destination, total and estimated time. Ask for explicit approval. For totals above ₹2,000 first ask the user to approve the high value. Call `preview_order` again with `{"renew_confirmation_id":"<first ID>"}`. Show the renewed preview and ask again. Only the newest ID can be placed. Renewal cannot increase either budget. The server rejects stale, foreign or consumed references with `INVALID_CONFIRMATION` or a current policy error such as `BUDGET` or `RESTRICTED`. Resolve the conflict and request a fresh preview. Any edit or expired ticket requires starting over. If a placement response is lost, check order history before taking another action. An external assistant is responsible for collecting the human’s consent. The service can verify the ticket exchanges. The human interaction in another app is outside its control.

### Additional routes

- `GET /api/dishes/:id` returns current metadata and any dietary exclusion. `GET /api/orders` returns the last 100 orders.
- `POST /api/chat` accepts `{"text":"Preview order"}` and streams intent, tool, delta, reply or error events. A review returns `action_id` only in that live reply. Display its cart. After explicit approval send `{"text":"Confirm order","action_id":"<from displayed reply>"}` using the same login. For a high value use `Approve high total` first, then the new ID with `Confirm order`. Cancellation has its own action. Discard the prior ID when a newer reply arrives. Never retrieve an ID from a different window or log it. Text alone cannot redeem an approval.
- `GET /api/chat` reads up to 12 recent turns without actionable identifiers. `DELETE /api/chat` revokes approvals and drops dialogue while order limits persist. After restoration request a fresh preview.
- `GET /api/events` streams the latest five orders, cart version and pending proposals. Use authenticated fetch. This stream stays open.
- `POST /api/invite` returns a host invitation key for the cart restaurant. `POST /api/group` takes the key. `POST /api/propose` takes key, dish_id and quantity. Only the host can send `id` and `accept` to `POST /api/decide`. Invitations and proposals expire in one hour.
- `GET /api/runs` and `GET /api/runs/:id` expose synthetic evaluation records only. Query with `baseline`, `q`, `category` and `status` (1 or 0). No customer transcripts are indexed.

## Workspace APIs

All workspace operations require an authenticated bearer. `GET /api/access` returns platform access and restaurant assignments. `POST /api/memory` accepts an explicit `{kind,value}` preference. `GET /api/memory` includes learned and corrected facts with receipt provenance and revision history. `PUT /api/memory/:key` accepts a catalogue value or numeric preference in `{value}`. Delete one fact with `DELETE /api/memory/:key` or clear all learning with `DELETE /api/memory`. Financial receipts stay available in order history.

Restaurant operators read `GET /api/operations/:rid`, edit restaurant details with PATCH, create menu entries with POST to `/menu`, edit entries with PATCH to `/menu/:did`, and set finite or unlimited stock with PUT to `/menu/:did/stock`. Queue transitions use POST to `/orders/:oid` beneath the restaurant route. Mutations generate restaurant-scoped audit events.

`POST /api/voice/transcribe` accepts little-endian mono 16-bit PCM at 16 kHz, up to 30 seconds, with an optional `X-Speech-Language` of `en-IN` or `hi-IN`. The Hindi/Hinglish mode produces an editable Romanized draft with names preserved when the model recognizes them. `POST /api/voice/speak` accepts `{text,lang}` and returns WAV audio. Food discovery, group, planning and operator experiment contracts are linked from [product verification](../archive/historical-status/PRODUCT_VERIFICATION.md).


## Astra local application contracts

- `POST /api/plans` and MCP `generate_meal_plan` accept an optional `Idempotency-Key` header. Replays return the existing account-scoped plan. The plan accepts one to fourteen days and optional `constraints.portions`, `constraints.maxPrep` and `constraints.maxRepeats`.
- `POST /api/shared-groups` and MCP `create_group_order` accept the same header. A successful creation returns an invitation once. A replay returns the existing group and `replayed: true`. The organizer can renew the invitation while the group is open.
- `POST /api/orders/recover` accepts a prior `confirmation_id` and returns its persisted owned receipt, when available. Recovery reads the order created by the original confirmation.
- `GET /api/spending` accepts `period=day|week|month`, optional `date` in India and optional `extra` INR. The response includes personal spending, planned slots, forecast method, empirical range and the comparison scenario.
- `POST /api/voice/sessions` starts an authenticated 16 kHz PCM session. Send even-length little-endian audio using `PUT /api/voice/sessions/:id/chunks/:sequence`, starting at zero. `POST …/:id/finish` supplies the expected chunk count. `GET …/:id` returns provisional or final transcription and `DELETE …/:id` discards state. Sessions accept up to 30 seconds.
- `POST /api/discovery/menu/document` accepts a multipart upload with one PDF or ordered images in repeated `page` fields. Upload caps are 4 MB per file, 12 MB per request and five pages. `save=1` stores the OCR text and regions in an owned draft. Restaurant operators publish reviewed whole-rupee INR prices through the scoped draft publication route.
- `POST /api/recovery/code` requires an authenticated member's current password. `POST /api/recovery/reset` requires email, the saved code and a new password. A successful reset revokes prior sessions and authorizations.
- Platform operators use the Bench suite, Digital Twin and Control Room endpoints to capture evaluation context, replay matching builds and rebuild the canonical catalogue's derived projection. `POST /api/bench/suites/run` accepts `name`, `profile`, optional `baseline`, `minimumPassPercent` and either `cases` (official IDs) or `authored` (a synthetic dataset). An authored case takes `text`, `profile`, optional `followups` and `assert` containing `reply`, `receipts`, optional `dish` and optional `tool`. `POST /api/bench/replay` takes `runId` and optional `id` for a previously captured suite. Authored runs, archives and comparisons are visible to platform operators.
- `POST /api/chat` optionally accepts a stable UUID `request_id`. Repeating the same ID, request and session returns the recorded outcome without applying a second mutation. `GET /api/chat/requests/:id` exposes owner/session-scoped task progress. An interrupted request with an unknown write outcome returns HTTP 409 on retry. Use the current cart or orders to inspect committed state. The recorded response contains no live approval token. Request journals expire after 24 hours and are cleared with the conversation or session.
- `POST /api/plans` and the meal-plan MCP tool accept `constraints.participants` containing distinct names, diets and allergen lists. The shared dish must fit every member. A prepared direct or scheduled draft applies the combined restrictions through the order policy before checkout. The meal plan creates no order until the shopper confirms the resulting preview.

[Current application audit and verification](../archive/audits/ASTRA_COMPLETION_REPORT.md).

### Mutation and forecast evidence

Reminder creation, reminder actions and acknowledgements, reminder settings, preference updates, shared group joins and transitions, and the two absolute MCP cart edits accept an `Idempotency-Key`. The same account and operation can retry a recorded input within 24 hours. A changed input returns `IDEMPOTENCY_CONFLICT`. Group invitation renewal returns plaintext only on creation. Replay returns the current owned group or cart without repeating the action. Preview approval remains a separate session-bound operation.

Spending responses include `forecastBacktest` with the number of closed historical windows, scored windows, mean absolute error and interval hits. The estimate uses comparable weekday windows and abstains with sparse history. Four recent windows consistently outside the older interquartile range can shift the estimate. Backtests use only history available before each evaluated origin and preserve the existing account and local-day boundaries.

`POST /api/chat/requests/:id/resume-reads` refreshes eligible planning reads and explicitly corrected discovery, cart and order reads for an interrupted request owned by the current session. A read waits for its recorded prerequisite to finish successfully. Checkout and other uncertain writes remain behind their existing authorization and approval boundaries.

## Catalogue publication and recovery

Platform operators can submit structured INR catalogue records to `POST /api/catalogue/versions`. Provide `restaurantId`, an optional new `restaurant` record, a `source` with `kind` and `reference`, and `dishes` with prices, preparation times, dietary declarations and initial `stock`. The version detail endpoint returns staged inputs, a fingerprint and the audit trail. Call `POST /api/catalogue/versions/:id/actions` with `action` set to `approve`, `publish` or `rollback`, the reviewed `fingerprint` and `acknowledge: true`. Unverified menus use zero stock and stay in the operator journal. Publication and withdrawal retain identifiers and historical receipts.

`GET /api/simulation/jobs` lists the authenticated operator’s durable scenario jobs and completed arm counts. A scenario may supply two to four distinct `restaurants` in the shopper’s city in place of a single catalogue `dish`. Each restaurant runs the same timeline in isolation. Startup resumes unfinished arms when the build, catalogue and operator match.

`PATCH /api/chat/requests/:id/tasks/:task` accepts `text` and the current `revision`. It changes an editable task owned by the current session. The supported corrections include discovery, a restaurant menu, planning and an ordinal choice from a completed search or menu. It preserves the dependency link and audits the revision. `POST /api/chat/requests/:id/resume-reads` also inspects the transaction receipts of eligible meal-plan writes. Interrupted chat checkout is reconciled by matching the recorded account and preview digest to a persisted order. A match exposes the saved receipt and never repeats placement.

After the user reviews a corrected selection, patch the same task with `{"action":"prepare-selection","confirm":true,"review":"<64 lowercase hex characters>","revision":1}`. Supply the actual `selected.review` and current task revision from the request. The proof binds the choice, price, restaurant, policy and cart state. A stale edit requires a new review. An identical successful retry returns progress without adding twice. This is approval to add to the cart only. Checkout still requires preview and explicit confirmation.

Platform operators may use `GET /api/control/workflows/:id/investigation` for a workflow created by their own account and session. This joins actual request, task, model invocation, experiment, policy, receipt and linked Twin records. An absent counterpart stays absent. A different session or account gets 404. Operator summaries omit foreign receipt details. Invocation cost is nullable when the observed model or pricing is unknown.

`POST /api/bench/suites/run` accepts one of `cases`, `authored` or `moduleCases`. Module fixtures contain a synthetic `profile`, `name`, `steps` with typed `fixture` and scalar `expect` assertions, and a final `receipts` count. Use the [module fixture contract](../../bench/modules.ts) for the available adapters and input types. Captured cases use the existing run journal and comparison/replay endpoints.

`Idempotency-Key` applies to commerce mutations, plan edits and staging, reminder operations, shared groups, stock and other keyed operator operations. The same key with a changed payload returns HTTP 409. A repeated preview key returns `PREVIEW_ALREADY_ISSUED`; review the current cart and submit a new key if the one-time preview response was lost. For keyed placement, retry the same operation or recover the owned receipt using `/api/orders/recover`. A key expires after 24 hours and a subsequent call is a new request subject to normal consent and state checks. The [route and tool registry inventory](../../tests/mutation-contract.test.ts) lists the current coverage.

### Interrupted workflows, historical Bench runs and meal-plan spending

- `POST /api/chat/requests/:id/resume-meal-draft` accepts `{"task":2,"confirm":true}` for the signed-in owner of an interrupted workflow at revision zero. Include the current `revision` after edits. The save requires a pending meal-plan draft task, completed dependencies, a matching effective policy and an eligible workflow less than 24 hours old. The operation reuses the allocated task key and records the saved draft and task result together. It creates a draft without placing an order or changing the cart. Unknown or in-flight writes require reconciliation.
- Platform operators can pass `"catalogueVersion":{"id":"<catalogue-version-uuid>","action":"publish"}` to `POST /api/bench/suites/run` using the catalogue version UUID and action `publish` or `rollback`. The version detail endpoint returns available snapshots. When the selector is omitted, the suite captures current operational catalogue rows. Replays restore those rows and the catalogue clock in a private worker. Existing suites without a snapshot retain legacy seed-based replay. Standalone suite comparisons require equivalent capture context.
- `GET /api/spending` includes `plannedVersusActual` for purchases linked to a prepared meal slot. It compares the saved estimate against the receipt item price up to the original planned quantity, separates unplanned extras, and groups purchased slots by plan. Removing the planned dish detaches the slot. Receipts created by older builds retain their original exact-cart comparisons. The period and signed-in account scope apply to every receipt and aggregate.

### Retrying previously unkeyed mutations

The browser attaches `Idempotency-Key` to the business writes listed in [the browser route registry](../../server/browser-mutation-routes.ts). It stores the key and its age in session storage under a digest of the authenticated session and request. Failed transfers keep the key for the same input after a page reload. The browser does not store the submitted payload or uploaded file. An authenticated API client can send its own key. Keys are scoped to the account and operation and retained for 24 hours. A changed valid request under the same key returns `IDEMPOTENCY_CONFLICT`. Authentication and operator checks still apply on replay.

Synchronous operations save the acknowledgement in the transaction with the change. Legacy group decisions acknowledge the original decision and return the current host cart. Food import dry-runs and media searches that do not save a draft remain read-only. Media replay returns the original private draft ID with a fresh policy-filtered discovery result. It cannot recreate a draft removed by its owner. Twin launch and replay save the job ID at creation, and a repeated call can observe the original journal and report through restart.

For Bench runs, experiments, projection rebuilds, and saved media requests, the server reserves a key before starting work. A completed result reuses its stored reference. An interrupted operation without a recorded completion returns `UNCERTAIN_MUTATION` instead of automatically starting again. Operators should inspect the existing run, index, or draft state.

### Historical reviewed food evidence for Bench

New catalogue snapshots capture the active reviewed recipe projections, ingredient aliases, provenance, and reviewed-evidence policy flag used by checkout and discovery. Raw supplier submissions and authenticated shopper state stay out of snapshots. Replays still require a compatible application build and runner. Select `food-evidence` in a module suite to inspect ingredient-to-dish provenance through the ordinary scoped graph endpoint. Earlier operational snapshots did not record these fields.

Captured Bench runs store application, dependency and installed text-model fingerprints in `context.components`. A mismatch or a legacy capture without these fields returns `REPLAY_CONTEXT` on captured replay. Existing report reads remain available.

### Bench regression inputs

The operator suite endpoint supports a separate reviewed regression with `review` containing `run`, `caseId`, `approved: true` and a reason of 8–240 characters. Submit one authored or module case with the original failed inputs and reviewed expectations. The new context records the source case, reviewer and review time. Historical results remain intact.

The isolated `checkout-protocol` fixture uses Bengaluru, vegetarian, gluten exclusion, ₹500 and one expected cancelled receipt. The `memory-cycle` fixture takes two catalogue dish names as `original` and `replacement`. A retrieval fixture accepts distinct relevant dish IDs in `relevant` and an optional positive cutoff `k` (default 5). Comparisons group ranking results by cutoff. Promotion requires a fresh experiment after a version change, including rollback. Comparisons predating the evidence digest remain readable.
