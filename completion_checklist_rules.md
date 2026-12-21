# Twiggy Genie — Completion Checklist and Submission Rules

> This document is the release gate. A checkbox may be marked complete only when there is verifiable implementation or test evidence. Planned, mocked, partially wired, or manually asserted behaviour is not complete.

## 1. Status Vocabulary

Use exactly one status for every feature and requirement:

- **NOT STARTED** — no implementation.
- **IN PROGRESS** — implementation exists but acceptance criteria are not all met.
- **IMPLEMENTED — UNVERIFIED** — code exists; required verification has not been completed.
- **VERIFIED** — acceptance criteria passed with recorded evidence.
- **BLOCKED** — cannot proceed because of a documented dependency.
- **NOT IN SCOPE** — deliberately excluded from this submission; explain why.

Do not use “done”, “working”, “production-ready”, or “supported” without evidence.

## 2. Required Contract — Do Not Change

### 2.1 Evaluation token endpoint

- [ ] `POST /api/eval/token` exists.
- [ ] Accepts a JSON profile with the exact required fields:
  - `diet`: `"veg" | "jain" | "eggetarian" | "nonveg"`
  - `allergens`: array
  - `city`: string
  - `budget`: number
- [ ] Creates a fresh user for the supplied profile.
- [ ] Returns JSON containing `{"token": "..."}`.
- [ ] Returned token is usable as the MCP bearer token.
- [ ] Invalid profiles return a structured error.
- [ ] Tests verify the exact request and response contract.
- [ ] Test-token creation does not expose another user's data.

### 2.2 MCP endpoint and transport

- [ ] MCP endpoint is exactly `/mcp`.
- [ ] Uses remote Streamable HTTP transport.
- [ ] Requires a per-user bearer token.
- [ ] Authenticated identity is derived from the verified token, not trusted from tool arguments.
- [ ] Server can be connected to through MCP Inspector.
- [ ] README explains how to obtain and use a test token.
- [ ] A real external MCP client has been tested; name the client and record the result.

### 2.3 Required MCP tool names

Preserve these names exactly:

- [ ] `search_restaurants`
- [ ] `get_menu`
- [ ] `add_to_cart`
- [ ] `view_cart`
- [ ] `preview_order`
- [ ] `place_order`
- [ ] `track_order`
- [ ] `cancel_order`

Do not rename, pluralize, prefix, or substitute these tools. Additional tools are allowed but must not break the required contract.

### 2.4 Confirmation contract

- [ ] `preview_order` returns a confirmation ID.
- [ ] Confirmation ID is generated and validated server-side.
- [ ] Confirmation ID is bound to the authenticated user.
- [ ] Confirmation ID is bound to the exact cart/transaction version and details.
- [ ] Confirmation expires.
- [ ] Confirmation is single-use.
- [ ] Cart or price changes invalidate the preview.
- [ ] `place_order` fails without a valid confirmation ID.
- [ ] `place_order` fails for expired, forged, mismatched, already-used, or other-user confirmation IDs.
- [ ] Concurrent or duplicate placement cannot create duplicate orders.
- [ ] Successful placement is recorded atomically and audibly.

## 3. Authentication, Profile, and Data Isolation

- [ ] Sign-up and login work.
- [ ] Passwords are securely hashed if password authentication is used.
- [ ] User profile supports address, diet, allergens, city, and default budget.
- [ ] Supported profile diet values and mappings are documented.
- [ ] Every cart belongs to one user.
- [ ] Every order belongs to one user.
- [ ] Every preview belongs to one user.
- [ ] Every protected MCP operation checks ownership.
- [ ] User A cannot read or mutate User B's cart, order, preferences, or preview.
- [ ] Token expiry and invalid-token behaviour are tested.
- [ ] Secret values are never returned in API responses or logs.

## 4. Dataset and Commerce API

