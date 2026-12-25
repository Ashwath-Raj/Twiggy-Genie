# Genie Control Room

Platform operators open **Workspace tools → Genie Control Room**. Operator grants use the local administrator CLI documented in the project README. The customer chat routes every turn through a supervisor and records its outcome in SQLite.

## Follow a customer turn

**Workflows** shows the latest 100 turns, elapsed time, intent, search profile, tool count and repeat count. Select a turn to view individual stages. The conversation handler interprets the request, applies the current order policy and delegates typed tool calls to discovery, cart, checkout or delivery. Explicit meal-combination requests check two distinct dish families from one restaurant against current restrictions and the remaining cart budget. The planning specialist can return a saved plan, scheduled-draft details, spending summary or group navigation.

The supervisor permits eight MCP attempts and one optional model request per turn. Before each tool invocation it checks the request against the intent, remaining 18-second execution budget and repeated operation signature. Each MCP call has a maximum six-second timeout. Read transport failures can retry once. An uncertain cart mutation, placement or cancellation is never replayed by the supervisor. A purchase still requires the separate commerce confirmation. Output from a hosted model supplies only validated search hints.

**Policy decisions** shows recent tool acceptances and rejections, authorization failures, order totals, item counts and confirmation stages. Operational records contain stage names, catalogue IDs, field names, counts, latencies and enumerated outcomes. Raw conversations, addresses, credentials, confirmation IDs and customer IDs are omitted from these views. SQLite bounds workflow history to about 2,000 completed turns and policy decisions to about 5,000. Existing customer-owned dialogue history follows the application's account retention rules.

**Retrieval explorer** runs an operator query against a selected collection, displays the dataset version, and exposes lexical, semantic and reranking signals. Preference and conversation collections are scoped to the signed-in account.

## Compare configurations

**Experiments** runs six versioned discovery cases addressing literal dish names, aliases, spelling, budgets, allergens and an underspecified request. Each arm uses an isolated synthetic vegetarian account and reads the real authenticated MCP catalogue and restaurant menu for each case. The account is deleted after the run. The single planner uses discovery ordering. The specialist strategy independently extracts literal constraints and reorders results using a second menu read. Sequential and parallel modes change the scheduling of those same two reads. Compare one dimension at a time when attributing a difference.

Each named case counts as a hit when a returned discovery result matches the expected dish. The underspecified request accepts clarification or a nonempty eligible result set. Any vegetarian, allergen or price violation in either read prevents that sample from passing. The exported JSON includes the suite version, build identifier, dataset version, actual provider path, model/prompt fingerprint, candidate IDs, stage names, elapsed times, token counts and cost when measurable. A local run costs zero provider dollars. Single-run timings depend on model and database warmup.

**Model registry** displays versioned prompts, provider availability and promotion history. Promotion affects the live search-hint profile. For eligibility, both arms must use the same planning and scheduling strategies, exercise their configured providers, preserve every baseline hit, and produce zero candidate violations with no candidate model fallback. At promotion time the server rechecks the active baseline, provider configuration, build and dataset. A rollback must refer to the latest promotion. These discovery checks cover six cases. The full commerce and release regressions remain separate.

## Provider and build settings

| Variable | Use |
| --- | --- |
| `BUILD_REVISION` | Deployment source identity. If absent, a digest of the server TypeScript sources identifies local builds. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Optional primary hosted search hints. Default model is `gpt-4.1-mini`. |
| `GENIE_SECONDARY_BASE_URL`, `GENIE_SECONDARY_API_KEY`, `GENIE_SECONDARY_MODEL` | Optional secondary provider with an OpenAI-compatible Responses API and structured output. |
| `GENIE_SECONDARY_REASONING_EFFORT` | Set to `none` for compatible reasoning models to reserve the response budget for structured output. |
| `GENIE_INPUT_USD_PER_MILLION`, `GENIE_OUTPUT_USD_PER_MILLION` | Optional primary input and output token prices for estimation. |
| `GENIE_SECONDARY_INPUT_USD_PER_MILLION`, `GENIE_SECONDARY_OUTPUT_USD_PER_MILLION` | Secondary provider prices. |
| `GENIE_MAX_HINT_USD` | Optional per-request ceiling. A price must be configured for both input and output. Unknown or unaffordable estimates disable that hosted profile under the ceiling. |

Hosted experiment arms require an explicit operator opt-in. Local regression tests run without provider keys. The per-turn model output limit is 180 tokens.

## API and verification

All endpoints under `/api/control` require an authenticated platform operator.

| Method and path | Result |
| --- | --- |
| `GET /api/control` | Recent workflows, policies, budgets, experiments and registry |
| `GET /api/control/workflows/:id` | Ordered stages and restricted metadata |
| `POST /api/control/experiments` | Runs baseline and candidate arms on the local service |
| `POST /api/control/promote` | Promotes an eligible experiment by ID |
| `POST /api/control/rollback` | Reverts the expected active promotion by version |

Run `node --test tests/control.test.ts` to verify operator access, supervisor budgets, real comparisons, price ceilings and conversational meal combinations. Run `uv run --with playwright python tests/control_browser.py` after a frontend build to exercise operator navigation and JSON export in Chromium.

For a machine that already has the Ollama model `gemma4:e2b-it-q4_K_M`, run `node tests/control-local-provider.mjs` against its loopback endpoint. The measured run completed one structured model request (100 reported tokens) and handled five other inputs locally. Both configurations passed five of six cases and incurred zero provider charges. The spelling case missed its target in both arms. The model's default reasoning consumed the output allowance in an earlier run, which produced a fallback. The verified run used secondary reasoning effort `none`. The operator did not promote either profile. See [local-provider results](../../evidence/control-room/local-provider.json) and [browser results](../../evidence/control-room/browser.json).
