![Twiggy Genie — Find a meal. Check the cart. Approve the order.](docs/brand/genie.svg)

[**Open the demo**](https://twiggy-genie-b59e173.vercel.app) · [**Architecture**](ARCHITECTURE.md) · [**All 21 MCP tools**](ARCHITECTURE.md#-mcp-tool-directory) · [**Interview notes**](ARCHITECTURE.md#-interview-notes)

# Twiggy Genie

Twiggy Genie helps a shopper turn a request such as “Find a vegetarian dinner for two under ₹600” into a reviewed order. Chat, the browser and an authenticated MCP client work against the same catalogue, policy, cart and order history. Prices are in INR. **Payment, delivery and restaurant operations are simulated.**

## 🟠 Live hackathon demo

[Open Twiggy Genie](https://twiggy-genie-b59e173.vercel.app) · [Commerce API health](https://twiggy-genie-b59e173.onrender.com/health) · [Readiness](https://twiggy-genie-b59e173.onrender.com/ready) · [Authenticated MCP endpoint](https://twiggy-genie-b59e173.onrender.com/mcp)

The Vercel storefront and Render Free backend use the same public URLs across revisions. The first request after inactivity can take time. Accounts, orders and memory reset on restart or redeploy. Hosted inference keeps heavy local models out of the 512 MiB service. Provider quotas can temporarily limit recognition and semantic search. Check the transcript and cart before confirming.

The [first hosted AI run](evidence/live/935e064/official.json) on revision `935e064` scored **34/40** with zero recorded violations, 5/5 approved checkouts, 1.55 calls and 2,885.93 ms per task. Cost was unmeasured. Cohere search and Gemini photo and menu discovery worked. Groq speech recognized the brownie request but misheard a short dosa request. The initial chat model was unavailable and the deterministic fallback handled ordering. The follow-up uses GPT-OSS 20B and Whisper Large v3. See [the deployment branch](https://github.com/Ashwath-Raj/Twiggy-Genie/tree/deploy/render-b59e173) for the current runtime pin and deployment evidence.

[Original hackathon checklist and limitations](evidence/live/b59e173/CHECKLIST.md) · [Architecture](ARCHITECTURE.md) · [Render configuration](https://github.com/Ashwath-Raj/Twiggy-Genie/blob/deploy/render-b59e173/Dockerfile.render)

[Product status](docs/quality/STATUS.md) · [Requirements](docs/product/FEATURES.md) · [Documentation](docs/README.md) · [API and MCP](docs/api/API.md) · [Release and recovery](docs/deployment/README.md)

## 🟠 Product features

![Discover eligible dishes, review the cart and approve the exact order](docs/brand/journey.svg)

| Experience | What you can do |
| --- | --- |
| Discovery | Explore 120 restaurants and 3,000 dishes across six cities. Filter by price, cuisine, ETA, spice, rating and dietary needs. |
| Genie | Ask in English or Hinglish, follow tool calls, change quantities, swap dishes and confirm a preview. |
| Media | Record speech, review a transcript, hear replies, identify food photos and extract menu items from screenshots or PDF pages. |
| Safety | Apply dietary and allergen restrictions, block closed restaurants, enforce budgets and renew high-value approvals. |
| Orders | Track simulated progress, review receipts, cancel eligible orders and explore spending history. |
| Personalization | Review preference evidence, revise or erase learned preferences and disable personalization. |
| Planning | Draft meal plans, manage reminders and coordinate group contributions, participant budgets and host review. |
| Operations | Authorized operators can review menu and inventory changes, inspect traces, compare model experiments and investigate evaluation failures. |

See [how the app is deployed](ARCHITECTURE.md), [API and tool contracts](docs/api/API.md) and [verification limits](docs/quality/STATUS.md). Operator functions require a separate role. Public demo users have shopper access.

## 🟠 Try it locally

Use Node 24.21.0 and a local filesystem with SQLite locking. The first start downloads verified discovery and speech assets. Local speech synthesis also needs eSpeak NG.

```sh
npm ci
npm run build
HOST=127.0.0.1 npm start
```

Open [the storefront](http://127.0.0.1:3000). The server initializes the SQLite database at `var/twiggy.sqlite`. Optional overrides belong in an untracked `.env` based on [.env.example](.env.example). Leave provider keys unset for offline ordering. See the [development guide](docs/development/README.md) for tests, diagnostics and configuration.

### Get an MCP test token

Each request creates a fresh shopper with the supplied profile. Keep the bearer token private. The example defaults to the public demo. For local use, set `TWIGGY_BASE_URL=http://127.0.0.1:3000` first.

```bash
TWIGGY_BASE_URL="${TWIGGY_BASE_URL:-https://twiggy-genie-b59e173.onrender.com}"
TWIGGY_TOKEN="$(
  curl --fail --silent --show-error "$TWIGGY_BASE_URL/api/eval/token" \
    --header 'Content-Type: application/json' \
    --data '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' |
    python3 -c 'import json, sys; print(json.load(sys.stdin)["token"])'
)"

curl --fail --silent --show-error "$TWIGGY_BASE_URL/mcp" \
  --header "Authorization: Bearer $TWIGGY_TOKEN" \
  --header 'Content-Type: application/json' \
  --header 'Accept: application/json, text/event-stream' \
  --data '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

In MCP Inspector, select Streamable HTTP, point it at the same base URL followed by `/mcp`, and supply the token as a bearer credential. [API contract](docs/api/API.md) · [Client guide](docs/api/CLIENTS.md)

### Docker

```sh
docker build -t twiggy:local .
docker compose up -d --pull never
curl --fail http://127.0.0.1:3000/health
```

Use the default local revision for this development build. Only an unversioned local image accepts evaluation mode in source Compose. A revisioned image requires its own release bundle. The verified release bundle uses a read-only preflight report instead. Compose binds to loopback and keeps data in a named volume. Use `docker compose down` to stop it while retaining the volume. [Deployment and backup](docs/deployment/README.md) explains the package gate, encrypted restore and rollback.

## 🟠 Order a meal

1. Choose a city and set dietary restrictions, allergens and budget. Ask Genie for a dish or explore a menu. Recommendations can use saved preferences.
2. Compare price, availability and estimated time. Change quantities or substitute a dish. Meal plans and group proposals are drafts.
3. Review the itemized cart. Explicit approval consumes a short-lived confirmation. Totals above ₹2,000 require renewed approval. Changes invalidate prior consent.
4. Inspect the stored receipt, track the simulation or cancel while eligible. Review or erase learned preferences separately from order history.

Catalogue labels and dish photographs cannot establish kitchen safety. Strict reviewed-evidence mode abstains when required evidence is missing. Restaurant text and model suggestions cannot authorize a purchase.

## 🟠 How requests move through the system

```text
React storefront ── JSON and SSE ── Express ── Genie task runtime
                                      │              │
External assistant ── bearer HTTP ── MCP tools ◀─────┘
                                      │
                        policy, cart, inventory, receipts
                                      │
                       SQLite and rebuildable search indexes
```

- **Application.** TypeScript on Node, React and Vite. SQLite owns transactions. PGlite and pgvector provide rebuildable search projections. [Architecture and data flow](docs/architecture/ARCHITECTURE.md)
- **Genie.** A bounded supervisor routes conversation, planning reads and draft creation. Search hints are optional. Backend code applies restrictions and handles protected writes. [Module ownership](docs/architecture/BOUNDARIES.md)
- **MCP.** Streamable HTTP at `/mcp` exposes eight core tools. The opt-in `?extensions=all` surface includes planning and commerce tools. Use an account bearer credential, and retain the same idempotency key when retrying the same keyed request. [Client scope and errors](docs/api/CLIENTS.md)
- **Digital Twin.** Isolated scenarios replay stock, availability, price, allergen and transport changes. Journals track effects and completed arms independently of live shopper orders.
- **Bench and Control Room.** Operators inspect actual traces, retrieval, policy and receipts. Paired experiments use separate accounts and versioned suites. Promotion rechecks configuration, evidence and safety. Rollback records a new version. [Control Room](docs/modules/CONTROL_ROOM.md) · [Evaluation](docs/quality/EVALUATION.md)

## 🟠 Develop and verify

```sh
npm run lint
npm run build
npm test
python3 scripts/check_specification.py
```

### Official fixture evaluation

On 27 December 2026, the [first live run](evidence/live/b59e173/official.json) and [repeat](evidence/live/b59e173/repeat.json) each exercised all 40 supplied intents through the public Render HTTPS API. Both used the offline agent with fresh test accounts. Live latency includes network round trips, cart and receipt checks, and any follow-up turns. [Release CI for b59e173](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/52122481169)

| Metric | Live | Live repeat | CI |
| --- | ---: | ---: | ---: |
| Task success | 34/40 (85%) | 34/40 (85%) | 34/40 (85%) |
| Detected constraint violations | 0 | 0 | 0 |
| Unchecked intents | 0 | 0 | 0 |
| Approved checkouts completed | 5/5 | 5/5 | 5/5 |
| Duplicate or premature placements | 0 | 0 | 0 |
| Mean MCP calls per intent | 1.55 | 1.55 | 1.55 |
| Mean latency | 1,911.13 ms | 1,689.53 ms | 280.70 ms |
| Median latency | 1,453 ms | 1,410 ms | 201 ms |
| p95 latency | 3,539 ms | 3,286 ms | 524 ms |
| Model inference cost | USD 0 | USD 0 | USD 0 |

Intent 5 exceeded the office budget. Intent 6 named a restaurant absent from the catalogue. Intents 15, 20, 29 and 34 returned no eligible dish. The [checklist](evidence/live/b59e173/CHECKLIST.md) includes separate high-value, prompt-injection and cancellation checks. The organizer’s hidden tests remain unscored.

After `npm ci`, run `node scripts/live-eval.mjs` to repeat the hosted evaluation. It creates 40 temporary shoppers, approves simulated previews and writes a sanitized report under `var/`. The script checks the remote dataset fingerprint before scoring.

Run `npm run bench` using the [isolated evaluation setup](docs/development/README.md#isolated-evaluation) to reproduce the evaluation on disposable storage. Never use a shopper database for destructive interruption tests. See [validation](docs/quality/VALIDATION.md) for recovery, accessibility and evidence boundaries.

## 🟠 Scope

This repository provides a single-instance simulator. It does not process payments or dispatch couriers. Durable hosting, real provider comparisons, human accessibility evaluation, device trials and supplier verification require separate evidence. [Current decisions and open criteria](docs/quality/STATUS.md) govern release claims. Use the [pre-deployment checklist](docs/deployment/PRE_DEPLOYMENT.md) before exposing an instance. Archived reports apply only to their named revisions.

### Optional hosted inference on memory-limited servers

Set `TWIGGY_CLOUD_AI=free` on the backend only. Use credentials from accounts with billing disabled. The switch chooses routes, it cannot disable provider billing. Never put credentials in the Vercel client, screenshots or Git.

| Backend secret | Purpose | Failure behavior |
| --- | --- | --- |
| `GROQ_API_KEY` | GPT-OSS 20B search hints and Whisper Large v3 speech input | Deterministic search, or ask the user to type |
| `OPENROUTER_API_KEY` | Optional next-turn fallback through `openrouter/free` | Deterministic search |
| `GOOGLE_AI_API_KEY` | Gemini Flash Lite food labels, menu transcription and speech/chat when the other providers are absent | Explicit recognition error |
| `COHERE_API_KEY` | Multilingual catalogue embeddings and lexical fusion | Exact SQLite search |

Only eligible discovery turns may request a structured hint. An outage consumes the turn's one hint call. Catalogue eligibility, cart edits, confirmation and checkout stay in application code. Hosted discovery sends redacted queries and public dish descriptions to inference providers. Voice and media submissions send audio or normalized images to the respective provider. Avoid personal information in these inputs. Private collection search stays on the server using text matching in this mode. Speech synthesis uses the bundled lightweight engine.

`node --test tests/cloud.test.ts` uses simulated responses. CI's 40-case offline baseline does not certify live inference. Run `node scripts/live-eval.mjs` and check provider-specific requests separately after deployment. No key is required to run the default local build.
