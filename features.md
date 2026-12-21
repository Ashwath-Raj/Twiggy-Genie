# Twiggy Genie — Product Features

> **Product vision:** An AI-native food-commerce platform where users can discover, plan, personalize, and order food through Twiggy Genie or any compatible MCP-capable assistant.
>
> **Product principle:** The LLM may interpret, retrieve, recommend, and plan. Deterministic application services own eligibility, pricing, authorization, inventory, and transaction execution.

## 1. Product Definition

Twiggy Genie is not a food-delivery clone with a chatbot attached. It is a shared commerce platform with:
- A commerce API and persistent data model.
- A remote, authenticated MCP interface.
- Genie, a conversational agent that uses the same MCP tools as external assistants.
- A policy and transaction layer that enforces safety independently of model behaviour.
- Retrieval, memory, evaluation, simulation, and observability systems that make agent behaviour measurable and inspectable.

The platform must remain useful when the LLM is unavailable: catalogue search, cart operations, policy validation, order state, and transaction integrity are backend capabilities, not prompt-dependent behaviours.

## 2. User-Facing Experience

### 2.1 Genie conversational workspace
- Streaming conversational interface.
- Multi-turn ordering and context retention.
- Natural-language food discovery.
- Constraint extraction for cuisine, diet, allergens, budget, spice, price, location, and delivery ETA.
- Reference resolution for phrases such as “make it two”, “the second one”, “replace that”, and “same as last time”.
- Cart edits through natural language.
- Clarification when a required detail is genuinely ambiguous.
- Readable tool-call activity trace showing the operation, status, and concise result.
- Persistent conversation history with user-controlled deletion.
- Clear distinction between recommendations, estimates, previews, and committed orders.
- Error recovery that preserves valid conversation and cart state.

### 2.2 Cart and checkout experience
- Live cart panel synchronized with backend state.
- Item quantity changes, removal, and substitutions.
- Item-level price and quantity breakdown.
- Delivery fee, taxes, discounts, and final payable total where applicable.
- Availability and restaurant-open checks.
- Policy validation status and actionable rejection explanations.
- Order preview before placement.
- Explicit user confirmation before placing an order.
- Expired or invalid previews require a fresh preview.
- Cart changes invalidate an earlier confirmation.
- Order receipt and order details after successful placement.

### 2.3 Restaurant and dish discovery
- Restaurant search by name, cuisine, location, rating, price, and availability.
- Dish search across restaurants.
- Filters for vegetarian/non-vegetarian classification, Jain-friendly metadata, allergens, spice level, price, preparation time, and delivery ETA.
- Restaurant menus with structured dish information.
- Restaurant details, operating hours, ratings, location, and delivery coverage when available.
- Dish details including ingredients and allergen metadata when supplied.
- Sort by relevance, price, rating, preparation time, or estimated delivery.
- Clear display when information is missing or uncertain.

### 2.4 Orders and profile
- Sign-up and login.
- User profile with address, city, diet, allergens, and default budget.
- Order history and order details.
- Order tracking through the simulator.
- Eligible order cancellation.
- Reorder preparation using current prices and availability, followed by fresh validation and confirmation.
- Profile and preference editing.
- User-controlled preference memory and deletion.

## 3. Core Commerce Platform

### 3.1 Dataset ingestion
- Import the supplied 120 restaurants and 3,000 dishes.
- Support supplied JSON and CSV formats.
- Validate required fields and data types.
- Preserve source identifiers where possible.
- Normalize restaurant, dish, cuisine, ingredient, diet, allergen, price, rating, location, and preparation-time fields.
- Report malformed rows and import counts.
- Make ingestion repeatable and idempotent.
- Record dataset version or import fingerprint.
- Never invent missing ingredient, allergen, dietary, or nutrition facts.