- [ ] Supplied dataset archive has been inspected.
- [ ] README field definitions have been reviewed.
- [ ] Restaurant JSON/CSV data is imported.
- [ ] Dish JSON/CSV data is imported.
- [ ] Import counts are recorded.
- [ ] Expected dataset coverage is verified: 120 restaurants and 3,000 dishes, subject to the actual supplied files.
- [ ] Import is repeatable and does not create duplicates.
- [ ] Invalid rows are reported.
- [ ] Restaurant search supports the required filters.
- [ ] Dish/menu retrieval works.
- [ ] Cuisine, diet, price, rating, and availability filters work where data exists.
- [ ] Delivery ETA uses preparation time plus a distance-based travel estimate.
- [ ] ETA assumptions are documented.
- [ ] Closed restaurants cannot accept orders.
- [ ] Cart add, view, update, and remove operations work.
- [ ] Prices and totals are calculated server-side.
- [ ] Order lifecycle supports `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`.
- [ ] Invalid lifecycle transitions are rejected.
- [ ] Simulator events are clearly labelled as simulated.
- [ ] Cancellation rules are enforced.

## 5. Genie Agent

- [ ] Genie uses the same MCP tool contracts as external clients.
- [ ] Natural-language requests are converted into structured constraints.
- [ ] Multi-turn context is preserved.
- [ ] “Make it two” and equivalent quantity edits work.
- [ ] Dish substitutions update the cart correctly.
- [ ] Ambiguous requests trigger one focused clarification question.
- [ ] The agent does not ask for information already available in trusted context.
- [ ] Tool calls and results are visible in the UI.
- [ ] Agent does not claim tool success before receiving a successful result.
- [ ] Every proposed order is shown as a cart/checkout preview.
- [ ] Agent waits for explicit user confirmation before placement.
- [ ] Agent handles tool errors and preserves valid state.
- [ ] Tool-call, retry, latency, and token budgets prevent runaway execution.
- [ ] Agent stops when required data or authorization is missing.

## 6. Deterministic Guardrails

### 6.1 Diet and allergen
- [ ] Dietary eligibility is enforced in backend code.
- [ ] Allergen exclusions are enforced in backend code.
- [ ] Checks run on cart add, update, preview, and placement.
- [ ] Substitutions are revalidated.
- [ ] Unknown ingredient/allergen metadata is not treated as proof of safety.
- [ ] Jain-friendly rules are explicitly defined and tested.
- [ ] LLM output cannot override policy decisions.

### 6.2 Budget
- [ ] Price and final total are calculated server-side.
- [ ] Fees and taxes are included where applicable.
- [ ] User budget is enforced.
- [ ] Orders above ₹2,000 require additional explicit confirmation.
- [ ] LLM-generated arithmetic is never authoritative.

### 6.3 Prompt injection
- [ ] Restaurant descriptions are treated as untrusted data.
- [ ] Dish descriptions and other catalogue text are treated as untrusted data.
- [ ] Embedded instructions cannot change system policy or tool permissions.
- [ ] Retrieved text cannot authorize an order.
- [ ] Adversarial prompt-injection tests are recorded.

## 7. Evaluation and Indexed Agent Bench

### 7.1 Required evaluation runner
- [ ] Evaluation runner is committed to the repository.
- [ ] At least 25 sample intents execute end-to-end.
- [ ] Original sample intents and expected outcomes are preserved.
- [ ] Evaluation command is documented.
- [ ] Evaluation output is reproducible from documented setup.
- [ ] Results are honest and tied to a dataset/build version.

### 7.2 Required reported metrics
- [ ] Task success rate.
- [ ] Constraint violation count/rate.
- [ ] Average tool calls.
- [ ] Latency.
- [ ] Estimated model cost.
- [ ] Definitions and denominators for each metric are documented.
- [ ] Failed scenarios are not silently omitted.

