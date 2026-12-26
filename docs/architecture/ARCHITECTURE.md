# Architecture

The [local product guide](../archive/historical-status/LOCAL_PRODUCT.md) documents the scoped graph projection and the SQLite reminder inbox, OCR review records and timezone-aware restaurant schedule.

## Runtime

```mermaid
flowchart LR
  W[React browser] -->|JSON, SSE| A[Express commerce and chat routes]
  A --> G[Genie dialogue state machine]
  G -->|SDK client over loopback HTTP| M[Authenticated /mcp]
  X[External MCP client] -->|Streamable HTTP| M
  M --> T[Typed tool registry]
  A -->|Catalogue and cart routes| T
  G -->|Optional food hints only| L[OpenAI structured extraction]
  T --> P[Catalogue and transaction policy]
  A --> P
  P --> DB[(SQLite WAL)]
  I[Paired v1 import] --> DB
  S[Order simulator] --> DB
  B[Official benchmark] -->|Fresh session per case| A
  B --> DB
  A -->|Indexed case lookup| DB
```

One Node 24 process runs the compiled React UI, REST API, SDK transport and simulator. `server/app.ts` owns HTTP authentication, origins, limits, error translation and route composition. `server/mcp.ts` registers eight mandatory typed operations and supports thirteen opt-in extensions. The agent calls them through a real Streamable HTTP client. REST handlers call the same definitions directly. The order history and user memory lookups help resolve references before calling the relevant tools. See [the API contract](../api/API.md).

SQLite is authoritative for users, menu availability, inventory, order receipts, group allocations, memory and permissions. The application builds an embedded PostgreSQL index with pgvector from eligible catalogue families. PostgreSQL text search and vector similarity supply candidates for fusion and reranking. An eligibility check against SQLite runs again after inference. The application targets one persistent instance. Horizontal scaling would require coordinated writes, shared rate limits and model scheduling.

## Storage

```mermaid
erDiagram
  USERS ||--o{ SESSIONS : authenticates
  USERS ||--o{ CART : owns
  USERS ||--o| ORDER_POLICY : constrains
  SESSIONS ||--o{ CONFIRMATIONS : binds
  RESTAURANTS ||--o{ DISHES : serves
  DISHES ||--o{ CART : selected
  USERS ||--o{ CONFIRMATIONS : reviews
  USERS ||--o{ ORDERS : places
  USERS ||--o| DIALOGUE : remembers
  USERS ||--o{ INVITATIONS : hosts
  RESTAURANTS ||--o{ INVITATIONS : scopes
  USERS ||--o{ PROPOSALS : receives
  USERS ||--o{ PROPOSALS : suggests
  RUNS ||--o{ CASES : contains
  CASES ||--|| CASE_TEXT : indexes
```

`server/db.ts` owns SQLite tables, indexes and `BEGIN IMMEDIATE` transactions. `server/policy.ts` upgrades the existing database on first import. The upgrade creates `order_policy(uid PRIMARY KEY, body)` and adds `session` and `issued` to `confirmations`. A session references the digest in `sessions.hash` and revocation cascades. Legacy pending tickets are discarded. Surviving dialogue diet, exclusion and maximum price filters migrate as conservative current-order limits. The transaction rolls back on malformed data. A lost historical declaration cannot be inferred. Check saved limits before reuse.

One account owns one current cart. Each line has a (user, dish) key and a quantity. `users.profile` holds durable choices. `users.version` orders changes to the shared cart, profile and order policy. A successful edit or limit change advances it and deletes every outstanding preview. A fresh preview replaces its predecessor even if the price stays the same. The ticket digest is also unique on the immutable order receipt. The receipt status changes independently.

Dialogue holds up to 12 turns, search context, choices and private pending action digests. A dialogue reset revokes previews but leaves active policy. Completing checkout clears current-order restrictions, host invitations and pending host proposals. Explicit reset checks the version and an empty cart. Guest accounts and dependent data expire after 24 hours. Restaurant descriptions are omitted from operational rows. Availability survives repeat ingestion.

## Identity and trust boundaries