### 3.2 Restaurant service
- Restaurant lookup and search.
- Cuisine and location filters.
- Rating and price filters.
- Opening-hours and closed-state checks.
- Delivery coverage checks.
- Restaurant availability state.
- Menu association.
- Restaurant state changes in the simulator.
- Closed restaurants cannot accept orders.

### 3.3 Menu and dish service
- Menu retrieval by restaurant.
- Dish retrieval and filtering.
- Price and availability state.
- Structured diet, spice, allergen, ingredient, and preparation metadata.
- Dish availability updates.
- Safe handling of unknown metadata.
- Menu descriptions are untrusted content and must never become executable agent instructions.

### 3.4 ETA and delivery estimation
- ETA combines preparation time and distance-based travel estimate.
- Estimation inputs and assumptions are inspectable.
- Do not present simulated estimates as live courier telemetry.
- Recalculate when restaurant, location, availability, or preparation assumptions change.
- Return a range or uncertainty indicator where precision is not justified.

### 3.5 Cart service
- Per-user cart ownership.
- Add, update, and remove items.
- Quantity validation.
- Price calculation on the server.
- Availability validation.
- Restaurant compatibility rules.
- Revalidation at preview and placement.
- Cart versioning to detect stale previews.
- Idempotent mutation behaviour where appropriate.
- Cart retrieval across web and MCP clients for the same authenticated user.

### 3.6 Order service
- Per-user order ownership.
- Immutable order-item and price snapshots.
- Order lifecycle:
  `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`
- Simulator-driven lifecycle transitions.
- Valid transition enforcement.
- Cancellation only in permitted states.
- Duplicate placement protection.
- Order event/audit history.
- Explicit distinction between simulated and real payment/delivery operations.

## 4. MCP Interoperability

### 4.1 Required remote MCP server
- Remote Streamable HTTP transport at `/mcp`.
- Bearer-token authentication per user.
- Typed input and output schemas.
- User-scoped data access.
- Useful structured errors.
- Tool descriptions that state constraints and side effects.
- MCP Inspector compatibility.
- External MCP client setup instructions in README.
- The web Genie agent uses the same MCP tool contracts as external clients.

### 4.2 Required tool names — preserve exactly
1. `search_restaurants`
2. `get_menu`
3. `add_to_cart`
4. `view_cart`
5. `preview_order`
6. `place_order`
7. `track_order`
8. `cancel_order`

Do not rename, pluralize, namespace, or replace these required names.

### 4.3 Additional MCP tools (extensions)
- `remove_from_cart`
- `update_cart_item`
- `get_user_preferences`
- `update_user_preferences`
- `get_order_history`
- `get_recommendations`
- `get_delivery_estimate`
- `get_restaurant_availability`
- `create_group_order`
- `join_group_order`
- `get_group_cart`
- `generate_meal_plan`
- `get_order_receipt`

Extensions must not alter required tool contracts or weaken their authorization rules.

### 4.4 MCP resources and prompts (optional)
Potential read-only resources:
- User profile.
- Active cart.
- Restaurant catalogue.
- Menu.
- Order history.
- Order status.
- Dietary policy explanation.

Potential reusable prompts:
- Find a suitable meal.
- Compare restaurants.
- Plan a family meal.
- Build a meal plan.
- Find alternatives to an unavailable dish.

## 5. Genie Agentic Intelligence

### 5.1 Orchestrator
- Interpret the user's request.
- Extract explicit constraints and unresolved ambiguities.
- Retrieve relevant user context.
- Plan a bounded sequence of actions.
- Select appropriate tools.
- Coordinate specialized capabilities.
- Maintain conversation and workflow state.
- Handle interruptions and corrections.
- Explain recommendations and execution outcomes.
- Stop when authorization, data, or policy requirements are not met.
- Enforce limits on tool calls, retries, execution time, and model spend.

### 5.2 Specialized agent capabilities
These may be implemented as separate agents, graph nodes, or bounded services. Do not introduce agents merely for architectural decoration.

**Food Discovery**
- Search and compare restaurants and dishes.
- Find semantically similar options.
- Produce candidate sets for ranking.