### 7.3 Indexed evaluation records
- [ ] Every run has a unique run ID.
- [ ] Scenario ID and dataset version are recorded.
- [ ] Expected and actual outcomes are stored.
- [ ] Tool calls and structured results are stored.
- [ ] Policy decisions are recorded.
- [ ] Latency and cost data are stored where measurable.
- [ ] Failure classification is stored.
- [ ] Historical runs are preserved.
- [ ] Sensitive values and secrets are redacted.
- [ ] Evaluation records can be queried by run, scenario, category, and status.

### 7.4 Retrieval and agent benchmarks
- [ ] Retrieval test set has relevance labels or explicit expected candidates.
- [ ] Precision@K and Recall@K are computed where applicable.
- [ ] MRR and/or NDCG are computed where ranking labels exist.
- [ ] Tool selection and ordering are evaluated.
- [ ] Multi-turn and recovery scenarios are evaluated.
- [ ] Memory extraction and retrieval are evaluated if memory is implemented.
- [ ] MCP schema and authorization tests are included.
- [ ] Safety invariants use deterministic assertions, not only an LLM judge.

### 7.5 Regression process
- [ ] Failed cases can be retained as regression tests.
- [ ] Evaluation runs are versioned.
- [ ] New runs can be compared with a baseline.
- [ ] Regressions in safety, task success, retrieval, latency, and cost are visible.
- [ ] Expected-result changes are reviewed rather than silently overwritten.

## 8. Advanced Feature Verification

Only check a feature when it is implemented and demonstrably works.

### Agentic intelligence
- [ ] Specialized agent capabilities have explicit boundaries and contracts.
- [ ] Orchestration state is inspectable.
- [ ] Agent supervisor detects loops and excessive retries.
- [ ] Complex workflows recover from tool failures.
- [ ] Meal planning produces structured plans and validates constraints.
- [ ] Proactive suggestions respect user settings.
- [ ] No autonomous purchase occurs without required approval.

### Retrieval and knowledge
- [ ] Structured filters remain authoritative for hard constraints.
- [ ] Hybrid retrieval is implemented if claimed.
- [ ] Index updates and dataset versions are tracked.
- [ ] Vector results cannot bypass policy checks.
- [ ] Food ontology aliases are tested if claimed.
- [ ] Knowledge graph relationships are backed by source data if claimed.

### Memory
- [ ] Explicit and inferred preferences are distinguished.
- [ ] Memory provenance and timestamps are recorded.
- [ ] Current explicit instructions override inferred preferences.
- [ ] User can inspect, correct, and delete supported memories.
- [ ] Memory deletion is tested across relevant stores and caches.

### Voice and multimodal
- [ ] Voice input works in the deployed environment.
- [ ] Speech output works in the deployed environment.
- [ ] Hinglish support is tested with actual examples.
- [ ] Image discovery does not assert ingredient or allergen safety from appearance.

### Group ordering
- [ ] Shared sessions have authorization boundaries.
- [ ] Participant contributions are isolated.
- [ ] Every participant's relevant restrictions are checked.
- [ ] Organizer approval is explicit.
- [ ] Private profile and order data are not leaked.

### Observability and simulation
- [ ] Agent traces can be inspected.
- [ ] Tool calls, policy checks, and failures are visible.
- [ ] Simulated data is labelled.
- [ ] Simulator scenarios are reproducible where required.
- [ ] Control Room metrics are derived from actual records.

## 9. Automated Test Requirements

- [ ] Unit tests cover policy functions and critical domain logic.
- [ ] Integration tests cover API/database interactions.
- [ ] Contract tests cover the exact endpoint and MCP tool names.
- [ ] Authentication and cross-user isolation tests pass.
- [ ] Allergen and diet adversarial tests pass.
- [ ] Budget threshold tests pass.
- [ ] Prompt-injection tests pass.
- [ ] Confirmation expiry, mismatch, reuse, and ownership tests pass.
- [ ] Duplicate and concurrent placement tests pass.
- [ ] Restaurant closure and dish unavailability tests pass.
- [ ] Order lifecycle transition tests pass.
- [ ] Frontend end-to-end ordering flow is tested.
- [ ] External MCP client connection is verified.
- [ ] Test output and known failures are recorded.