- Login uses a random 32-byte salt and asynchronous scrypt with N=131072, r=8, p=1. A timing-safe comparison verifies the derived bytes. Sessions use 32-byte random tokens with SHA-256 lookup digests. Bearer verification runs for every protected HTTP request, including stateless MCP requests. The SSE feed rechecks the token on each update.
- The browser holds its bearer in tab session storage. Scripts on the same origin can read it. Use TLS, keep scripts local, restrict the origin and protect the database volume. Profile and conversation text are stored unencrypted. The private dialogue record stores the hash of the pending action and its originating session digest. Raw action IDs are transient. No secret belongs in the logs or evaluation exports.
- The router rejects unknown input fields. User IDs never come from a tool. SQL statements bind the verified user to each cart, profile, order and ticket. Foreign order IDs return the same 404 as absent IDs. Group keys permit suggestions for one restaurant. Guests cannot see or modify the host's cart. Acceptance revalidates current guest eligibility, host eligibility and the host cart total.
- The importer checks ID formats and catalogue labels. Free-text restaurant descriptions, including all eight injected rows, stay out of runtime data. No catalogue message reaches the optional model. Data is rendered as text. Even a hostile request must pass the same typed commerce operations.
- Origin checks and IP rate limits apply at the HTTP boundary. Service-wide limits are 1,500 requests/minute per IP, with tighter limits of 20 for registration/login, 120 for test-token minting and a separate authenticated limit of 90 chat turns per account per minute. Each chat correction or recovery route allows 30 requests per account per minute. Self-calls share a loopback budget. These in-memory limits reset on restart.
- JSON event logs record route patterns, status, timings, internal user IDs, tool names and outcomes, candidate counts, agent intent, preview versions, simulator transitions and evaluation summaries. Request bodies, bearer headers and raw tickets are excluded.

## Retrieval, memory and agent decisions

1. `server/declarations.ts` processes the authenticated user’s literal text. A recognized restriction commits before optional interpretation and before a cart transaction can fail. `server/intent.ts` recognizes explicit confirmations separately from discovery, comparison, selection, editing, preview, tracking and cancellation. It extracts temporary constraints, quantities, ordinals, restaurant references and some Hinglish expressions. Vague turns produce a single question.
2. `server/retrieval.ts` indexes validated dish names and a small alias vocabulary. It uses inverse-frequency weighted character trigrams for approximate discovery. Approximate matches cannot directly trigger cart or order mutations. Optional model hints use a fixed structured schema, one call at most, 180 output tokens and a 4.5-second timeout. A failed model call falls back to local parsing. No model is needed to run this release.
3. `server/catalogue.ts` applies open status, availability, diet, allergens, dislikes, city, price, ratings, spice, preparation and ETA. Metadata text search requires all supplied words. The recommender combines ratings, ETA and bounded boosts from the last 20 non-cancelled orders. Memory persists source receipt links, timestamps, confidence, explicit corrections and a revision log. The learning window is 20 orders and 90 days. Erasure removes source links and revisions. Resuming learning uses newly consented receipts. Allergies and medical conditions are never learned from history.
4. `server/agent.ts` reads the user’s state, selects a bounded branch and runs at most eight calls per turn, each limited to six seconds. The server rejects an overlapping chat turn for the same account as busy. It streams decisions, tool summaries, text increments and the final structured reply. It never automatically retries an uncertain write. A client that loses a response should refresh the cart and history. Multiple items in a usual order are added in one transaction. Clearing a conversation drops compact state and recent turns.
5. `server/policy.ts` combines saved and current-order limits. The diet sequence from least to most restrictive is nonveg, eggetarian, veg, Jain. Allergens form a union and the smaller cap wins. Jain requires a vegetarian dish with the Jain flag. The egg tag is also checked against an egg exclusion. Missing or invalid structured fields, an explicitly incomplete list, an unmodeled ingredient field or an unresolved restriction block the dish. An empty source list means no listed allergens. Real ingredients and cross-contact remain unknown.
6. Search, recommendation, selection, profile review, group acceptance and positive cart edits apply shared policy. A per-call filter can only tighten it. The agent asks about ambiguous relaxations. An edited cart is recomputed from live dish and restaurant records. Invalid historical lines remain visible with `blocked` reasons and a removal path. Strict preview and placement both reject a blocked cart. Sidebar add-ons use remaining budget. Server writes check the whole payable amount.