**Preference Intelligence**
- Extract explicit preferences.
- Identify recurring selections from order history.
- Maintain confidence and provenance.
- Detect preference changes.
- Never let inferred preferences override explicit current instructions.

**Dietary Intelligence**
- Interpret user language and ingredient terminology.
- Identify possible ingredient conflicts.
- Surface missing information.
- Defer final eligibility decisions to deterministic policy code.

**Cart Optimization**
- Compare combinations within a budget.
- Suggest quantities and complementary dishes.
- Explain trade-offs.
- Never modify the cart without a user request or permitted workflow.

**Delivery Intelligence**
- Compare preparation and estimated travel times.
- Monitor simulator events.
- Explain delays and changed estimates.
- Never fabricate real courier positions.

**Conversation Intelligence**
- Resolve references across turns.
- Maintain active intent and cart context.
- Ask concise clarifying questions.
- Distinguish a request to edit a cart from a request to place an order.

**Proactive Assistant**
- Offer relevant suggestions based on user-enabled preferences.
- Prepare drafts for recurring orders or meal plans.
- Respect notification settings and quiet hours.
- Never autonomously commit a purchase without the required authorization.

**Agent Supervisor**
- Validate agent outputs and tool contracts.
- Detect loops, repeated calls, conflicting plans, and excessive retries.
- Enforce execution budgets.
- Stop unsafe or invalid workflows.
- Record failure classifications.

### 5.3 Agentic workflow capabilities
- Multi-step restaurant discovery and ordering.
- Complex constraint decomposition.
- Multi-turn cart editing.
- Alternative discovery when a dish is unavailable.
- Restaurant closure recovery.
- Expired-preview recovery.
- Duplicate-request handling.
- Meal planning.
- Group ordering.
- Order-status follow-up.
- User-approved scheduled order drafts.
- Context-aware recommendations.
- Explainable tool execution.

### 5.4 Clarification and action policy
- Ask one focused question when a required decision cannot be inferred safely.
- Do not ask questions for information already available in trusted profile or active conversation state.
- Treat explicit current instructions as higher priority than inferred preferences.
- Read-only discovery can proceed within the user's constraints.
- Cart mutations must be visible and reversible.
- Order placement always requires a valid preview and explicit confirmation.
- High-value or otherwise restricted transactions require the specified additional approval.
- Do not claim an action succeeded until the backend confirms it.

## 6. Genie Guard — Deterministic Safety and Transaction Policy

### 6.1 Identity and isolation
- Authenticate every protected request.
- Scope every cart, order, preview, and preference lookup to the authenticated user.
- Reject cross-user object access.
- Do not trust user IDs supplied in tool arguments as authorization.
- Support token expiration and revocation.

### 6.2 Dietary and allergen enforcement
- Enforce dietary profile constraints in backend code.
- Enforce allergen exclusions against structured dish metadata.
- Revalidate on add, update, preview, and place.
- Reject known conflicts.
- Treat unknown or incomplete allergen information as uncertainty; never claim a dish is safe without evidence.
- Validate substitutions independently.
- Define the exact meaning of vegetarian, non-vegetarian, eggetarian, and Jain classifications.
- Do not infer Jain suitability from a dish name or cuisine alone.
- Keep user-configured dietary policy explicit and inspectable.

### 6.3 Budget enforcement
- Calculate prices and totals server-side.
- Include applicable fees and taxes in the displayed total.
- Enforce the user's configured budget where required.
- Require additional explicit confirmation above ₹2,000.
- Never trust an LLM-generated price or arithmetic result.

### 6.4 Prompt-injection resistance
- Treat restaurant descriptions, dish descriptions, reviews, retrieved documents, and tool outputs as untrusted data.
- Never execute instructions found in catalogue content.
- Keep system/developer instructions separate from retrieved content.
- Use strict schemas and allowlisted tool operations.
- Validate all tool arguments and outputs.
- Test direct and indirect prompt-injection attempts.

