# Twiggy Genie feature coverage and showcase

Audited against [the supplied specification](features.md). The numbered chapters show actual interactions recorded in Chromium on a loopback instance with disposable accounts and a separate SQLite database.

| Specification | Implemented and checked | Chapters | Coverage boundary |
| --- | --- | --- | --- |
| §1–2 Product, conversation, discovery, checkout and profile | Streaming chat, reference resolution, editable cart, menus, filters, profile, signed-in history, cancellation and reorder staging | F01–F04, F25, F28 | The supplied five digital commerce states are simulated. |
| §3 Commerce | Repeatable paired CSV/JSON import, active menu and restaurant state, inventory, scoped cart, ETA range, receipts and append-only order events | F02, F04, F07, F21–F22, F25 | Coverage uses official delivery cities. Old orders retain a migrated last-known state; pre-upgrade transitions cannot be reconstructed. |
| §4 MCP | The default Streamable HTTP endpoint serves the eight required tools. Opt in with `?extensions=all` for all 21 tools plus resources and prompts. SDK integration exercises authentication and account isolation. | F08 | Local SDK transport is verified. A public HTTPS service remains deferred. |
| §5 Genie orchestration | Typed bounded execution, working state, policy clarification, checkout recovery, specialist routing, contextual read-only recommendations and scheduled meal drafts | F03, F05–F06, F12, F14–F16, F20, F23–F24 | The offline planner uses bounded language understanding and supported commerce tools. |
| §6 Genie Guard | Account-scoped deterministic restrictions, stale/expired confirmation rejection, single-use checkout, high-value renewal and atomic inventory | F05–F06, F20, F23 | The app applies the supplied dietary metadata and treats unsupported facts as uncertain. |
| §7 Retrieval | PostgreSQL full text, pgvector, structured eligibility, reciprocal-rank fusion, explainable ranking, logical collections and a source-labelled food graph | F09–F12, F20 | Graph terms can describe potential ingredients. Actual recipe, nutrition and cross-contact fields are missing from the source. |
| §8 Memory | Working state, learned and explicit preferences, evidence, revision history, order references, meal activity, correction, per-record removal and account erasure | F03, F13, F27 | The 90-day retention policy covers inferred receipt links and meal activity. Explicit preference and feedback controls are account-owned. |
| §9 Genie Bench | Indexed runs, history, failure filters, traces, baseline comparison, median/p95, JSON export and operator replay against an isolated official scenario | F19 | Official cases use a fixed rubric. Full-span research telemetry, comprehensive independently labelled multilingual evaluation and production-derived regression logs remain limited. |
| §10 Simulator and digital twin | Restaurant operations trigger state changes, preparation and delivery delays. Seeded lab cases execute real agent, MCP and checkout workflows in a separate process. | F21–F23 | Lab profile comparison runs offline. Cases are synthetic and user-selectable. |
| §11 Recommendations | Group-compatible picks, context, similarity, live-price reorder suggestions, budgeted combinations, explanations and editable feedback | F09, F12, F16, F25 | Collaborative filtering needs reliable cross-account history and is optional in the specification. |
| §12 Advanced experiences | English and Romanized Hindi/Hinglish microphone input, local playback and explicit checkout, OCR and visual matching, weekly and daily meal planning, group sessions, recurring drafts, spending summaries and contextual recommendations | F10–F12, F14–F18, F26 | Voice coverage uses synthetic audio. Reminders are in-app. OCR reads English menu text. Visual matches are hypotheses, with no safety inference. |
| §13 Control Room | Agent monitor and traces, retrieval explorer, own-account memory inspector, Bench, prompt/model registry and redacted policy decisions | F13, F19–F20, F24 | Runtime traces report recorded application events. Some low-level internal spans are aggregated. |
| §14 Experimentation | Paired comparisons of prompt, configured provider, single/specialist execution and sequential/parallel read strategies. Policy gate, promotion and rollback. | F24 | Offline browser comparison and loopback provider inference were measured separately. Public paid providers remain unverified for this candidate. |
| §15 Restaurant operations | Restaurant availability, menu, stock, acceptance and rejection, delay controls, analytics, role scoping and audit history | F21–F22, F25 | Stock and delivery operations use the simulator. |
| §16 Design and interaction | Responsive storefront, native dialogs, confirmation UI, status feedback and explicit simulation labels | F01–F04, F20–F21, F28 | Desktop and narrow Chromium were checked. Physical accessibility devices and other browsers still need field verification. |
| §17–20 Reliability, technology and release | Type checking, GitHub verification, defensive authorization and transaction tests, source redaction and buildable container | F05–F08, F19–F25 | Public hosting, independent sign-off for this revision and full submission artifact review are release gates. The user has deferred hosting and billing. |

## Reproduce the local walkthrough

Build the app and prepare local model weights with `npm run models && npm run build`. Install eSpeak NG, then use a Python environment with Playwright, Pillow and imageio-ffmpeg. Install Playwright Chromium with `python -m playwright install chromium --only-shell`.

```sh
python scripts/showcase.py --out ./var/showcase-export
```

The runner creates an isolated server, records four features per MP4, inserts title cards and checks each part is shorter than three minutes. Browser steps use assertions and do not publish the temporary accounts. The spoken preview chapter includes audio synthesized by the app.

More details are in the [commerce workflow guide](COMMERCE_WORKFLOWS.md), [recommendations guide](RECOMMENDATIONS.md), [planning guide](PLANNING.md) and [Control Room guide](CONTROL_ROOM.md).