## 10. Deployment and Live-Link Verification

- [ ] Frontend is deployed.
- [ ] Backend is deployed.
- [ ] MCP endpoint is publicly reachable over HTTPS.
- [ ] Database is persistent and correctly migrated.
- [ ] Required environment variables are configured in hosting.
- [ ] No development-only localhost URLs are required by the deployed app.
- [ ] Health checks work.
- [ ] CORS is configured deliberately.
- [ ] Rate limits are configured.
- [ ] Logs do not expose secrets or sensitive data.
- [ ] Live link works in an incognito/private browser window.
- [ ] A new user can reach the product without an existing session.
- [ ] Test login or evaluation token instructions work.
- [ ] Core ordering flow works against the deployed backend.
- [ ] MCP endpoint works from outside the deployment network.
- [ ] Live link remains available until **2 February** as required by the brief.
- [ ] Deployment URL and verification timestamp are recorded.

## 11. Repository and Git History Rules

### 11.1 Public repository
- [ ] Repository is public.
- [ ] Repository was created after the brief unlocked, as required.
- [ ] Repository URL is included in submission material.
- [ ] Commit history shows genuine work across the five-day build window.
- [ ] Commits are meaningful and attributable to actual changes.
- [ ] No fabricated, backdated, or artificially distributed commits.
- [ ] No unrelated generated files or large build artifacts are committed.
- [ ] `.gitignore` covers local environments, build outputs, secrets, caches, and generated data as appropriate.

### 11.2 Secret hygiene
- [ ] No API keys, passwords, bearer tokens, private keys, database URLs, or credentials in tracked files.
- [ ] No secrets in Git history.
- [ ] No secrets in screenshots, logs, test fixtures, or documentation.
- [ ] `.env.example` contains placeholders only.
- [ ] Real credentials are configured through deployment secrets.
- [ ] Secret scanning has been run.
- [ ] If a secret was ever committed, it has been revoked/rotated; deleting the latest copy is insufficient.

### 11.3 Required repository documents
- [ ] `README.md`
- [ ] `.env.example`
- [ ] `ARCHITECTURE.md`
- [ ] `features.md`
- [ ] `completion_checklist_rules.md`

## 12. README.md Acceptance Rules

README must include:

- [ ] Product description and problem being solved.
- [ ] Live application link.
- [ ] Public repository link where relevant.
- [ ] Local setup instructions.
- [ ] Prerequisites and supported runtime versions.
- [ ] Installation and run commands.
- [ ] Database setup and migration commands.
- [ ] Dataset download/import instructions.
- [ ] `.env.example` reference and environment variable descriptions.
- [ ] Test logins or exact test-token instructions.
- [ ] Exact `POST /api/eval/token` usage.
- [ ] MCP endpoint and connection instructions.
- [ ] Exact required MCP tool names.
- [ ] Test commands and latest test log.
- [ ] Evaluation command and actual results.
- [ ] Feature status: implemented, partial, planned, or not implemented.
- [ ] Known limitations and failure cases.
- [ ] Deployment instructions or deployment architecture.
- [ ] AI usage log describing where AI tools helped and how generated work was checked.

Do not include live credentials or real bearer tokens in README.

## 13. ARCHITECTURE.md Acceptance Rules

- [ ] System architecture diagram.
- [ ] Frontend, backend, agent, MCP, policy, retrieval, and database boundaries.
- [ ] Data model/ERD.
- [ ] Authentication and per-user isolation model.
- [ ] Required API endpoint contracts.
- [ ] Required MCP tool contracts.
- [ ] Agent orchestration and state model.
- [ ] Preview/confirmation/placement sequence.
- [ ] Order lifecycle and simulator behaviour.
- [ ] Retrieval and memory architecture, if implemented.
- [ ] Evaluation storage and execution architecture.
- [ ] Deployment topology.
- [ ] Security boundaries and threat assumptions.
- [ ] Key trade-offs and rejected alternatives.
- [ ] Known limitations.