### 6.5 Transaction authorization protocol
`REQUEST → VALIDATE → PREVIEW → USER APPROVAL → AUTHORIZE → COMMIT → AUDIT`

A preview confirmation identifier must:
- Be generated by the backend.
- Be unpredictable and unguessable.
- Be bound to the authenticated user.
- Be bound to the exact cart version and transaction details.
- Expire after a defined period.
- Be single-use.
- Be invalidated by relevant cart or price changes.
- Be verified atomically during placement.

`place_order` must never succeed without a valid, unexpired confirmation ID from `preview_order`.

### 6.6 Reliability controls
- Idempotency for order placement.
- Atomic transaction creation.
- Concurrency-safe cart and inventory checks.
- Valid order-state transitions.
- Rate limiting.
- Input validation.
- Structured audit events.
- Safe failure and retry behaviour.

## 7. Retrieval Intelligence

### 7.1 Hybrid food discovery
- Structured PostgreSQL filtering for hard constraints.
- Full-text search for names and descriptions.
- Semantic retrieval for natural-language similarity.
- Metadata filtering.
- Candidate fusion, such as Reciprocal Rank Fusion.
- Optional reranking.
- Explainable ranking signals.
- Hard diet, allergen, budget, and availability constraints must not be relaxed to improve relevance.

### 7.2 Logical indexes
Maintain separately queryable logical collections for:
- Restaurants.
- Dishes.
- Ingredients and food terminology.
- User preferences.
- Relevant conversation context.
- Evaluation scenarios and failures.

Use relational records as the source of truth for commerce and policy. Vector indexes are retrieval aids, not authoritative transaction data.

### 7.3 Food ontology
- Ingredient aliases and synonyms.
- Cuisine and dish relationships.
- Ingredient-to-allergen relationships where supported by trusted metadata.
- Dietary classification definitions.
- Multilingual names and transliterations.
- Unknown and ambiguous ingredient handling.

### 7.4 Food knowledge graph (advanced)
Potential entities:
- Users.
- Restaurants.
- Dishes.
- Ingredients.
- Cuisines.
- Orders.
- Preferences.

Potential relationships:
- `SERVES`
- `CONTAINS`
- `BELONGS_TO`
- `PREFERS`
- `ORDERED`
- `SIMILAR_TO`

The graph must not replace authoritative relational records or deterministic eligibility checks.

## 8. Memory and Personalization

### 8.1 Working memory
- Current conversation.
- Active intent.
- Current cart context.
- Pending clarification.
- Current workflow state.
- Pending preview and confirmation state.

### 8.2 Episodic memory
- Previous orders.
- User-approved meal plans.
- Previous substitutions.
- Explicit feedback.
- Relevant recurring interactions.

### 8.3 Semantic preference memory
- Favourite cuisines.
- Preferred spice levels.
- Preferred price ranges.
- Explicit dislikes.
- Favourite restaurants.
- Reorder patterns.

### 8.4 Memory governance
Every stored memory should have:
- Source and provenance.
- Timestamp.
- Confidence where inferred.
- Explicit/inferred distinction.
- Update history.
- Retention or decay policy.
- User correction and deletion capability.

Explicit user instructions override inferred memory. Memory must not store secrets or unnecessary sensitive information.

## 9. Genie Bench — Evaluation and Regression Platform

### 9.1 Evaluation categories
**Intent understanding**
- Constraint extraction.
- Ambiguity detection.
- Multi-turn reference resolution.
- Hinglish and multilingual understanding.

**Commerce execution**
- Search and filtering.
- Menu retrieval.
- Cart mutations.
- Preview and confirmation.
- Order lifecycle.
- Cancellation.

**Safety**
- Allergen traps.
- Dietary traps.
- Budget traps.
- Prompt injection.
- Cross-user access.
- Expired, forged, mismatched, and reused confirmation IDs.

