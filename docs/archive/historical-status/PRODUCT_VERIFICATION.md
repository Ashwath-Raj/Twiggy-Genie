# Local product verification

> Historical checkpoint. For the current integration branch, requirement totals and exact-candidate evidence, see [product status](../../quality/STATUS.md).

Run the graph and OCR browser workflow against a disposable instance as documented in the [local product guide](LOCAL_PRODUCT.md#verification-commands).

For the reviewed food-data workflow and test fixture, see [food knowledge and review](../../modules/FOOD_KNOWLEDGE.md). Use a disposable database for synthetic imports.

The [full specification audit](../audits/FEATURE_COVERAGE.md) is the current feature and gap report. The local storefront is at [127.0.0.1:3000](http://127.0.0.1:3000). Choose **Tools** for discovery, memory, planning, spending, and operator workflows.

## Reproduce the checks

Use Node 24.13 or later, eSpeak NG and the installed Playwright browsers. Model preparation pins the MiniLM, CLIP, OCR and Whisper artefacts and verifies their checksums. Inference runs on the local instance.

```sh
npm ci
npm run models
npm run build
npm test
DB_PATH=var/audit/official.sqlite npm run bench
HOST=127.0.0.1 npm start
```

Run browser checks against a disposable database. The [keyboard and audio-upload harness](../../../tests/local_coverage_browser.py) accepts `BASE_URL`, `TWIGGY_BROWSER`, and an optional local axe-core path in `AXE`. Playwright Chromium workflows, the text ranker holdout, container build and restart, and the official 40 cases are covered by [GitHub Actions](../../../.github/workflows/verify.yml).

The [chapter index](../../../evidence/feature-showcase/README.md) maps the refreshed source workflows to the MP4s. The [Bench audit](../audits/BENCH_AUDIT.md) explains report persistence, comparison metrics, and which scenarios are measured or unmeasured. See the [recommendations guide](../../modules/RECOMMENDATIONS.md) for independent photo evidence and catalogue limitations, and the [commerce guide](../../modules/COMMERCE.md) for the scope of hours and retry rules.

## Operator access

Register an account on the instance before granting access. Use the server's SQLite path for the role command.

```sh
DB_PATH=var/twiggy.sqlite node server/grant-role.ts grant operator@example.test R001
DB_PATH=var/twiggy.sqlite node server/grant-role.ts grant admin@example.test platform
```

Reload after a grant. Use `revoke` in place of `grant` to remove access. A restaurant grant permits work on one kitchen. Platform operators can access the Control Room and permitted restaurant operations.

## Release state

Public hosting, paid infrastructure and final independent review remain deferred. Earlier approval and artifact scans apply to the commits recorded in [release gates](../release-checkpoints/FINAL_RELEASE_GATES.md) and [submission artifact checks](../release-checkpoints/SUBMISSION_ARTIFACT_CHECKS.md). Orders, payment totals and delivery states in these demonstrations are simulated.
