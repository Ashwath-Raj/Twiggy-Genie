# Module ownership and replacement contracts

[Runtime topology](ARCHITECTURE.md) describes the data flow. Application startup belongs to server/main.ts and HTTP composition to server/app.ts. The following paths are relative to server unless stated otherwise.

| Owner | Contract and invariant |
|---|---|
| agent.ts and runtime/ | Chat, ordered dependencies, recovery policy, action limits and the request journal. A pending plan correction does not create a plan. Recovery never implies checkout consent. |
| providers/search.ts and intent.ts | Typed filter suggestions through Responses-compatible endpoints. Only food_search can be requested in function mode. Invalid output falls back to deterministic interpretation. |
| security/, auth.ts and roles.ts | Trust boundaries, redaction, session authentication and operator permissions. |
| policy.ts, catalogue.ts, commerce.ts and orders/ | Eligibility, cart version, consent, immutable receipt, service hours and delivery estimates. |
| db.ts and persistence/ | SQLite transaction and keyed mutation receipts. Changing databases requires new locking, migration, snapshot and recovery proofs. |
| preferences/, memory.ts and recommendations.ts | Consent, learning, correction, retention and explanation. |
| discovery/, retrieval-index.ts and retrieval-hybrid.ts | OCR, menu review, text and vector ranks. Rebuild derived projections from canonical data. A rank cannot override eligibility. |
| providers/voice-sessions.ts and voice.ts | Ordered capture chunks, local recognition and WAV generation. Device capture and output timing are separate client responsibilities. |
| mcp.ts, commerce-mcp.ts and planning-mcp.ts | Streamable HTTP, SDK registration, typed success and error envelopes. The authenticated actor comes from the request. |
| planning/, planning.ts and groups.ts | Slot allocation, reminders, spending, staged cart and participant accounting. |
| simulation/ and simulation-worker.ts | Scenario definitions, event effects, arm journal and isolated worker. |
| control-runtime.ts, control-experiments.ts and control.ts | Diagnostic spans, budgets, versions, promotion and rollback. |
| bench-replay.ts and ../bench/ | Fixture context, isolated evaluation, comparison, replay and release evidence. |
| food-knowledge-import.ts and food-knowledge.ts | Reviewed restaurant submissions. There is no live supplier connector. |

These boundaries describe current interfaces. SQLite and PGlite, local speech adapters and the simulated restaurant service are concrete dependencies. No interchangeable hosted database, remote speech backend or live restaurant integration is certified.