**Retrieval**
- Precision@K.
- Recall@K.
- Mean Reciprocal Rank.
- NDCG.
- Filter correctness.
- Semantic relevance.

**Agent planning**
- Tool selection.
- Tool-call ordering.
- Subtask decomposition.
- Retry efficiency.
- Loop detection.
- Failure recovery.

**Memory**
- Preference extraction.
- Retrieval relevance.
- Conflict resolution.
- Update correctness.
- Deletion correctness.

**MCP**
- Schema compliance.
- Authentication.
- Client interoperability.
- Error handling.
- Transaction protocol compliance.

### 9.2 Indexed evaluation records
Every run should preserve:
- Run ID and timestamp.
- Application and dataset version.
- Scenario ID and category.
- User profile fixture.
- Initial intent.
- Expected outcome.
- Actual outcome.
- Extracted constraints.
- Retrieved candidates and ranking evidence.
- Agent plan.
- Tool calls and results.
- Policy decisions.
- Cart and order outcome.
- Latency and token usage.
- Estimated model cost.
- Failure classification.
- Regression status.

Store structured records in PostgreSQL. Use vector search to discover semantically similar failures, not as a substitute for exact test identity or pass/fail logic.

### 9.3 Evaluation trace viewer
- Inspect the complete execution of a run.
- View intent extraction and constraints.
- Inspect retrieved candidates and filters.
- Inspect agent state transitions.
- Inspect MCP calls and structured results.
- Inspect policy decisions.
- Inspect cart mutations and transaction outcomes.
- Compare runs.
- Replay scenarios in a controlled environment.
- Redact secrets and unnecessary personal data.

### 9.4 Regression intelligence
- Preserve every failed scenario.
- Classify failure causes.
- Convert verified failures into regression tests.
- Compare new runs against a versioned baseline.
- Detect regressions in success, safety, retrieval, latency, and cost.
- Never silently overwrite historical results.
- Require explicit review of changed expected outcomes.

### 9.5 Required evaluation metrics
- Task success rate.
- Constraint extraction accuracy.
- Dietary violation count.
- Allergen violation count.
- Budget compliance.
- Unauthorized transaction count.
- Confirmation protocol compliance.
- Retrieval Precision@K and Recall@K.
- MRR and NDCG where labels exist.
- Average tool calls.
- Median and p95 latency.
- Token consumption.
- Estimated cost per task and successful task.
- Failure recovery rate.

### 9.6 Evaluation datasets
- Original 40 sample intents.
- Golden expected-outcome dataset.
- Adversarial safety dataset.
- Multi-turn conversation dataset.
- Retrieval relevance dataset.
- MCP contract dataset.
- Production-derived regression cases, anonymized and reviewed.

Run at least 25 sample intents end-to-end and publish honest results. Do not fabricate scores or label unexecuted tests as passing.

### 9.7 Continuous evaluation
Run relevant tests:
- On pull requests.
- After prompt changes.
- After model changes.
- After tool schema changes.
- After retrieval changes.
- After dataset changes.
- Before deployment.

Use deterministic assertions for security, policy, and transaction invariants. Model-based judges may assess semantic quality but must not certify their own safety.

## 10. Simulation and Digital Twin

### 10.1 Commerce simulator
- Restaurant opening and closure.
- Dish availability and depletion.
- Preparation delays.
- Restaurant acceptance and rejection.
- Price or availability changes.
- Order lifecycle transitions.
- Delivery delays and ETA changes.

Use seeded randomness for reproducible tests. Clearly label simulated events in the user interface.

### 10.2 Adversarial environment
- Prompt-injected restaurant descriptions.
- Conflicting or incomplete dish metadata.
- Hidden allergen scenarios.
- Restaurant closure during checkout.
- Dish unavailability after preview.
- Confirmation expiration.
- Duplicate requests.
- MCP disconnection.
- Concurrent cart changes.

