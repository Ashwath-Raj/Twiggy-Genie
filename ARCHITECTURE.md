# Architecture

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

One Node 24 process runs the compiled React UI, REST API, SDK transport and simulator. `server/app.ts` owns HTTP authentication, origins, limits, error translation and route composition. `server/mcp.ts` defines eight typed operations. The agent calls them through a real Streamable HTTP client. REST handlers call the same definitions directly. The order history and user memory lookups help resolve references before calling the relevant tools. See [the API contract](API.md).

A single local SQLite file provides transactions and searchable history without a separate service. The official catalogue fits in a few hundred rows per city. Structured filtering and small in-process ranking avoid a vector service and a remote cache. The trade-off is one writer, synchronous queries and shared local storage. PostgreSQL and a distributed rate limiter would be appropriate for multiple replicas. The current design targets one persistent instance. An ephemeral function runtime would discard records or split carts across instances.

## Storage

```mermaid
erDiagram
  USERS ||--o{ SESSIONS : authenticates
  USERS ||--o{ CART : owns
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

`server/db.ts` creates tables and indexes. A user has an integer primary key, JSON profile, cart version, optional email and salted password hash. The cart key is (user, dish). Order UUIDs refer to immutable receipt snapshots and mutable status. Confirmations store ticket digests, cart version, transaction fingerprint, expiry and renewal state. A receipt retains the ticket digest as a uniqueness constraint. Dialogue holds the last 12 turns, compact filter summary, current choices and private pending approval state. Guest accounts and dependent data are cleaned up after 24 hours. The catalogue ID and body columns preserve source IDs and typed data. Restaurant descriptions are omitted from operational rows. The separate availability flag survives repeat ingestion.

## Identity and trust boundaries

- Login uses a random 32-byte salt and asynchronous scrypt with N=131072, r=8, p=1. A timing-safe comparison verifies the derived bytes. Sessions use 32-byte random tokens with SHA-256 lookup digests. Bearer verification runs for every protected HTTP request, including stateless MCP requests. The SSE feed rechecks the token on each update.
- The browser holds its bearer in tab session storage. Scripts on the same origin can read it. Use TLS, keep scripts local, restrict the origin and protect the database volume. Profile and conversation text are stored unencrypted. The private dialogue record can contain a short-lived preview ID. No secret belongs in the logs or evaluation exports.
- The router rejects unknown input fields. User IDs never come from a tool. SQL statements bind the verified user to each cart, profile, order and ticket. Foreign order IDs return the same 404 as absent IDs. Group keys permit suggestions for one restaurant. Guests cannot see or modify the host's cart. Acceptance revalidates the guest and host profiles and host budget.
- The importer checks ID formats and catalogue labels. Free-text restaurant descriptions, including all eight injected rows, stay out of runtime data. No catalogue message reaches the optional model. Data is rendered as text. Even a hostile request must pass the same typed commerce operations.
- Origin checks and IP rate limits apply at the HTTP boundary. Service-wide limits are 1,500 requests/minute per IP, with tighter limits of 20 for registration/login, 120 for test-token minting and 90 for chat. Self-calls share a loopback budget. These in-memory limits reset on restart.
- JSON event logs record route patterns, status, timings, internal user IDs, tool names and outcomes, candidate counts, agent intent, preview versions, simulator transitions and evaluation summaries. Request bodies, bearer headers and raw tickets are excluded.

## Retrieval, memory and agent decisions

1. `server/intent.ts` recognizes explicit confirmations separately from discovery, comparison, selection, editing, preview, tracking and cancellation. It extracts temporary constraints, quantities, ordinals, restaurant references and some Hinglish expressions. Vague turns produce a single question.
2. `server/retrieval.ts` indexes validated dish names and a small alias vocabulary. It uses inverse-frequency weighted character trigrams for approximate discovery. Approximate matches cannot directly trigger cart or order mutations. Optional model hints use a fixed structured schema, one call at most, 180 output tokens and a 4.5-second timeout. A failed model call falls back to local parsing. No model is needed to run this release.
3. `server/catalogue.ts` applies open status, availability, diet, allergens, dislikes, city, price, ratings, spice, preparation and ETA. Metadata text search requires all supplied words. The recommender combines ratings, ETA and bounded boosts from the last 20 non-cancelled orders. Memory lists frequent dishes, restaurants, cuisines, mean spice and typical spend. Allergies and medical conditions are never learned from history.
4. `server/agent.ts` reads the user’s state, selects a bounded branch and runs at most eight calls per turn, each limited to six seconds. The server serializes turns per account. It streams decisions, tool summaries, text increments and the final structured reply. It never automatically retries an uncertain write. A client that loses a response should refresh the cart and history. Multiple items in a usual order are added in one transaction. Clearing a conversation drops compact state and recent turns.
5. `server/commerce.ts` enforces policy again at write time. Chat also checks current exclusions and temporary total limits at review. Profile policy remains effective on REST and external MCP calls independently of dialogue. Catalogue allergen arrays are the available evidence. There is no ingredient verification or cross-contact guarantee.

Delivery travel is the Haversine distance to the first saved coordinates, rounded to 0.01 km, divided by 25 km/h and rounded up to minutes. If no address is supplied the city centre in `server/schema.ts` is used. Dish ETA adds preparation minutes. A single-restaurant cart uses the slowest item, assuming parallel preparation. The official `is_open` flag determines eligibility. Listed hours are informational so replay does not vary with wall time.

## Checkout and simulation

```mermaid
sequenceDiagram
  actor U as User
  participant C as Genie or external client
  participant T as Commerce tools
  participant D as SQLite
  C->>T: preview_order
  T->>D: Validate current cart and issue owner-bound ticket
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
  C->>T: place_order with current ticket
  T->>D: BEGIN IMMEDIATE, revalidate, consume, write receipt, clear cart, COMMIT
  T-->>C: PLACED with UUID
```

Every preview expires after five minutes. The fingerprint covers the profile, cart version, quantities, prices, availability, ETA and delivery details. Edits and new previews revoke prior tickets. A failed transaction rolls back all its writes. A second caller cannot reuse a committed ticket. A client holding the bearer can perform both protocol exchanges, so independent external clients must obtain meaningful human consent themselves.

The one-second simulator checks elapsed time since placement. Tracking also catches up after a restart. Each 30-second interval advances one step from PLACED through ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED. An update includes the prior status in its predicate, so stale transitions fail. Cancellation is terminal and available only in the first two states. The three-second SSE snapshot channel can skip intermediate displays when the simulator is accelerated below its polling interval. Simulation time is independent of the food ETA.

## Evaluation

`bench/run.ts` boots a real HTTP service and `bench/evaluate.ts` sends official requests, drives approvals, checks history, then atomically records a run, cases and an FTS5 index. The shipped reference JSON is imported only for the matching dataset and once per run ID. The authenticated dashboard compares outcomes by scenario ID. See [evaluation methodology](EVALUATION.md).
