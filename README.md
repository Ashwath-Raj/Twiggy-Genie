# Twiggy Genie

Twiggy Genie helps a shopper turn a request such as “Find a vegetarian dinner for two under ₹600” into a reviewed order. Chat, the browser and an authenticated MCP client work against the same catalogue, policy, cart and order history. Prices are in INR. **Payment, delivery and restaurant operations are simulated.**

[Product status](docs/quality/STATUS.md) · [Requirements](docs/product/FEATURES.md) · [Documentation](docs/README.md) · [API and MCP](docs/api/API.md) · [Release and recovery](docs/deployment/README.md)

## Try it locally

Use Node 24.21.0 and a local filesystem with SQLite locking. The first start downloads verified discovery and speech assets. Local speech synthesis also needs eSpeak NG.

```sh
npm ci
npm run build
HOST=127.0.0.1 npm start
```

Open [the storefront](http://127.0.0.1:3000). The server initializes the SQLite database at `var/twiggy.sqlite`. Optional overrides belong in an untracked `.env` based on [.env.example](.env.example). Leave provider keys unset for offline ordering. See the [development guide](docs/development/README.md) for tests, diagnostics and configuration.

### Docker

```sh
docker build -t twiggy:local .
docker compose up -d --pull never
curl --fail http://127.0.0.1:3000/health
```

Use the default local revision for this development build. Only an unversioned local image accepts evaluation mode in source Compose. A revisioned image requires its own release bundle. The verified release bundle uses a read-only preflight report instead. Compose binds to loopback and keeps data in a named volume. Use `docker compose down` to stop it while retaining the volume. [Deployment and backup](docs/deployment/README.md) explains the package gate, encrypted restore and rollback.

## Order a meal

1. Choose a city and set dietary restrictions, allergens and budget. Ask Genie for a dish or explore a menu. Recommendations can use saved preferences.
2. Compare price, availability and estimated time. Change quantities or substitute a dish. Meal plans and group proposals are drafts.
3. Review the itemized cart. Explicit approval consumes a short-lived confirmation. Totals above ₹2,000 require renewed approval. Changes invalidate prior consent.
4. Inspect the stored receipt, track the simulation or cancel while eligible. Review or erase learned preferences separately from order history.

Catalogue labels and dish photographs cannot establish kitchen safety. Strict reviewed-evidence mode abstains when required evidence is missing. Restaurant text and model suggestions cannot authorize a purchase.

## How requests move through the system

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

## Develop and verify

```sh
npm run lint
npm run build
npm test
python3 scripts/check_specification.py
```

Run the [isolated benchmark](docs/development/README.md#isolated-evaluation) on disposable storage. Never use a shopper database for destructive interruption tests. See [validation](docs/quality/VALIDATION.md) for recovery, accessibility and evidence boundaries.

## Scope

This repository provides a single-instance simulator. It does not process payments or dispatch couriers. Public hosting, real provider comparisons, human accessibility evaluation, device trials and supplier verification require separate evidence. [Current decisions and open criteria](docs/quality/STATUS.md) govern release claims. Archived reports apply only to their named revisions.