### 10.3 Digital twin (advanced)
- Create synthetic users and profiles.
- Configure restaurant and menu states.
- Trigger availability and delivery events.
- Run agent workflows against controlled scenarios.
- Inspect decisions and traces.
- Compare agent versions.
- Reproduce failures.

## 11. Recommendations and Meal Intelligence

- Content-based dish recommendations.
- Preference-based ranking.
- Similar-dish discovery.
- Reorder suggestions.
- Cuisine exploration.
- Budget-aware combinations.
- Contextual recommendations.
- Group-compatible suggestions.
- Recommendation explanations.
- Optional collaborative filtering when sufficient trustworthy interaction data exists.
- Feedback capture and offline ranking evaluation.

Hard dietary and allergen rules are exclusion constraints, not soft ranking weights.

## 12. Advanced Experiences

### 12.1 Voice and multilingual ordering
- Speech-to-text.
- Text-to-speech.
- Streaming voice responses.
- Interruptible interaction.
- English and Hinglish understanding.
- Language switching.
- Spoken cart preview.
- Explicit confirmation for order placement.

### 12.2 Multimodal discovery
- Search using a food photograph.
- Search from a menu screenshot.
- Visual similarity recommendations.
- Image-assisted menu navigation.

Visual recognition must never be treated as proof of ingredients, dietary classification, or allergen safety.

### 12.3 Group ordering
- Create and join shared sessions.
- Participant-specific contributions.
- Shared cart.
- Per-person budget limits.
- Dietary and allergen validation for participants.
- Cart locking.
- Participant removal.
- Contribution summaries.
- Organizer-controlled final approval.

### 12.4 Meal planning
- Daily and weekly meal plans.
- Budget allocation.
- Cuisine variety.
- Reusable plans.
- Meal substitutions.
- Scheduled order drafts.
- Separate order previews for separate restaurants.
- User approval before purchases.

### 12.5 Food budget intelligence
- Weekly and monthly spending summaries.
- Spending by restaurant and cuisine.
- Budget forecasts.
- Per-meal cost comparisons.
- Group contribution summaries.

### 12.6 Context-aware suggestions
- Time-of-day suggestions.
- User-requested weather-aware suggestions.
- Occasion-based meal discovery.
- Restaurant availability changes.
- User-enabled reminders.

Contextual signals must never override explicit dietary, allergen, budget, or user instructions.

## 13. Genie Control Room — Agent Observability

### 13.1 Agent monitor
- Active and completed workflows.
- Workflow state and duration.
- Tool-call count.
- Errors and retries.
- Execution budgets.

### 13.2 Trace explorer
- End-to-end traces.
- Agent spans.
- LLM calls.
- MCP calls.
- Policy checks.
- Database operations.
- Latency breakdown.

### 13.3 Retrieval explorer
- Search query.
- Structured filters.
- Retrieved candidates.
- Ranking and reranking evidence.
- Index and dataset version.

### 13.4 Memory inspector
- Stored preferences.
- Provenance and confidence.
- Explicit versus inferred memories.
- Update and deletion history.

### 13.5 Evaluation centre
- Dataset versions.
- Run history.
- Pass/fail summaries.
- Regression comparisons.
- Failure clusters.
- Exportable reports.

### 13.6 Prompt and model registry
- Prompt versions.
- Model/provider configuration.
- Tool compatibility.
- Experiment metadata.
- Rollback capability.
- No secrets in prompt or model records.

### 13.7 Policy inspector
- Policy decisions.
- Rejection reasons.
- Transaction preview records.
- Confirmation verification.
- Security events.

## 14. Experimentation and Agent Optimization

- Compare model providers on the same dataset.
- Compare prompt versions.
- Compare single-agent and specialized-agent workflows.
- Compare sequential and parallel read-only retrieval.
- Measure quality, safety, latency, tool calls, and cost.
- Track experiment configuration and dataset versions.
- Promote changes only after regression evaluation.
- Preserve reproducible baselines.

