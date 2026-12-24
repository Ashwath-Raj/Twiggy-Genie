# Twiggy Genie

See the [local product guide](LOCAL_PRODUCT.md) for the graph explorer, persistent reminder inbox, private menu-scan review and weekly service schedules.

A six-city food ordering app with an authenticated Commerce API, a Streamable HTTP MCP server and a conversational web client. Try “Find spicy vegetarian food below ₹300”, “Add the first one”, then review the total before confirming. Orders and delivery are simulated. There are no payments or restaurant dispatches.

[Repository](https://github.com/Ashwath-Raj/Twiggy-Genie) · [Architecture](ARCHITECTURE.md) · [API](API.md) · [Evaluation](EVALUATION.md) · [Status and limitations](STATUS.md) · [AI usage](AI_USAGE.md)

[Watch the 49-second ordering demo](evidence/ordering-demo/Twiggy-Genie-demo.webm). A demo guest creates an account, saves a vegetarian profile, and asks “Find a dosa”, “Add the first one”, then “Make it two”. The [checkout preview](evidence/ordering-demo/preview.png) shows two Masala Dosas at ₹272 each. After explicit confirmation, the simulated order moves from Placed to Accepted and the [saved receipt](evidence/ordering-demo/history.png) shows ₹544.

**Previous approved ordering candidate** · `ab93275`. SkyDive verified SD-01 through SD-04 in the packaged image, including the combined dish-removal and dietary-change regression. The final test suite passed 40/40. The official benchmark met 34/40 tasks. Public hosting remains deferred. [Independent verdict and receipts](evidence/skydive-ab93275/INDEPENDENT_RELEASE_VERIFICATION.md) · [Submission artifact checks](SUBMISSION_ARTIFACT_CHECKS.md).

**Local implementation status.** See the [current 20-section audit](FINAL_EXECUTION_VERIFICATION.md) for the implemented workflows, measured checks and remaining specification gaps. [Local verification, Docker release and recovery](RELEASE.md).

**Explore the expanded product.** Open **Tools** for text, photo and menu search, meal plans, scheduled drafts, shared carts, spending and preference memory. Restaurant and platform operators see the consoles granted to their accounts. [Full specification audit](FEATURE_COVERAGE.md) · [Current video chapters](evidence/feature-showcase/README.md) · [Verification and operator setup](PRODUCT_VERIFICATION.md) · [Planning workflows](PLANNING.md) · [Control Room](CONTROL_ROOM.md).

The required MCP tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order` and `cancel_order`.

![Candidate storefront](evidence/remediation/after/home.png)

## Run locally

Use this local repository with Node.js 24.13 or later in the 24.x line and npm. No API key or external database is required. From the repository root on a local filesystem, run

```sh
ONNXRUNTIME_NODE_INSTALL_CUDA=skip ONNXRUNTIME_NODE_INSTALL=skip npm ci
npm run models
npm run build
HOST=127.0.0.1 npm start
```

The first model setup downloads pinned text, vision and speech weights. Install the `espeak-ng` executable for local speech output or set `ESPEAK_BIN` to its path. The Docker image includes speech synthesis and model weights. Model inference runs on the host CPU.

Open [the app](http://127.0.0.1:3000) and check [health](http://127.0.0.1:3000/health). One process serves the React build, Commerce API, Genie, MCP and simulator. Run the build again after editing the frontend. On exFAT use `npm ci --no-bin-links` and put the SQLite file on local storage. The scripts invoke the installed build tools directly.

The app starts with a fresh 24-hour guest account in Bengaluru. Select the city to set diet, allergens, budget or a delivery address. For a returning test user select **Sign in → Create an account**, use a unique address at `example.test` and a newly generated password of 10–128 characters. Use the same pair after signing out. There are no shared accounts. Signing in opens the account’s own cart. The test suite generates random credentials.

## Review and limits

The cart shows the active budget, current amount and restrictions. A profile setting follows the account. A request such as “No peanuts in this order” tightens the shared order across tabs, reloads and sign-ins. Clearing chat leaves those limits in place. Remove flagged lines before review. To deliberately end an unplaced order, empty the cart, choose **End order and reset temporary limits**, then confirm. A completed checkout clears temporary limits. Saved profile limits remain.

Review the actual items, quantities, address and total. A change or expired five-minute preview requires new approval. Above ₹2,000, approve the high value, then confirm the renewed preview. After reload request a new review. The app uses synthetic allergen labels and cannot guarantee actual ingredients or cross-contact safety.

Before upgrading a retained database, take a consistent SQLite backup. Startup migrates surviving dialogue restrictions and revokes old approvals. Recheck any limit the previous version failed to recognize. The [migration details](ARCHITECTURE.md#storage) explain this boundary.

## Configuration and data

Copy [.env.example](.env.example) to `.env` if needed. `npm start` reads it. For seed, evaluation and container commands, export any overrides in the process environment.

| Variable | Purpose |
| --- | --- |
| `PORT`, `HOST` | Defaults to 3000 and 0.0.0.0. Bind to 127.0.0.1 for local-only access. Genie connects on loopback. |
| `DB_PATH` | Defaults to `var/twiggy.sqlite`. The container uses `/data/twiggy.sqlite`. |
| `STEP_MS` | Simulator step, 30000 by default. Minimum 1000. |
| `PUBLIC_ORIGIN` | Exact external HTTPS origin without a trailing slash behind a reverse proxy. |
| `TRUST_PROXY` | Set to 1 only behind one trusted proxy that replaces forwarding headers. |
| `INSPECTOR_ORIGIN` | Optional extra allowed Origin values separated by commas. The CLI works without this. Browser clients should use Inspector's proxy. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Optional server-side structured food search hints. Default model setting is `gpt-4.1-mini`. Enabling this may send ambiguous food requests to the provider and incur charges. |
| `BUILD_REVISION` | Sets the build identifier recorded by the benchmark outside a Git checkout. |
| `QUIET` | Set to 1 to suppress structured event logs. |

The [official ZIP](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) is preserved as six unmodified extracted files in [data/twiggy_genie_v1](data/twiggy_genie_v1/README.md). ZIP SHA-256 is `c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f`. To restore the inputs, unpack at the root of `data/` and run `npm run seed`. Startup creates the schema and seeds automatically. Seeding validates types, compares every JSON/CSV pair, checks unique IDs and 25 dishes per restaurant, then upserts 120 restaurants and 3,000 dishes in a single transaction. Invalid data stops startup. Spice levels include 430 zeros despite the 1–5 range in the source README. The importer accepts 0–5. The dataset fingerprint covers the three original JSON files, concatenated in restaurant, dish, intent order with newline separators.

## External MCP client

Obtain a **fresh** evaluation token. The body must contain only the four fields shown. The response contains exactly one property named `token`. Keep the value private. This example uses Node to parse it without printing the bearer token.

```sh
BASE=http://127.0.0.1:3000
TOKEN=$(curl --fail --silent --show-error "$BASE/api/eval/token" \
  -H 'Content-Type: application/json' \
  --data '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | node -p 'JSON.parse(require("fs").readFileSync(0)).token')
npx --yes @modelcontextprotocol/inspector@2.20.0 --cli "$BASE/mcp" \
  --transport http --header "Authorization: Bearer $TOKEN" --method tools/list
npx --yes @modelcontextprotocol/inspector@2.20.0 --cli "$BASE/mcp" \
  --transport http --header "Authorization: Bearer $TOKEN" \
  --method tools/call --tool-name get_menu --tool-arg restaurant_id=R001
unset TOKEN
```

In another client select Streamable HTTP, URL `http://127.0.0.1:3000/mcp` and an Authorization header with `Bearer` followed by the token. Use the same token for each request. For a hosted installation substitute its HTTPS origin. A client that only accepts OAuth needs a bearer-capable adapter. The official Inspector CLI 2.20.0 exercised all eight operations against the earlier local candidate on loopback. The SDK exercised all eight again in the loaded image. [API.md](API.md) documents arguments and the second-approval protocol.

## Tests and evaluation

```sh
unset OPENAI_API_KEY OPENAI_MODEL
npm run check
npm test
trial="$(mktemp -d)"
DB_PATH="$trial/official.sqlite" npm run bench
python3 tests/check_bench.py "$trial/official.sqlite"
```

The test suite creates isolated records. Use a fresh benchmark database for each reconciliation. The app imports the historical reference once. Use the same `DB_PATH` for a later browser session to inspect the latest run in **Genie Bench**. The [verification commands](RELEASE_CANDIDATE_REPORT.md#independent-verification) include the three Chromium scripts, axe-core, Inspector, SSE, the supplied independent probes and container restart. See [evaluation](EVALUATION.md) and [safety tests](SAFETY_REGRESSION_REPORT.md) for denominators and the original client failures.

## Local container

Use the revision-tagged Linux AMD64 file next to this repository. The older unversioned archive predates remediation. Run from the repository root on a Docker Engine host with a free local port 3000.

```sh
archive=twiggy-genie-rc-ab93275-amd64.tar
(cd .. && sha256sum -c "$archive.sha256")
docker load -i "../$archive"
docker volume create twiggy-candidate
docker run -d --name twiggy-candidate -p 127.0.0.1:3000:3000 -v twiggy-candidate:/data twiggy-genie:verified
curl --fail --retry 10 --retry-connrefused --retry-delay 1 http://127.0.0.1:3000/health
```

For managed hosting use one long-running instance, a writable persistent volume at `/data` owned by UID/GID 1000, health route `/health`, and TLS in front of port 3000. Set `PUBLIC_ORIGIN`, forward authorization and disable proxy buffering for event streams. Route `/mcp` and `/api` unchanged. Keep the SQLite database and WAL together and use SQLite-aware backups. Do not scale this build across independent disks. After deployment, run the browser suite against the HTTPS URL and repeat the Inspector commands from another network. Verify persistence across restart. Do not announce a live link until those checks pass.

[Final release gates, evaluation metrics and entrant rehearsal](FINAL_RELEASE_GATES.md)
