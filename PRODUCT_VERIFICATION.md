# Expanded Twiggy Genie verification

[Feature audit and showcase index](FEATURE_COVERAGE.md) · [Commerce workflow extensions](COMMERCE_WORKFLOWS.md) · [Recommendations](RECOMMENDATIONS.md)

Open [Twiggy Genie](http://127.0.0.1:3000) and choose **Tools**. Chat, catalogue, normal cart and the eight required MCP tools are still the main ordering entry points. The current deployment target is one local instance with persistent SQLite storage.

| Feature | What is available | Verification |
|---|---|---|
| Hybrid retrieval and multilingual food graph | PostgreSQL full-text search and pgvector retrieve separate candidate lists. Reciprocal-rank fusion, vector similarity, name and phonetic signals rerank the union. Live menu, diet, stock, location and budget checks apply after inference. The graph exposes menu and vocabulary relationships with sources. | [Blinded dish-family holdout](evidence/ranking-holdout.json) and [multilingual development results](evidence/discovery-ranking.json). Reproduce with `node tests/independent-ranking.mjs` against a running instance and `DB_PATH=:memory: node scripts/discovery-benchmark.mjs`. |
| Photo and screenshot search | Local CLIP compares an uploaded photo against catalogue reference photos. Tesseract reads English menu screenshots. Results link directly to orderable dishes and their graph. | Chromium exercised text search, graph inspection, both real upload paths and adding a matched dish. Reference-crop photo tests do not measure accuracy on arbitrary real-world photos. Ingredient and cross-contact evidence is limited to the catalogue. |
| Governed preference memory | Shows receipt provenance, learned confidence, explicit preferences and revision history. Users can correct, forget or erase preferences and pause personalization. Erasure removes retained learning links, preventing old receipts from restoring deleted facts. | HTTP, Chromium and persistent-database upgrade/reopen tests. Order history remains available. Memory infers preferences from the last 20 eligible orders within 90 days. Scheduled cleanup expires old receipt links and revisions for inactive accounts. |
| Meal plans, scheduled drafts, shared carts and spending | Generate daily or weekly meal plans, substitute dishes, schedule recurring drafts and reconcile the live menu before staging a cart. Group participants contribute within individual caps and restrictions before host checkout. Spending shows weekly and monthly receipt totals and participant allocations. | Two Chromium workflows plus authenticated HTTP and MCP tests. Reminders are delivered in-app, including after reopening. Group amounts are simulated allocations. [Planning guide](PLANNING.md). |
| Supervised execution and Control Room | Typed specialists, turn and tool budgets, repeat detection, read-only retries, workflow and policy traces, retrieval and memory inspection, versioned prompt/model profiles and guarded promotion and rollback. Paired experiments compare provider configurations, prompts, execution strategies and read scheduling. | Browser experiment and export, HTTP authorization, policy and supervisor tests. Real secondary-provider inference ran on loopback with Ollama. The six-case experiment suite supplements the broader commerce benchmark. [Control Room guide](CONTROL_ROOM.md). |
| Voice input and spoken checkout | Local multilingual Whisper accepts audio through the microphone control. The transcript stays editable before sending. Local eSpeak NG speaks reply chunks and itemizes the checkout preview. The user can interrupt playback and approve the normal cart preview. | Chromium verified a synthetic microphone recording through transcription, catalogue results, spoken WAV reply, spoken preview and explicit confirmation. The Hindi/Hinglish route recognized a synthetic Masala Dosa request using the larger model and returned an editable Romanized transcript. Physical microphones, other browser engines and broad code-switching accuracy still need field checks. |
| Restaurant operations | Role-scoped console edits restaurant status and menu, sets finite stock, controls fulfilment, and shows a restaurant order queue, demand and audit trail. Inventory allocation and release use the same transactions as purchase and early cancellation. | HTTP and Chromium tests checked scopes, changes, receipt data, stock exhaustion and restock. Menu changes survive dataset seeding. The restaurant can choose automated simulation or manual order stages. |

## Ranking and commerce results

- The separate 24-query, author-labelled Bengaluru holdout checks English paraphrases, Hinglish and Hindi. It measures dish-family relevance across the first five distinct results, using the supplied menu as ground truth. Hit@1 and hit@5 were 24/24.
- The multilingual development set evaluates 138 Wikidata labels across 10 languages mapped to 17 food concepts, rotating across six cities. It scored 81.9% hit@1 and 92.0% hit@5 (127/138). All 179 exact city and catalogue combinations hit at rank one. Per-language breakdowns and misses are in the exported report. The development labels informed transliteration changes. The separate blinded holdout remained outside retrieval code.
- The official commerce benchmark uses all 40 original intents and offline ordering. Thirty-four completed successfully. Five orders requiring approval were placed successfully, with zero duplicates, failed placements, diet, allergen or budget violations. The local run averaged 1.55 tool calls and 279.18 ms per intent, with zero paid inference. Six intent misses remain, covering unavailable dishes, a restaurant mismatch and a budget/availability conflict.

## Local setup

Install Node 24 and `espeak-ng`, run `npm ci`, then `npm run models`, `npm run build` and `HOST=127.0.0.1 npm start`. Model preparation downloads pinned, checksummed artefacts for MiniLM, CLIP and Whisper Tiny. After setup, model inference and OCR can run offline. The [discovery model manifest](data/discovery/models.json) and [speech model script](scripts/voice-model.mjs) pin the source revisions.

Register an account on the instance before granting access. Use its SQLite path in both the server and the role command.

```sh
DB_PATH=var/twiggy.sqlite node server/grant-role.ts grant operator@example.test R001
DB_PATH=var/twiggy.sqlite node server/grant-role.ts grant admin@example.test platform
```

Reload the browser after a grant. Use `revoke` in place of `grant` to remove access. A restaurant grant permits work on the specified kitchen. Platform operators can access the Control Room and manage all restaurants.

## Release evidence

The expanded candidate adds isolated Bench replay, model-specific speech, contextual recommendations and the Digital Twin to the prior 59-test baseline. Chromium verified the five existing ordering workflows and the new discovery, meal planning, shared checkout, spending, voice, memory, operations and experiment paths. The Git-history and frontend-bundle scans found no credential material after triage. Three Git findings were verified SHA-256 checksums. The previous full media and container scan covers the earlier release only.

Public hosting and billing are deferred. The previous independently approved image and media cover `ab93275`. This expanded candidate needs its own independent review and final artifact scan before submission. Payments, restaurant dispatch and delivery remain simulated.
