# Development

Use the [root installation commands](../../README.md#try-it-locally) with Node 24.21.0 and Python 3. Use a POSIX filesystem. Keep model caches in var and user data outside Git. The Node application reads .env when launched through npm start. Direct Node test commands inherit the shell environment.

| Setting | Local behavior |
|---|---|
| HOST and PORT | Use 127.0.0.1 and 3000 for a local server. The application default host is 0.0.0.0. |
| DB_PATH | Default var/twiggy.sqlite. Only disposable test processes may use :memory:. |
| STEP_MS | Simulated progression interval in milliseconds. |
| FOOD_KNOWLEDGE_REQUIRE_REVIEWED | Set to 1 to require reviewed recipe and kitchen evidence for allergy exclusions. Keep FOOD_KNOWLEDGE_SYNTHETIC disabled outside tests. |
| OPENAI_API_KEY, OPENAI_MODEL, OPENAI_BASE_URL | Optional primary hint adapter. Without a key Genie defaults to catalogue search. |
| GENIE_SECONDARY_API_KEY, GENIE_SECONDARY_MODEL, GENIE_SECONDARY_BASE_URL | Optional second compatible endpoint. |
| GENIE_HINT_MODE | Set to function to request the single allowed food_search function. Default uses structured search hints. |
| GENIE_MAX_HINT_USD | Per-request cap. Configure GENIE_INPUT_USD_PER_MILLION and GENIE_OUTPUT_USD_PER_MILLION, with GENIE_SECONDARY_ equivalents for the other endpoint. Missing prices under a cap block calls. |

## Isolated evaluation

From a clean checkout with no previous reports in var, build and download assets with npm run models. Use a private shell with provider credentials unset. Install pytest for the independent checks.

```sh
umask 077
trial=$(mktemp -d)
export BUILD_REVISION=$(git rev-parse HEAD)
export BENCH_DB="$trial/official.sqlite"
DB_PATH="$BENCH_DB" node bench/run.ts
export BENCH_REPORT=$(ls -t var/*.json | head -1)
python3 tests/check_bench.py "$BENCH_DB"
python3 -m pytest -q evidence/pass2/acceptance.py
```

Compare the run ID to the generated filename before using a report. The CLI prints unsuccessful cases even when policy checks pass. Keep raw databases, bearer tokens and screenshots private. The [workflow](../../.github/workflows/verify.yml) pins browser and security tools.

## Changes and troubleshooting

Follow [engineering rules](../../AGENTS.md) and [ownership](../architecture/BOUNDARIES.md). Preserve the original fixtures and legacy databases. Add a negative and positive test for changed behavior. Use npm run format and npm run lint before committing. If a replay rejects a changed source fingerprint, check the revision and model assets before starting an independent run. If an index fails, check write permissions and free space before rebuilding. Never replace the transaction database to fix a projection.
