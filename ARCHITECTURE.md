![Twiggy Genie architecture](docs/brand/architecture.svg)

[Product overview](README.md) · [Live storefront](https://twiggy-genie-b59e173.vercel.app) · [API contracts](docs/api/API.md) · [Storage and recovery](docs/architecture/ARCHITECTURE.md)

## 🟠 Deployment and load balancing

![Vercel serves the React application. Render routes requests to one Express service. Genie calls MCP, commerce validates approval, and SQLite stores the receipt.](docs/brand/topology.svg)

| Layer | Responsibility | Boundary |
| --- | --- | --- |
| Vercel | Serves the compiled React interface and [rewrites](evidence/live/b59e173/vercel.json) for `/api/*`, `/mcp`, `/health` and `/ready` | The frontend contains no provider keys. Static updates are published separately. |
| Render | Terminates public HTTPS and routes traffic to the web service | One free instance serves the demo. It can sleep and restart. |
| Express | Validates origin, request size, session, role, rate and schema | The authenticated identity owns the cart. A client cannot choose a different owner. |
| SQLite | Stores profiles, preferences, policies, carts, approvals, orders and audit records | A local file under `/data` is ephemeral on Render Free. |
| AI providers | Return search hints, embeddings, labels, menu text or a transcript | They cannot call checkout or write to the database. |

**Where is the load balancer?** The platform edges handle incoming traffic. The app has one origin process and no custom Nginx, cluster or pool of replicas. Multiple servers with independent SQLite files could disagree about inventory and confirmation use. Before scaling out, move transactional state to shared storage, coordinate timers and rate limits, and give event subscribers a shared source of updates.

The [deployment branch](https://github.com/Ashwath-Raj/Twiggy-Genie/tree/deploy/render-b59e173) pins a verified runtime by checksum in `Dockerfile.render`. The URL suffix is a historical name. Check `BUILD_REVISION` for the application revision. GitHub Actions tests the candidate, verifies the image and generates a separate 512 MiB qualification record with providers unavailable. Startup checks revision, image identity, content, schema and evaluation evidence before accepting traffic. Live provider checks are separate.

## 🟠 One request through the system

1. A browser posts to `/api/chat`. Genie streams intent, tool events and the reply using server-sent events. An external assistant can connect directly to [the MCP endpoint](https://twiggy-genie-b59e173.onrender.com/mcp).
2. The dialogue state machine combines the user’s restrictions with this turn. A budget alone sets a limit. A vague request or an ambiguous replacement can require a question. A specific edit uses the current selection.
3. Genie calls the same tools as an external client over authenticated loopback Streamable HTTP. The official SDK registers Zod input and output schemas. REST handlers also use shared commerce functions.
4. Discovery filters by city, diet, allergens, inventory, opening state, price and ETA. Ranking runs over eligible families and the server rechecks the live menu after inference. Text embedded in a restaurant description has no authority.
5. A preview issues a single-use confirmation bound to the shopper, session and reviewed state. The chat UI waits for explicit approval. Above ₹2,000 the first approval rotates the confirmation and another approval is required.
6. A transaction checks the current state again, consumes the confirmation and writes the receipt. The simulator progresses through `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`. Cancellation must pass the owner and lifecycle checks.

## 🟠 MCP tool directory

Use the [token example](README.md#get-an-mcp-test-token) and send `Authorization: Bearer <shopper-token>` on each request. The bearer token identifies the shopper. A confirmation ID authorizes a specific preview. A provider key authenticates the server to a model. These credentials serve separate purposes.

| Core tool at `/mcp` | Input or action | Implementation |
| --- | --- | --- |
| `search_restaurants` | Filters and optional search text | `hybridSearch` ranks eligible dishes and restaurants |
| `get_menu` | Restaurant ID and filters | `menu` returns the scoped menu |
| `add_to_cart` | Dish ID, quantity, optional set or replacement | `change` applies the edit atomically |
| `view_cart` | Empty object | `cartView` returns lines, blocks, ETA and total |
| `preview_order` | Review current cart | `preview` returns the total and confirmation ID |
| `place_order` | Current confirmation ID | `placeOrder` validates approval or requests renewal |
| `track_order` | Order reference | `track` reads the shopper’s order |
| `cancel_order` | Order reference | `cancel` checks ownership and permitted state |

Use `tools/list` to inspect schemas and `tools/call` for an invocation. For example, after initialization the following read returns the authenticated user’s cart.

```json
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"view_cart","arguments":{}}}
```

The default endpoint exposes exactly eight tools. Select `/mcp?extensions=all` for all **21**. The optional sets are also available separately.

| Extension | Registered tools |
| --- | --- |
| [Commerce](server/commerce-mcp.ts) · `?extensions=commerce` | `remove_from_cart`, `update_cart_item`, `get_user_preferences`, `update_user_preferences`, `get_order_history`, `get_recommendations`, `get_delivery_estimate`, `get_restaurant_availability`, `get_order_receipt` |
| [Planning](server/planning-mcp.ts) · `?extensions=planning` | `create_group_order`, `join_group_order`, `get_group_cart`, `generate_meal_plan` |

## 🟠 Environment and AI routing

Locally, copy [.env.example](.env.example) to an ignored `.env`. The start script loads it with Node’s `--env-file-if-exists`. On Render the service supplies runtime variables. Keep secrets out of `VITE_*`, Docker layers, Git, screenshots and logs. Rotate them at the provider and update Render when necessary.

| Setting | How it is used |
| --- | --- |
| `TWIGGY_CLOUD_AI=free` | Selects memory-limited adapters. Use provider accounts with paid usage disabled. |
| `GROQ_API_KEY` | GPT-OSS structured discovery hints and Whisper transcription. The server validates model output and limits a turn to one hint call. |
| `OPENROUTER_API_KEY` | The free router can take a later turn after a Groq error. A failed turn retains deterministic ordering logic. |
| `GOOGLE_AI_API_KEY` | Gemini reads normalized photos and menu pages. If the corresponding primary credentials are absent, it can also handle speech or chat. |
| `COHERE_API_KEY` | Multilingual embeddings for public catalogue text and redacted queries. Semantic and lexical ranks are fused and reranked. |
| `PUBLIC_ORIGIN`, `TRUST_PROXY`, `PORT` | Configure browser origin, proxy handling and the listening port. |
| `DB_PATH`, `STEP_MS` | Select the SQLite file and simulated order interval. |
| `BUILD_REVISION`, `TWIGGY_RELEASE_RECORD`, `TWIGGY_RELEASE_IMAGE` | Bind startup to a qualified candidate. These values come from release evidence. |

The full local profile uses PGlite, pgvector and bundled models. Render Free skips those heavy processes. Private collections use local text search. SQLite provides exact catalogue fallback. Speech output uses eSpeak NG. If recognition is unavailable the user can type. A photo or a menu can suggest a real listing, but cannot authorize an order.

## 🟠 Repository map

| Path | Start here to understand |
| --- | --- |
| [web/](web/) | React storefront, cart, streaming chat, voice capture and workspace tools |
| [server/app.ts](server/app.ts) · [server/main.ts](server/main.ts) | HTTP routes, middleware, startup, timers and shutdown |
| [server/agent.ts](server/agent.ts) · [server/intent.ts](server/intent.ts) | Multi-turn orchestration and ask-versus-act decisions |
| [server/mcp.ts](server/mcp.ts) · [server/mcp-output.ts](server/mcp-output.ts) | SDK transport, registered operations and response contracts |
| [server/commerce.ts](server/commerce.ts) · [server/policy.ts](server/policy.ts) | Cart, preview, confirmation, order lifecycle and restrictions |
| [server/providers/](server/providers/) · [retrieval](server/retrieval-hybrid.ts) | Bounded inference requests and search ranking |
| [server/db.ts](server/db.ts) · [data/](data/) | Database access and seed material |
| [bench/](bench/) · [tests/](tests/) · [evidence/](evidence/) | Evaluation, regression suites and revision-specific results |
| [scripts/ci/](scripts/ci/) · [workflows](.github/workflows/) | Package construction, verification and release checks |

## 🟠 Interview notes

**Why enforce confirmation in code?** A prompt cannot atomically prevent replay or another shopper’s approval. The server binds consent to the reviewed cart and consumes it inside the order transaction.

**When does Genie ask?** It asks when an action would depend on a missing choice. “Make it two” can edit one selected line. With several possible targets Genie needs the intended dish. Approval always follows a preview.

**What failed in evaluation?** The office request asked for ten portions within ₹400. Even the cheapest eligible combination exceeded the limit. Genie asks whether to reduce the quantity and the scorer still counts a miss. A separate deployment test exposed an unavailable chat model. That led to the GPT-OSS change and a direct provider check alongside the offline suite.