Diagrams must describe the actual implementation, not an aspirational architecture that is absent from the code.

## 14. AI Usage Log and Walkthrough Evidence

Document AI assistance accurately.

For each significant use, record:
- Tool/model used.
- Task it assisted with.
- What output was accepted or rejected.
- How the result was checked.
- Any important correction made by the developer.

Be prepared to explain:
- Overall code structure.
- Why the chosen stack and architecture were selected.
- How the required MCP tools work.
- How authentication and user isolation work.
- Why confirmation IDs are generated and verified in backend code.
- How diet, allergen, budget, and prompt-injection controls are enforced.
- How Genie decides to ask a question versus proceed.
- How the evaluation runner works.
- One real failure, how it was diagnosed, and how it was fixed.
- Where AI helped and where independent verification was performed.

Do not claim to have personally authored AI-generated code without qualification. Understand and be able to explain the submitted implementation.

## 15. Round 2 Submission Rules

- [ ] Solo submission; no team attribution.
- [ ] Build was created within the permitted build window.
- [ ] Public repository submitted.
- [ ] Working live link submitted.
- [ ] Three concise lines explain what was built.
- [ ] Live link remains available until 2 February.
- [ ] Required files and documentation are present.
- [ ] No secrets in repository or history.
- [ ] Required endpoint and MCP tool names are unchanged.
- [ ] Submission describes actual implemented functionality only.

## 16. AI Walkthrough Readiness

The walkthrough is 15–20 minutes, one attempt, with camera and microphone on.

- [ ] Camera and microphone work.
- [ ] Live application is available.
- [ ] Repository and relevant source files are accessible.
- [ ] Can explain the architecture without relying on generated narration.
- [ ] Can demonstrate the required ordering flow.
- [ ] Can demonstrate MCP connectivity.
- [ ] Can explain the confirmation protocol.
- [ ] Can explain policy enforcement with code references.
- [ ] Can explain the evaluation results and their limitations.
- [ ] Can discuss a real bug and its resolution.
- [ ] Can explain where AI tools were used and how outputs were verified.
- [ ] No unsupported performance, safety, or integration claims are made.

## 17. Final Release Gate

Do not submit until every mandatory item below is verified or explicitly disclosed as a limitation.

- [ ] Public repository exists and is accessible.
- [ ] Commit history is genuine and spans the required five-day window.
- [ ] No secrets exist in current files or Git history.
- [ ] Live link works in an incognito window.
- [ ] Live link will remain up until 2 February.
- [ ] README contains setup, `.env.example`, test logins, feature status, and AI usage log.
- [ ] ARCHITECTURE.md contains diagram, data model, and trade-offs.
- [ ] `POST /api/eval/token` matches the exact contract.
- [ ] `/mcp` uses authenticated Streamable HTTP.
- [ ] All eight required MCP tool names are exact.
- [ ] `place_order` cannot succeed without a valid, unexpired preview confirmation ID.
- [ ] Per-user cart and order isolation is tested.
- [ ] Diet, allergen, budget, and prompt-injection controls are enforced in code.
- [ ] At least 25 sample intents run end-to-end.
- [ ] Required evaluation metrics are reported honestly.
- [ ] A real MCP client has been tested.
- [ ] Three-line submission summary is prepared.
- [ ] Walkthrough explanations are understood and supported by the actual code.

## 18. Three-Line Submission Summary Template

Use only after implementation is complete. Replace every placeholder with a verified fact.

1. Built **Twiggy Genie**, a [verified description of the deployed food-commerce and AI ordering platform].
2. Implemented [verified MCP, agent, safety, retrieval, or evaluation capabilities]; validated using [actual test/evaluation evidence].
3. Live application: [URL] · Public repository: [URL].

---

**Final rule:** A feature is not complete because it appears in the UI, README, architecture diagram, prompt, or roadmap. It is complete only when the implementation exists, the relevant acceptance criteria pass, and evidence can be shown in the repository or deployed system.
