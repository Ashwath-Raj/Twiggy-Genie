# Twiggy Genie

A six-city food ordering app with an authenticated Commerce API, a Streamable HTTP MCP server and a conversational web client. Try “Find spicy vegetarian food below ₹300”, “Add the first one”, then review the total before confirming. Orders and delivery are simulated. There are no payments or restaurant dispatches.

[Repository](https://github.com/Ashwath-Raj/Twiggy-Genie) · [Architecture](ARCHITECTURE.md) · [API](API.md) · [Evaluation](EVALUATION.md) · [Status and limitations](STATUS.md) · [AI usage](AI_USAGE.md)

**Release status** — Verified locally and in [GitHub Actions run 50838518709](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/50838518709). Public hosting is pending by request. There is no public application or MCP URL. The release evaluation exercised 40 official cases, with 34 passes, six unmet cases and zero observed constraint violations. See the [full records](evidence/official.json).

![Desktop storefront with Genie and live catalogue results](evidence/desktop.png)

## Run locally

Use Node.js 24.13 or later in the 24.x line with npm. No API key, separate database server or paid cloud account is required. A normal local filesystem with symlinks is recommended.

```sh
git clone https://github.com/Ashwath-Raj/Twiggy-Genie.git
cd Twiggy-Genie
npm ci
npm run build
npm start
```

Open [the app](http://127.0.0.1:3000) and check [health](http://127.0.0.1:3000/health). One process serves the React build, Commerce API, Genie, MCP and simulator. Run the build again after editing the frontend. On exFAT use `npm ci --no-bin-links` and put the SQLite file on local storage. The scripts invoke the installed build tools directly.

The app starts with a fresh 24-hour guest account in Bengaluru. Select the city to set diet, allergens, budget or a delivery address. For a returning test user select **Sign in → Create an account**, use a unique address at `example.test` and a newly generated password of 10–128 characters. Use the same pair after signing out. There are no shared accounts. Signing in opens the account’s own cart. The test suite generates random credentials.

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

In another client select Streamable HTTP, URL `http://127.0.0.1:3000/mcp` and an Authorization header with `Bearer` followed by the token. Use the same token for each request. For a hosted installation substitute its HTTPS origin. A client that only accepts OAuth needs a bearer-capable adapter. The official Inspector CLI 2.20.0 exercised all eight operations against the packaged app. [API.md](API.md) documents arguments and the second-approval protocol.

## Tests and evaluation

```sh
npm run check
npm test
npm run bench
# In another terminal with npm start already running
python3 -m venv .venv
.venv/bin/pip install playwright==1.66.1
.venv/bin/playwright install chromium
.venv/bin/python tests/browser.py
```

Set `BASE_URL` for a different browser test origin. Use an isolated test database. The browser tests create test accounts and simulated orders. The Node suite uses an in-memory database. The benchmark starts its own loopback HTTP service, writes to the configured database and saves a report under `var/`. Use the same DB path as the app to see new runs under **Genie Bench** in the footer. The reference run is indexed automatically. See [test output](evidence/integration.txt), [browser output](evidence/browser.txt), [evaluation methodology](EVALUATION.md) and [AI usage log](AI_USAGE.md).

## Container deployment

The Dockerfile was built and exercised on a GitHub-hosted Ubuntu runner. Build from this checkout, or skip the build command and load the separately supplied Linux AMD64 image using `docker load -i twiggy-genie-amd64.tar`. Both use the tag below. Verify the accompanying SHA-256 file before loading a transfer. The supplied archive uses the same runtime source and production lockfile with a separately assembled image layer. Mount the volume as shown.

```sh
docker build -t twiggy-genie:1.0.0 .
docker volume create twiggy-data
docker run -d --name twiggy --restart unless-stopped \
  -p 127.0.0.1:3000:3000 -v twiggy-data:/data twiggy-genie:1.0.0
curl --fail http://127.0.0.1:3000/health
docker exec twiggy npm run bench
```

For managed hosting use one long-running instance, a writable persistent volume at `/data` owned by UID/GID 1000, health route `/health`, and TLS in front of port 3000. Set `PUBLIC_ORIGIN`, forward authorization and disable proxy buffering for event streams. Route `/mcp` and `/api` unchanged. Keep the SQLite database and WAL together and use SQLite-aware backups. Do not scale this build across independent disks. After deployment, run the browser suite against the HTTPS URL and repeat the Inspector commands from another network. Verify persistence across restart. Do not announce a live link until those checks pass.
