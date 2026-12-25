# Food knowledge verification

Runtime `9ee595bf1981e40914fc6c6940c313e3b7aee9e7`. Verification took place on disposable loopback servers in the synthetic product. The fixture runner submitted one reviewed batch with nine normalized facts and two sources, one pending batch with nine prospective fact rows, and one deliberately invalid dry run that returned three issues. No real supplier or restaurant fact was asserted. [Machine-readable results](verification.json) · [Independent review](INDEPENDENT_REVIEW.md).

All 96 integration tests passed, up from 89. The default benchmark passed 34/40 with zero recorded constraint violations and five confirmed checkouts. Strict mode passed 21/40 with zero recorded violations and four confirmed checkouts against the same unmodified input set, with no authentic recipe or kitchen sources loaded. The 24-query retrieval holdout returned the expected family first in all 24 cases. Inspector invoked all 21 tools. [Runtime CI](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51526165004).

## Commands

From the repository root with the model bundle installed:

```sh
npm run check
npm run build
npm test
node --test tests/food-knowledge.test.ts
node node_modules/prettier/bin/prettier.cjs --check $(git diff --name-only main HEAD -- '*.ts' '*.tsx' 'tests/fixtures/food-knowledge/*.json')
env -u OPENAI_API_KEY -u GENIE_SECONDARY_API_KEY DB_PATH="$(mktemp -d)/orders.sqlite" npm run bench
env -u OPENAI_API_KEY -u GENIE_SECONDARY_API_KEY FOOD_KNOWLEDGE_REQUIRE_REVIEWED=1 DB_PATH="$(mktemp -d)/orders.sqlite" npm run bench
BASE_URL=http://127.0.0.1:3000 node tests/independent-ranking.mjs
BASE_URL=http://127.0.0.1:3000 MCP_INSPECTOR=/path/to/mcp-inspector python3 tests/inspector_contract.py
```

Use a fresh listening instance for the holdout and Inspector. For importer counts, enable synthetic evidence and follow the operator workflow in [Food knowledge and review](../../docs/modules/FOOD_KNOWLEDGE.md) with the checked-in fixture. The pending batch changed the version and marked its recipe source as a user submission. The invalid probe duplicated an ingredient, referenced an absent ingredient and assigned an invalid energy unit.

[Default simulation benchmark](official-default.txt) · [Strict mode benchmark](official-strict.txt) · [Inspector output](inspector.txt).
