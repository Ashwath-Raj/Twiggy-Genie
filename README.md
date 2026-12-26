# Twiggy Genie

**A local-first, AI-assisted food-commerce platform with conversational ordering, deterministic safety policy, Streamable HTTP MCP interoperability, and built-in evaluation & observability.**

[![Verify ordering](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/workflows/verify.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=111)
![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A524.13-339933?logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-WAL-003B57?logo=sqlite&logoColor=white)
![PGlite + pgvector](https://img.shields.io/badge/PGlite-pgvector-336791?logo=postgresql&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP-6B4FBB)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)

> **Project status:** **Local Docker product integrated on `main`; full 20-section specification remains incomplete** (PR #6 ledger with `579` verified, `26` verification gaps, `2` partial rollup rows, `0` missing, `5` external qualification, `7` out of scope). Payments and delivery are simulated. Public hosting and billing are deferred. See [Pass 2 results and unresolved criteria](evidence/pass2/REPORT.md), [Current Status](docs/quality/STATUS.md) and the [Specification Ledger](docs/quality/SPECIFICATION_LEDGER.md).

---

## Executive Summary

**Twiggy Genie** is an AI-assisted food discovery and ordering platform spanning six Indian cities (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, and Pune) with 120 restaurants and 3,000 dishes.

- **Problem it addresses:** Enabling shoppers to discover food, build carts, and place orders conversationally—either in a first-party web interface or through external MCP-capable AI assistants—without delegating pricing, dietary rules, allergen exclusions, or checkout consent to an LLM.
- **Intended users:** Shoppers ordering locally, external AI assistants connecting over Streamable HTTP MCP, restaurant operators managing menus and stock, and platform operators running evaluations, simulations, and observability workflows.
- **Technical differentiators:**
  - **Shared Commerce + MCP backbone:** Genie calls the exact same authenticated `/mcp` Streamable HTTP tools that external assistants use, backed by deterministic TypeScript services.
  - **Genie Guard (deterministic safety):** Diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergen exclusions, budget caps, single-use preview confirmation IDs, and ₹2,000 high-value renewal are enforced in SQLite transactions—never solely in prompts.
  - **Local-first offline intelligence:** Runs end-to-end with zero external API keys using local SQLite (WAL), rebuildable embedded PGlite + pgvector hybrid retrieval, local Hugging Face vision/text embeddings, Tesseract OCR, and local speech synthesis/transcription.
  - **Built-in qualification tooling:** Includes **Genie Bench** (evaluation & replay), **Digital Twin** (multi-restaurant scenario simulation), and **Genie Control Room** (workflow tracing & paired configuration experiments).

![Twiggy Genie storefront](evidence/remediation/after/home.png)

*49-second ordering walkthrough: [Twiggy-Genie-demo.webm](evidence/ordering-demo/Twiggy-Genie-demo.webm) · [Checkout preview](evidence/ordering-demo/preview.png) · [Saved receipt](evidence/ordering-demo/history.png) · [Full 9-part feature showcase](evidence/feature-showcase/README.md)*

---

## Feature Overview

| Area | Implemented Capabilities | Current Scope / Notes |
| --- | --- | --- |
| **Conversational Ordering** | Multi-turn discovery, dish comparison, quantity edits, Hinglish intent parsing, SSE streaming replies, and explicit approval flow | Runs fully offline; optional OpenAI-compatible structured search hints |
| **Commerce & Catalogue** | 6-city seeded catalogue (120 restaurants, 3,000 dishes), account-scoped carts, delivery ETA estimates, opening-hours enforcement, simulated order lifecycle, reorder from receipt | Simulated fulfillment; no real payments or courier dispatch |
| **Genie Guard (Safety Policy)** | Deterministic diet, allergen, budget, and restaurant-open checks; session-bound 5-minute single-use `confirmation_id`; renewed consent above ₹2,000; prompt-injection isolation | Enforced in backend transactions; bundled menu allergens are synthetic |
| **MCP Interoperability** | Authenticated Streamable HTTP server at `/mcp` with 8 mandatory tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) plus opt-in `planning` and `commerce` extensions (21 tools total), read-only resources, and prompts | Verified via `@modelcontextprotocol/inspector` and SDK tests |
| **Hybrid Retrieval & Discovery** | SQLite authoritative catalogue projected into embedded PGlite + pgvector for lexical + vector hybrid ranking, food photo search, and multi-script menu OCR (PDF & images via Tesseract.js) | Post-inference SQLite policy recheck on every result |
| **Food Knowledge & Provenance** | Operator-reviewed recipe, ingredient alias, nutrition, and kitchen cross-contact import workflow with dual-operator verification and strict mode (`FOOD_KNOWLEDGE_REQUIRE_REVIEWED=1`) | Workflow implemented; no real restaurant supplier/kitchen imports loaded |
| **Planning, Groups & Spending** | 1–14 day meal plans, recurring scheduled drafts with durable reminder inbox, shared group baskets with per-person budgets, spending analytics with backtested forecasts | Plans and schedules prepare drafts only; explicit checkout approval still required |
| **Recommendations & Memory** | Context-aware meal suggestions (meal period, occasion, optional Open-Meteo weather), explicit feedback, bounded account preference memory with provenance and erasure | Evaluation cohorts are synthetic; cold-start/longitudinal evidence limited |
| **Voice Interaction** | Browser PCM capture, chunked local speech transcription (`en-IN`, `hi-IN`), and local eSpeak NG WAV synthesis | Tested with synthetic audio; physical microphone/mobile device trials open |
| **Genie Bench** | Official 40-case evaluation runner, authored & module suites, FTS5 trace search, baseline comparison, and context-fingerprinted replay | Full historical environment reconstruction across arbitrary builds remains partial |
| **Digital Twin** | Isolated multi-restaurant workflow simulation, durable scenario jobs, and restart-resilient timelines | Composed scenarios verified; general arbitrary-event recovery partial |
| **Genie Control Room** | Workflow turn traces, policy decision log, retrieval explorer, paired discovery experiments, and gated prompt/provider promotion & rollback | Cross-service correlation and arbitrary multi-suite promotion remain partial |
| **Operations & Recovery** | Role-scoped restaurant console (menu, stock, order queue), versioned catalogue publication/rollback, retry-safe `Idempotency-Key` mutations, AES-encrypted SQLite backup & restore CLI | Targets a single persistent instance on local storage |

---

## Architecture

One Node.js 24 process serves the compiled React frontend, Express REST API, Streamable HTTP MCP server, Genie agent, order simulator, and embedded search projection.

```mermaid
flowchart LR
  UI["React 19 + Vite UI<br/>(web/)"] -->|JSON & SSE| API["Express 5 API & Auth<br/>(server/app.ts)"]
  API --> Agent["Genie Agent & Supervisor<br/>(server/agent.ts)"]
  Agent -->|Loopback Streamable HTTP| MCP["Authenticated /mcp<br/>(server/mcp.ts)"]
  Ext["External MCP Clients<br/>(Claude, ChatGPT, Inspector)"] -->|Streamable HTTP| MCP
  MCP --> Policy["Commerce & Genie Guard Policy<br/>(server/commerce.ts, policy.ts)"]
  API --> Policy
  Agent -.->|Optional structured hints| LLM["OpenAI-Compatible Provider"]
  Policy --> SQLite[("SQLite WAL<br/>Canonical Store")]
  SQLite --> Projection["PGlite + pgvector<br/>Rebuildable Search Projection"]
  Sim["Order Simulator & Digital Twin"] --> SQLite
  Bench["Genie Bench & Control Room<br/>(bench/, server/control.ts)"] --> API
  Bench --> SQLite
```

For full runtime details, entity relationships, checkout state transitions, and trust boundaries, see [docs/architecture/ARCHITECTURE.md](docs/architecture/ARCHITECTURE.md).

---

## Technology Stack

Verified from [package.json](package.json), [Dockerfile](Dockerfile), and repository sources (TypeScript, Python, JavaScript, CSS, HTML, Bash):

- **Frontend:** React 19, Vite 8, TypeScript 5.9, `lucide-react`
- **Backend & API:** Node.js (`>=24.13`), Express 5, Zod 4, `@modelcontextprotocol/sdk`
- **Persistence & Retrieval:** Built-in Node SQLite (WAL mode), `@electric-sql/pglite` + `@electric-sql/pglite-pgvector`
- **Local ML, Vision, OCR & Speech:** `@huggingface/transformers`, `tesseract.js`, `pdfjs-dist`, `sharp`, `@napi-rs/canvas`, `@indic-transliteration/sanscript`, `espeak-ng`
- **Packaging & Verification:** Multi-stage Docker (`cgr.dev/chainguard/glibc-dynamic` runtime), Docker Compose, Node test runner, Python Playwright + `axe-core`, GitHub Actions (`actionlint`, `gitleaks`, `trivy`)

---

## Quick Start

### Option 1: Docker Compose (Recommended)

The Docker image bundles Node.js 24, `espeak-ng`, and the pinned local discovery/voice model weights so no host speech dependencies are needed.

```sh
docker build --build-arg BUILD_REVISION="$(git rev-parse HEAD)" -t twiggy:local .
docker compose up -d --pull never
curl --fail http://127.0.0.1:3000/health
```

Open `http://127.0.0.1:3000/`. Persistent SQLite data is stored in the `twiggy-data` volume at `/data/twiggy.sqlite`. Set `TWIGGY_PORT` to use a different loopback port, and run `docker compose down` to stop while keeping data. See [docs/operations/RELEASE.md](docs/operations/RELEASE.md) for packaged release verification, encrypted backups, and restore commands.

### Option 2: Local Development (Node.js 24.13+)

Prerequisites: **Node.js >=24.13** (24.x line), **npm**, **Python 3** (for specification and browser checks), and **`espeak-ng`** (optional, for local speech synthesis outside Docker).

```sh
ONNXRUNTIME_NODE_INSTALL_CUDA=skip ONNXRUNTIME_NODE_INSTALL=skip npm ci
npm run models
npm run build
HOST=127.0.0.1 npm start
```

- `npm run models` downloads and verifies the pinned local text, vision, and speech weights under `var/`.
- Startup automatically initializes and seeds `var/twiggy.sqlite` from the unmodified dataset in [data/twiggy_genie_v1/](data/twiggy_genie_v1/README.md).
- On exFAT volumes, use `npm ci --no-bin-links` and point `DB_PATH` to a local POSIX filesystem.
- Open `http://127.0.0.1:3000/` and check `http://127.0.0.1:3000/health`.

### Configuration (`.env`)

Copy [.env.example](.env.example) to `.env` for local overrides (`npm start` loads it automatically; never commit `.env` or secrets):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT`, `HOST` | `3000`, `0.0.0.0` | Listener port and bind address (use `127.0.0.1` for loopback-only access) |
| `DB_PATH` | `var/twiggy.sqlite` | Canonical SQLite database path (`/data/twiggy.sqlite` in Docker) |
| `STEP_MS` | `30000` | Simulated order-status interval in ms (minimum `1000`) |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | *(blank)*, `gpt-4.1-mini` | Optional structured food-search hints; leave blank for 100% offline operation |
| `FOOD_KNOWLEDGE_REQUIRE_REVIEWED` | `0` | Set to `1` to require reviewed recipe/kitchen evidence for allergy exclusions |
| `FOOD_KNOWLEDGE_SYNTHETIC` | `0` | Enable synthetic test evidence only in isolated fixture instances |
| `PUBLIC_ORIGIN`, `TRUST_PROXY`, `INSPECTOR_ORIGIN` | *(unset)* | Optional reverse-proxy origin, proxy trust, and extra allowed browser origins |

### Connect an External MCP Client

Mint a fresh evaluation bearer token and exercise the Streamable HTTP endpoint at `/mcp`:

```sh
BASE=http://127.0.0.1:3000
TOKEN=$(curl --fail --silent --show-error "$BASE/api/eval/token" \
  -H 'Content-Type: application/json' \
  --data '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | node -p 'JSON.parse(require("fs").readFileSync(0)).token')

npx --yes @modelcontextprotocol/inspector@2.20.0 --cli "$BASE/mcp" \
  --transport http --header "Authorization: Bearer $TOKEN" --method tools/list

npx --yes @modelcontextprotocol/inspector@2.20.0 --cli "$BASE/mcp" \
  --transport http --header "Authorization: Bearer $TOKEN" \
  --method tools/call --tool-name get_menu --tool-arg restaurant_id=R001

unset TOKEN
```

Use `/mcp?extensions=planning`, `/mcp?extensions=commerce`, or `/mcp?extensions=all` (21 tools + read-only resources and prompts) for extended capabilities. See [docs/api/API.md](docs/api/API.md) and [docs/modules/COMMERCE.md](docs/modules/COMMERCE.md).

### Run Checks and Evaluation

```sh
unset OPENAI_API_KEY OPENAI_MODEL
npm run lint
npm run check
npm run build
npm test
python3 scripts/check_specification.py

trial="$(mktemp -d)"
DB_PATH="$trial/official.sqlite" npm run bench
python3 tests/check_bench.py "$trial/official.sqlite"
```

---

## Scope and Limitations

- **Local Docker scope:** The supported target is a single persistent local instance (SQLite + derived PGlite projection). Public hosting, horizontal scaling, and billing remain deferred.
- **Simulated commerce:** Orders, inventory mutations, and delivery progression are simulated. No real payments, tax filings, or restaurant dispatches occur.
- **Food-safety evidence:** Bundled catalogue allergen tags are synthetic menu-level declarations. The app cannot guarantee real restaurant ingredients, recipes, or kitchen cross-contact safety without authorized, reviewed establishment evidence.
- **Synthetic evaluation:** Official 40-case Bench runs and recommendation cohorts use synthetic fixtures and cannot be extrapolated as production-generalization proof.
- **Independent approval status:** Earlier SkyDive independent reviews apply strictly to their named historical commits (e.g., `ab93275`). Independent full-product qualification for the merged `main` release remains open.

---

## Documentation

Start at the **[Documentation Index](docs/README.md)** for the full map of canonical guides and archived historical records.

| Category | Canonical Documents |
| --- | --- |
| **Product** | [Product Features (Authoritative Spec)](docs/product/FEATURES.md) · [Problem Statement](docs/product/PROBLEM_STATEMENT.md) · [Completion Checklist Rules](docs/product/COMPLETION_CHECKLIST_RULES.md) |
| **Architecture** | [System Architecture & Storage](docs/architecture/ARCHITECTURE.md) |
| **API & MCP** | [REST & MCP Contracts](docs/api/API.md) |
| **Modules** | [Commerce & Delivery](docs/modules/COMMERCE.md) · [Food Knowledge](docs/modules/FOOD_KNOWLEDGE.md) · [Meal Planning & Groups](docs/modules/PLANNING.md) · [Recommendations & Retrieval](docs/modules/RECOMMENDATIONS.md) · [Genie Control Room](docs/modules/CONTROL_ROOM.md) |
| **Operations** | [Local Verification, Docker Release & Backup/Restore](docs/operations/RELEASE.md) |
| **Quality & Status** | [Current Product Status](docs/quality/STATUS.md) · [Specification Ledger](docs/quality/SPECIFICATION_LEDGER.md) · [Official Evaluation](docs/quality/EVALUATION.md) · [Engineering Handoff](docs/quality/ENGINEERING_HANDOFF.md) · [AI Usage Log](docs/quality/AI_USAGE.md) · [Documentation Map](docs/quality/DOCUMENTATION_MAP.md) |
| **Archive** | [Historical Audits, Remediation & Release Checkpoints](docs/README.md#historical-archive) |
| **Root Agent Rules** | [AGENTS.md](AGENTS.md) |
