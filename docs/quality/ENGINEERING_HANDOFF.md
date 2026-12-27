# Antigravity engineering handoff
> Historical handoff. Use [current decisions](STATUS.md) and the [documentation index](../README.md) for current paths and release scope.

See [candidate verification and evidence boundaries](VALIDATION.md) for the current checks. Older run links describe their respective commits.

## Identity and first check

On 25 December 2026 UTC, [PR #5](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/5) (exact candidate `4d4e77411fc19206c2ecc5ab15128a099e59fcb5`, exact CI run [`51762258422`](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51762258422)) was merged into `main` at merge commit `3e44ba68ccc44b8247769191fd360df9dc090067` (following PRs #1–#4). That merged `main` run passed **163/163** source and integration tests, all eight Chromium workflow scripts, all 21 MCP Inspector tools, **34/40** official benchmark cases (`0` violations, `0` duplicates, `5/5` approved checkouts, `39/39` extraction accuracy), and had zero HIGH or CRITICAL container image findings.

**Current unmerged Wave 2 candidate:** [PR #6](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/6) (`feature/specification-closure-wave-2`) is **open and NOT merged**, awaiting independent review. Previous exact-candidate CI run [`51792747585`](https://github.com/Ashwath-Raj/Twiggy-Genie/actions/runs/51792747585) passed all three jobs on `2ad74ba2a1c9583c1919600ed219daf72473c987` (169/169 tests, 34/40 official Bench, 0 HIGH/CRITICAL container findings). Wave 2.3 separates `policy_decision` from `tool_outcome`/`security_event` in `control_policy_events` (persisting rolled-back `validate()` rejections via `onTxRollback`), captures every retrieval tool call including zero-result searches, and adds `cartAfterMutations`/`cartFinal` snapshots. Do not treat PR #6 as merged functionality. [Repository](https://github.com/Ashwath-Raj/Twiggy-Genie) · [Merged PR #5](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/5) · [Open PR #6](https://github.com/Ashwath-Raj/Twiggy-Genie/pull/6)

```sh
git status --short --branch
git rev-parse HEAD
git log -4 --oneline
gh api repos/Ashwath-Raj/Twiggy-Genie/pulls/6 --jq '[.state,.head.sha,.base.sha,.merged]'
python3 scripts/check_specification.py
```

Read [STATUS.md](STATUS.md), the [individual requirement ledger](SPECIFICATION_LEDGER.md) and the [documentation inventory](DOCUMENTATION_MAP.md). The source for product acceptance is [features.md](../product/FEATURES.md). The original competition contract and submission gates are tracked separately. Current external limitations and the 20-section table are in STATUS.

## Runtime navigation and invariants

| Journey | Entry and authoritative behavior |
| --- | --- |
| Shopper session and chat | `web/` owns the React UI and `web/api.ts` handles authenticated requests and mutation keys. `server/main.ts` starts Express. `server/app.ts`, `auth.ts`, `agent.ts`, `intent.ts`, `agent-supervisor.ts` and `agent-requests.ts` handle HTTP, dialogue, limits and recovery. |
| Shopping and consent | `server/mcp.ts` registers the Streamable HTTP transport. `commerce-mcp.ts` and `planning-mcp.ts` add optional capabilities. `commerce.ts`, `policy.ts`, `inventory.ts` and `db.ts` own validation and atomic writes. A changed cart invalidates its preview. The current session confirms the displayed ticket. Above ₹2,000 review and consent must be renewed. |
| Catalogue and discovery | `server/seed.ts` imports the paired official files. `catalogue-publication.ts` applies versioned operational changes. `retrieval-index.ts`, `retrieval-model.ts` and `retrieval-hybrid.ts` build and query the search projection. Recheck eligibility against live state. `food-knowledge-import.ts` and `food-knowledge.ts` distinguish reviewed evidence, unknowns and synthetic fixtures. |
| Preferences and planning | `memory.ts` and `episodes.ts` scope data and erasure to the account. `recommendations.ts`, `planning.ts`, `groups.ts`, `reminder-inbox.ts` and `planned-purchases.ts` serve suggestions, meal drafts, participant budgets and receipt-based comparisons. A schedule prepares a draft. |
| Operations and simulation | `operations.ts` and `roles.ts` enforce restaurant and platform grants. `simulation-worker.ts`, `simulation-journal.ts`, `simulation-events.ts` and `simulation-timeline.ts` separate live simulated order progress from isolated Twin experiments. Complete arm results and composed event checkpoints survive restart. |
| Bench and experiments | `bench/evaluate.ts`, `bench/module-runner.ts`, `server/bench-replay.ts` and `catalogue-snapshot.ts` capture fixtures and index outcomes. `request-traces.ts`, `control-runtime.ts` and `control-experiments.ts` provide operator traces, configuration comparisons, promotion and rollback. |
| Release | `tests/` contains source, HTTP, SDK, browser and ranking checks. `.github/workflows/verify.yml` and `scripts/ci/` qualify and export one exact image. SQLite and projections require a writable volume. Payments, delivery and inventory changes are simulated. |

Module filenames without a directory in the table are under `server/`. Keep the eight mandatory tool names, eval-token response, session ownership checks, backend pricing, allergen handling and single-use consent contract. Preserve benchmark labels, denominators and source data. Public hosting and billing remain deferred.

## Changes since the starting candidate

| Commit and requirements | Implementation and result |
| --- | --- |
| `5d855b259854be0ae62983322bd30bae92a0ef83`, C-06 | `server/commerce.ts` reads the original plan slot before an explicit replacement deletes its cart row, then attaches that slot to the accepted dish inside the same transaction. Ordinary removal still clears attribution. `tests/planning.test.ts` exercises failed substitution, retry, existing extra quantity and persisted checkout totals. No schema migration. |
| `e75c79edc5cb5583ef84f5572fce64c53567eead`, C-03 | `server/bench-replay.ts` stores SHA-256 identities for server sources, locked dependencies and individual installed text-model assets combined in manifest order. `tests/bench.test.ts` exercises a real changed model directory and verifies refusal. Older contexts lacking these identities require their original release for historical replay. Existing reports remain readable. |
| Same commit, 3-116, 4-174, 176–178, 180, 184–187 | `tests/commerce-extensions.test.ts` reads actual profile, catalogue, menu, policy and order history through authenticated MCP, checks account isolation and HTTP cart equality, and verifies the instructions and consent language returned by each prompt. |
| `4aa02e6db61b3e3011498b106fe94dd9e2d2dac6`, 3-074 and §9.2/§9.5 | The catalogue importer now reports the affected file, record, field, duplicate ID or count. `tests/commerce.test.ts` supplies seven malformed disposable inputs. `scripts/ci/official-evidence.mjs` verifies case identity, failure categories, extraction, tool counts, quantiles and offline usage against packaged records. `tests/bench.test.ts` also checks positive and unknown measurement controls. |
| Documentation reconciliation | `scripts/check_specification.py` checks unique IDs, source wording and coverage, statuses and counts. Four source lines gained explicit rows. Four previously excluded obligations were reclassified for verification. Two documentation claims formerly backed only by Inspector output were downgraded. |

## Reproduce on isolated data

Node 24.13+ in the 24.x line, npm lockfile, Python 3 and Docker Compose are required. CI uses Node 24.21.0. Initial model preparation requires network access. Pretest and prestart run model preparation. Use local storage for SQLite. Keep operator tokens, private documents and backup keys outside the repository.

```sh
ONNXRUNTIME_NODE_INSTALL_CUDA=skip ONNXRUNTIME_NODE_INSTALL=skip npm ci
npm run models
trial=$(mktemp -d)
export DB_PATH="$trial/test.sqlite" QUIET=1
npm run lint && npm run build && npm test
DB_PATH="$trial/official.sqlite" npm run bench
node --test tests/planning.test.ts tests/bench.test.ts tests/commerce-extensions.test.ts
```

The app seeds an empty database on startup. `PORT`, `HOST`, `PUBLIC_ORIGIN`, `DB_PATH`, `BUILD_REVISION` and the two food-knowledge flags are described in [.env.example](../../.env.example). The hosted extraction path is optional. Profile isolation and offline operation should be tested without provider credentials.

The release workflow builds the image once, runs Chromium at desktop and mobile sizes, keyboard and axe checks, synthetic voice, Inspector, the official benchmark, retrieval and cohort checks, container restart/replacement and encrypted backup/restore. The release gate evaluates the scanner output from that image. For local browser/Inspector commands and the ephemeral operator setup, use the shell steps in [verify.yml](../../.github/workflows/verify.yml). For Docker load, Compose and key/backup/restore commands, use [RELEASE.md](../operations/RELEASE.md).

```sh
revision=$(git rev-parse HEAD)
gh run list --workflow verify.yml --commit "$revision" --json databaseId,headSha,status,conclusion,url
# Use the databaseId for the matching head after completion.
gh run view "$run_id" --json headSha,conclusion,jobs
gh run download "$run_id" -n verification-evidence -D "$trial/verification"
gh run download "$run_id" -n integrity-evidence -D "$trial/integrity"
```

Check `official.json` for the build and all 40 records, `release-security.json` for image identity and severity gate, `container-build.log` for the suite count, and `release-smoke.log` for actual install and recovery. Consult individual browser and Inspector logs for exact journeys. A green workflow by itself cannot close adjacent requirements. The ledger labels each remaining local implementation gap and qualification task. An independent reviewer must assess the exact proposed release before any full-product endorsement.

The **verification-evidence** artifact includes `ANTIGRAVITY_EXACT_HANDOFF.md` and `EXACT_SPECIFICATION_LEDGER.md`, generated from the checked-out SHA after clean-install qualification. It also includes a separate receipt check against all 40 official scenarios in a clean database.


## Final integration sprint evidence

Shopper recovery is exercised by `tests/agent-supervisor.test.ts` and the packaged operator browser workflow. A real HTTP PATCH saves a corrected conversation task without running it. The explicit recovery action rechecks prerequisites and live restrictions, writes a read result into the journal, and leaves uncertain or pending writes to their existing approval and reconciliation paths. Discovery recovery accepts a single named search. It does not re-run general shopping commands or change the user's policy.

The experiment runner records discovery, policy and meal-planning suites. Planning uses the normal `generate_meal_plan` MCP operation under synthetic accounts and checks the saved draft, policy and absence of order/cart side effects. The JSON export carries the full report. Promotion validates evidence and fingerprints against current state. Older comparable reports remain visible but require a new run for promotion. The local planning adapter is a shared regression guard for both arms. It does not use a hosted model.

Use the latest successful run for the exact PR head. Its `verification-evidence` artifact contains the generated SHA-bound handoff, ledger, official evaluation and scanned image identity. Historical runs remain linked above for provenance.