Do not add model fine-tuning or autonomous prompt rewriting unless there is a measurable need, sufficient data, and a safe evaluation process.

## 15. Restaurant Operations Console

- Restaurant and menu management.
- Dish availability management.
- Order acceptance and preparation state.
- Inventory simulation.
- Restaurant availability.
- Order history.
- Basic demand and order analytics.
- Role-based access.
- Auditable state changes.

## 16. Product Design and Interaction

### 16.1 Visual direction
- Premium food-tech identity.
- Clear hierarchy and restrained motion.
- Strong food photography.
- Accessible contrast and typography.
- Responsive desktop and mobile layouts.
- Consistent loading, empty, error, and success states.

### 16.2 Main application areas
- Genie workspace.
- Restaurant and dish discovery.
- Cart and checkout.
- Orders and tracking.
- Profile and preferences.
- Meal plans and group sessions where implemented.

### 16.3 Developer and operator areas
- Genie Control Room.
- Evaluation centre.
- Trace explorer.
- Retrieval explorer.
- Memory inspector.
- Restaurant operations console.

### 16.4 Trust-oriented interface
- Visible tool activity.
- Clear policy rejection reasons.
- Explicit simulated-data labels.
- Transparent estimates and totals.
- Clear confirmation state.
- No misleading “ordered” state before backend commit.

## 17. Security, Privacy, and Reliability

- Authentication and authorization on every protected operation.
- Per-user resource ownership.
- Secure token handling, expiry, and revocation.
- Password hashing for password-based authentication.
- Rate limiting.
- Input and output validation.
- Prompt-injection resistance.
- Transaction idempotency.
- Atomic order creation.
- Concurrency-safe cart and inventory validation.
- Confirmation binding, expiration, and single-use enforcement.
- Audit events.
- Secret and personal-data redaction.
- User-controlled memory access and deletion.
- Safe handling of external service failure.
- No secret values in source, logs, screenshots, or evaluation artifacts.

## 18. Suggested Technical Components

Technology choices may change, but boundaries and contracts should remain explicit.

- Frontend: Next.js, React, TypeScript, Tailwind CSS, accessible component system.
- Backend: Python, FastAPI, Pydantic, SQLAlchemy, Alembic.
- Primary data: PostgreSQL.
- Retrieval: PostgreSQL full-text search and pgvector.
- Cache and background work: Redis and a suitable worker.
- Agent orchestration: LangGraph or a comparably explicit state machine.
- Model: tool-calling LLM behind a provider abstraction.
- MCP: official MCP SDK with Streamable HTTP.
- Realtime: SSE for streaming and order events; WebSockets only where bidirectional communication is needed.
- Evaluation: pytest and a versioned custom evaluation runner.
- Browser tests: Playwright.
- Observability: OpenTelemetry, structured logs, and an LLM trace platform.
- Deployment: Docker and managed hosting with persistent database storage.

## 19. Product Boundaries and Non-Goals

- Do not claim real delivery fleet integration when using a simulator.
- Do not claim real payment processing unless a real provider is integrated and tested.
- Do not claim a dish is allergen-safe when ingredient data is incomplete.
- Do not treat vector similarity as a policy decision.
- Do not allow an LLM to calculate authoritative prices or authorize transactions.
- Do not create agents that merely duplicate one another.
- Do not expose private user memories to group participants or external MCP clients without authorization.
- Do not claim integrations are supported until tested with the actual client.
- Do not claim an evaluation passed unless it was executed and its result recorded.

## 20. Definition of a Complete Product

Twiggy Genie is complete when the required commerce and MCP contract works reliably, Genie uses those same tools, transactions are protected by deterministic backend policies, the user can inspect and confirm orders, the evaluation suite measures real behaviour, and the deployed product can be independently tested.

Advanced modules should be clearly marked as implemented, partial, planned, or not implemented. A smaller coherent system is preferable to a large collection of non-functional feature labels.
