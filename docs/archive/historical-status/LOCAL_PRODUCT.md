# Local product integration checkpoint

> Historical checkpoint. For the current integration branch, requirement totals and exact-candidate evidence, see [product status](../../quality/STATUS.md).

Start the seeded app with `npm run models`, `npm run build`, then `HOST=127.0.0.1 PORT=3000 npm start`. The authenticated MCP endpoint remains `http://127.0.0.1:3000/mcp`. The local product uses simulation throughout. See the [section-by-section matrix](LOCAL_PRODUCT_MATRIX.md) for current coverage.

## Knowledge graph

Open **Tools → Find food by text, photo or menu → Explore the knowledge graph**, or choose **Knowledge graph** in the Control Room. Search `D0001`, select a result to move the root, and change the relationship depth. Choose **Explore my orders and preferences** for an account-scoped graph.

`POST /api/discovery/graph` takes a `query` or `root`, an optional `depth` from one to three, and optional `personal: true`. For example, `{"root":"dish:D0001","depth":2}`. The live projection reads the current eligible catalogue, reviewed evidence, and authorized account records. It returns stable entity keys, source-labelled edges, distance from the root, and up to 12 eligible dishes that can be browsed in the storefront. Expansion is capped at 12 neighbours per node and 60 nodes. An opaque account-relative root and ownership-scoped queries prevent accessing another account's orders or preferences. Ingredient matches use reviewed recipe links; curated terminology links stay separate. The similar-dish recommendation path prioritizes reviewed shared ingredient connections among eligible choices.

## Reminder inbox

Open **Tools → Meal plans, schedules, shared carts and spending → Scheduled drafts**. Enable reminders, set quiet hours in India time, and schedule a cart, previous receipt or plan slot. The server checks for due occurrences at startup and every three seconds. SQLite delivers each `(reminder, due)` occurrence once to its owner's inbox. Overdue occurrences become visible after a restart and after quiet hours end. The scheduler creates notices. Preparing a draft remains an explicit shopper action and requires the usual checkout approval.

The inbox supports acknowledgement via `POST /api/reminders/:id/read` with `{"due": <occurrence time in milliseconds>}`. Snoozing or acting on an occurrence updates the original notice. Native browser alerts remain permission-gated and use the existing open-page delivery behavior.

## OCR review

Choose **Menu screenshot**, upload an image, and optionally enable **Save transcription for review**. The API returns OCR text plus identified menu sections, priced rows, printed currencies and unmatched lines. Saved scans include the original image checksum and OCR metadata. Image bytes are not retained. Open **Saved menu scans** to inspect the source, correct or add rows, save a reviewed transcription, or delete the scan. Review updates use a revision check to prevent lost edits. This workflow creates private transcriptions; authoritative facts still require the separate [food-knowledge import and review process](../../modules/FOOD_KNOWLEDGE.md).

The current parser handles explicit headings and trailing prices. Missing currencies remain unspecified. Unmatched lines stay available for review. It does not claim full multi-column layout reconstruction, translation or recipe inference.

## Restaurant schedules

Open **Restaurant Operations → Weekly service schedule**. Enter the restaurant's IANA time zone, comma-separated windows for each day, and dated exceptions. A dated exception with no windows closes the whole date, including any previous overnight spill. Weekly schedules apply to discovery and checkout and invalidate affected approval tickets when edited. The manual acceptance switch still governs whether the kitchen takes orders. Removing the weekly schedule restores its previous daily-hours policy.

The customer menu shows the schedule's time zone, daily windows and exceptions. Checkout computes eligibility at the transaction time using the simulated schedule.

## Verification commands

```sh
npm run build
npm test
node --test tests/food-knowledge.test.ts tests/local-product.test.ts
DB_PATH="$(mktemp -d)/orders.sqlite" npm run bench
BASE_URL=http://127.0.0.1:3000 node tests/independent-ranking.mjs
BASE_URL=http://127.0.0.1:3000 python3 tests/product_integration_browser.py
BASE_URL=http://127.0.0.1:3000 MCP_INSPECTOR=/path/to/mcp-inspector python3 tests/inspector_contract.py
```

Use a disposable server for browser and MCP verification. The graph, inbox, OCR and schedule regressions run as part of the Docker CI job.


## Recorded results

Runtime `cf4205b` passed the production build, typecheck, changed-file format check and all 102 integration tests. The baseline had 96. Chromium passed graph traversal and private OCR draft review. Inspector 2.20.0 called every registered tool. The retrieval holdout placed the expected family first in all 24 queries. The unchanged official workload scored 34/40 with zero recorded violations, five confirmed checkouts and 1.55 mean tool calls.

[Machine-readable verification](../../../evidence/local-product/verification.json) · [Benchmark output](../../../evidence/local-product/official.txt) · [Inspector output](../../../evidence/local-product/inspector.txt) · [Browser output](../../../evidence/local-product/browser.txt) · [Runtime CI](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51530505595).