Delivery travel is the Haversine distance to the first saved coordinates, rounded to 0.01 km, divided by 25 km/h and rounded up to minutes. If no address is supplied the city centre in `server/schema.ts` is used. Dish ETA adds preparation minutes. A single-restaurant cart uses the slowest item, assuming parallel preparation. The official `is_open` flag determines eligibility. Listed hours are informational so replay does not vary with wall time.

## Checkout and simulation

```mermaid
sequenceDiagram
  actor U as User
  participant C as Genie or external client
  participant T as Commerce tools
  participant D as SQLite
  C->>T: preview_order
  T->>D: Validate cart and bind ticket to login and exact order
  T-->>C: Receipt, total, expiry, renewal flag
  C-->>U: Show preview
  opt Total above INR 2000
    U->>C: Approve high total
    C->>T: preview_order with prior ticket
    T->>D: Verify and rotate ticket
    T-->>C: Renewed preview
    C-->>U: Show new preview
  end
  U->>C: Confirm
  C->>T: place_order with displayed ticket
  T->>D: BEGIN IMMEDIATE, revalidate, consume, write receipt, clear cart, COMMIT
  T-->>C: PLACED with UUID
```

A preview returns a random, five-minute single-use ID. The service stores its digest, issue and expiration times, authenticated user and login digest, version, renewal flag and a fingerprint of a server-built snapshot. The fingerprint hashes a fixed-order tuple covering the owner/cart key, login, saved profile including the delivery address and coordinates, current-order policy and full cart. Each line includes its restaurant, dish, quantity, current unit price, source tags, availability and ETA. The receipt includes destination, limits, subtotal, delivery fee, tax, discount and payable total. Prices come from the catalogue. The last three adjustments are zero in the simulator.

The immediate streamed reply carries the displayed ticket as `action_id`. The client returns it with an explicit approval. The next chat turn verifies the login and pending action digest. A question, missing reference, changed version or mismatched reference cannot redeem a newer preview. Chat history contains no reusable reference. Above ₹2,000, intermediate approval rotates the ticket and requires another review and final confirmation. An external MCP client must collect explicit human consent for each stage.

`placeOrder` holds a SQLite write transaction while verifying the login, rebuilding the strict cart, checking the owner, ticket, expiration, version and fingerprint, and testing the renewal flag. A conditional delete must consume exactly one valid row. The same transaction inserts the unique receipt, clears the cart and current limits, and advances the version. Concurrent writers serialize. If another session edits first, the old approval is stale. If placement commits first, subsequent edits apply to a new cart. An error rolls back all writes. This protects the database even if an older browser button is still visible.

The one-second simulator checks elapsed time since placement. Tracking also catches up after a restart. Each 30-second interval advances one step from PLACED through ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED. An update includes the prior status in its predicate, so stale transitions fail. Cancellation is terminal and available only in the first two states. The three-second SSE snapshot channel can skip intermediate displays when the simulator is accelerated below its polling interval. Simulation time is independent of the food ETA.

## Evaluation

`bench/run.ts` boots a real HTTP service and `bench/evaluate.ts` sends official requests, drives approvals, checks history, then atomically records a run, cases and an FTS5 index. The shipped reference JSON is imported only for the matching dataset and once per run ID. The authenticated dashboard compares outcomes by scenario ID. The separate `tests/check_bench.py` compares the live database to the source catalogue and receipts. See [evaluation methodology](../quality/EVALUATION.md) and [regression evidence](../archive/remediation/SAFETY_REGRESSION_REPORT.md).

## Planning, operations and local models

The [planning service](../modules/PLANNING.md) stores meal allocations, reminder preferences, participant budgets and shared receipt allocations. Host checkout still uses the session-bound preview. Operator grants are local administration actions. Menu changes survive re-seeding through operational overrides. Quantity allocation, receipt creation and shared-order accounting run inside the same SQLite transaction. Early cancellation restores allocated units.

The [Control Room](../modules/CONTROL_ROOM.md) captures supervised workflow spans and offers paired experiments against an isolated evaluation account. Local speech recognition receives mono PCM from the browser. TTS returns WAV audio. Images, speech recordings and synthesized audio are processed in memory. See [product verification](../archive/historical-status/PRODUCT_VERIFICATION.md) for setup and measured coverage.
