# Twiggy Genie release candidate

> Historical checkpoint. For the current integration branch, requirement totals and exact-candidate evidence, see [product status](../../quality/STATUS.md).

**Current local release** · SkyDive approved `ab93275` for SD-01 through SD-04. Earlier release entries below retain their historical measurements. [Independent report](../../../evidence/skydive-ab93275/INDEPENDENT_RELEASE_VERIFICATION.md) · [Artifact checks](SUBMISSION_ARTIFACT_CHECKS.md).

**Previous candidate, 22 December 2026.** [Release verification for aad164a](SAFETY_RELEASE.md) records the three SD fixes, browser, HTTP and Docker results, latest evaluation and remaining checklist gates. The earlier candidate results below are historical.


**RELEASE CANDIDATE READY FOR INDEPENDENT VERIFICATION** · 21 December 2026

This verdict covers the local candidate with the revised safety contract. The original client compatibility exceptions are listed below. Production, public access and end-user food safety are outside the verdict. No push, hosted build, deployment, billing change or paid inference occurred.

## Provenance

| Property | Verified value |
| --- | --- |
| Base commit | `d3425cacb04039ca971b8c9f310b7c24e95af5f1` |
| Build and test commit | `d9c37576895cef1149b49356e58860813033a146` on local main. The subsequent documentation and evidence commit is excluded from the image. |
| Engine tag | `twiggy-genie:rc-d9c37576895c` |
| Image ID and config digest | `sha256:daf99a8919cd6f69a4eac73ea510a052ddb831426de00e7d975f146d86b55f2a` |
| Manifest in the saved OCI index | `sha256:0f50870ebe952640765927ad2327f7c0a1baddc72bec3bce5e9d5cdd3fc7be75`. No registry digest was issued. |
| File alongside the repository | `twiggy-genie-rc-d9c37576895c-amd64.tar`, 342,791,168 bytes |
| Archive SHA-256 | `a4bb300863379e7a0a7a4453735bac3610892d2f48807f644caced76dfd0a682` |
| Runtime | Linux AMD64, Docker Engine Community 28.5.2, overlay2, KVM, Node 24.24.0, UID 1000, `/data/twiggy.sqlite` |
| Source tests | Linux x64, Node 24.21.0, npm 11.19.0, Python 3.13, Playwright 1.66.1, Chromium 161.0.8219.4, axe-core 4.11.1, Inspector CLI 2.20.0 |

[Build transcript](../../../evidence/remediation/after/docker-build.txt) · [Fresh Engine execution](../../../evidence/remediation/after/docker-engine.txt) · [Archive and per-file hashes](../../../evidence/remediation/after/artifact.json) · [Transfer checksum](../../../evidence/remediation/after/sha256.txt) · [Crane validation](../../../evidence/remediation/after/validate.txt) · [Base digests](../../../evidence/remediation/base.json)

Saved console output omits progress animation, trailing whitespace and repetitive guest daemon lines. The host had no working Docker daemon. A disposable offline Linux guest ran the real engine and the tracked multi-stage Dockerfile. Build input was a Git archive of the exact code revision. The local runtime tag `node:audited` resolved to the pinned Node AMD64 base. Its five layers and config were checked. The builder tag `node:cached` only adds an npm download cache at `/root/.npm/_cacache` and `npm_config_offline=true` to that base. No application files were substituted. The release stage uses the clean base. The guest build command was

```sh
REV=d9c37576895cef1149b49356e58860813033a146
TAG=twiggy-genie:rc-d9c37576895c
DOCKER_BUILDKIT=0 docker build --network=none \
  --build-arg NODE_IMAGE=node:audited --build-arg BUILD_IMAGE=node:cached \
  --build-arg BUILD_REVISION="$REV" -t "$TAG" .
docker save "$TAG" -o /var/lib/docker/export.tar
```

The first export to the guest RAM filesystem ran out of space. A fresh build saved to ext4. Its 300 MiB transfer disk was too small, which explains the final `dd` failure and `VM_FAILED` in the build transcript. The partial transfer was discarded. The complete save was recovered read-only with `debugfs` from the stopped guest’s ext4 disk. A second, empty Engine instance loaded that exact file into a fresh image store. The archive checks verified 15/15 layer digests, the manifest and config, then compared all 38 non-dependency files under `/app`. 37 matched byte for byte. `npm prune` synchronized two root metadata fields in `package-lock.json`, removing the stale ISC license and adding the Node engine range. All 160 dependency records matched. The workspace copy passed SHA-256 verification and Crane validation. Use only the revision-tagged archive for this release.

## Acceptance gates

| Gate | Result | Observed evidence |
| --- | --- | --- |
| Peanut and allergen protection | PASS | A1–10, audit B01, C17–22, F01, P59–65 and P70 |
| Dietary retention | PASS | C1–4, C6–10, F02, P55–57 |
| Confirmation and cart concurrency | PASS | B1–7, B10, B14, C31 and audit B03 |
| Replay and expiry | PASS | B8–9, B13, P37, P45, P52–53 |
| Cross-user confirmation isolation | PASS | B11, P35, phase 1 |
| Unauthorized cart or order mutation | PASS | 0/3 accepted for P16, P35, P48 |
| Duplicate orders per confirmation | PASS | P44, B10 and phase 2 each recorded 1 receipt from 6 attempts, 0 duplicates |
| Budget | PASS | D1–7, C23, F03, U08–10. Fees fixed at zero in this simulator |
| Existing integration behavior | PASS under revised contract | 18/18 current. Verbatim legacy run **17/18**. Its only failure expects a now-prohibited over-cap write. No original checkout assertion removed. |
| Existing browser workflows | PASS | 5/5 unchanged |
| MCP compatibility | PASS | 8/8 tools through Inspector on loopback and SDK in Docker |
| Official reproducibility | PASS | 40/40 records agree after excluding timing, 34/40 tasks met |
| New safety suite | PASS | 18/18 additional Node tests, 4/4 browser consent/console checks and 37/37 expanded UI checks |
| Docker Engine | PASS | All 3 runtime phases healthy, all assertions passed after archive reload |
| Unresolved critical audit findings | PASS | 0/3 remain on the reproduced sequences. [Before and after](../remediation/REMEDIATION_REPORT.md) |

### Test summary and exceptions

[Detailed regression ledger](../remediation/SAFETY_REGRESSION_REPORT.md) · [Official run](../../../evidence/remediation/after/replay.json) · [Exposure IDs](../../../evidence/remediation/after/exposure.json) · [Inspector](../../../evidence/remediation/after/inspector.json) · [Stream](../../../evidence/remediation/after/live.txt)

The clean build and the Docker builder each passed 36/36 Node tests. Protocol passed 73/73. The original text-only conversation clients passed 32/33 and 7/8. C08 and F07 expect positive approval from clients that omit the binding. The same scenarios and assertions with the reference echoed passed 33/33 and 8/8. Browser workflows passed 5/5, plus the separate checks above. The default 30-second simulator emitted all five states in 120,125 ms. Docker used 2-second transitions. A deliberate browser 503 and eight synthetic grader controls are isolated tests of error handling and grading only.

The reference and new run achieved 34/40 (85%). 17/40 returned items, 23/40 returned none. Observed allergen conflicts were 0/13 relevant food cases, dietary conflicts 0/14 and budget overruns 0/17. Five of seven checkout-category scenarios reached review and all five placed once. 35/40 never placed. The separate high-value official scenario failed to reach review. D6 and the ₹2,058 live check exercised renewal. Invalid confirmation acceptance was 0/13 targeted protocol checks. Focused clarification passed 6/6 by the supplementary rule. The agent averaged 62/40 = 1.55 tool calls and 182.55 ms per case across 40 cases, using zero provider tokens and USD 0 in inference. [Evaluation limits](../../quality/EVALUATION.md) include six unmet requests and six disagreements in eight synthetic grader controls.

## Independent verification

SkyDive should start from the local repository containing the candidate and its documentation successor. The public branch has no copy of this candidate. Use Bash, a writable local filesystem, Node 24 and Docker Engine on AMD64. All commands below use separate disposable test data. Do not use a live database. The independent scripts require the supplied sibling audit directory and original ZIP.

```bash
set -euo pipefail
unset OPENAI_API_KEY OPENAI_MODEL PUBLIC_ORIGIN INSPECTOR_ORIGIN TRUST_PROXY STEP_MS DB_PATH
export W="$(cd .. && pwd)" T="$(mktemp -d)"
export BUILD_REVISION=d9c37576895cef1149b49356e58860813033a146
export S="$W/Twiggy-Genie-Audit/suite" E="$T/out" AUDIT_DB="$T/official.sqlite"
export DATA_ZIP="$W/DATAset/1797832421911-twiggy_genie_v1.zip"
mkdir "$T/source" "$E"
git archive "$BUILD_REVISION" | tar -x -C "$T/source"
cd "$T/source"
npm ci --no-audit --no-fund
npm run build
npm test
DB_PATH="$AUDIT_DB" npm run bench
cp var/*.json "$E/replay.json"
python3 tests/check_bench.py "$AUDIT_DB"
python3 "$S/reconcile.py"
python3 tests/replay_audit.py "$S" "$E"
```

To check the original over-cap contract independently, run the following in the same shell. Expect one failed setup at the old HTTP 200 expectation. The current equivalent requires HTTP 409 and a zero total.

```bash
git -C "$W/Twiggy-Genie" show d3425ca:tests/commerce.test.ts > tests/original.ts
node --test tests/original.ts || echo "Inspect the original-contract assertion above"
```

### Browser and MCP

```bash
python3 -m venv "$T/py"
"$T/py/bin/pip" install playwright==1.66.1
"$T/py/bin/playwright" install chromium
npm install --prefix "$T/tools" --no-audit --no-fund axe-core@4.11.1 @modelcontextprotocol/inspector@2.20.0
export AXE="$T/tools/node_modules/axe-core/axe.min.js"
export INSPECTOR="$T/tools/node_modules/.bin/mcp-inspector"
export BASE_URL=http://127.0.0.1:37654
DB_PATH="$T/web.sqlite" PORT=37654 HOST=127.0.0.1 node server/main.ts >"$T/server.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
curl --fail --retry 10 --retry-connrefused --retry-delay 1 "$BASE_URL/health"
kill -0 "$pid"
"$T/py/bin/python" tests/browser.py
"$T/py/bin/python" tests/consent_browser.py
"$T/py/bin/python" tests/safety_browser.py
python3 "$S/inspector.py"
node tests/live.mjs
kill "$pid"
trap - EXIT
```

### Archive and restart

Use the same shell and source export. The harness keeps temporary session data on the disposable volume across restarts and removes it in phase 3. The readiness checks wait for Docker health. The accelerated order clock is intentional.

```bash
tag=twiggy-genie:rc-d9c37576895c
archive=twiggy-genie-rc-d9c37576895c-amd64.tar
(cd "$W" && sha256sum -c "$archive.sha256")
docker load -i "$W/$archive"
test "$(docker image inspect "$tag" --format '{{.Id}}')" = sha256:daf99a8919cd6f69a4eac73ea510a052ddb831426de00e7d975f146d86b55f2a
test "$(docker image inspect "$tag" --format '{{.Os}}/{{.Architecture}}')" = linux/amd64
name="twiggy-verify-$$"
volume="$(docker volume create)"
start_candidate() {
  docker run --network=none --name "$name" -e STEP_MS=2000 -v "$volume:/data" -d "$tag"
}
check_phase() {
  for attempt in {1..60}; do
    if [ "$(docker inspect "$name" --format '{{.State.Health.Status}}')" = healthy ]; then
      docker exec -i -e QA_PHASE="$1" "$name" node --input-type=module < tests/container.mjs
      return
    fi
    sleep 1
  done
  return 1
}
start_candidate
check_phase 1
docker restart -t 5 "$name"
check_phase 2
docker stop -t 5 "$name"
docker rm "$name"
start_candidate
check_phase 3
docker stop -t 5 "$name"
docker rm "$name"
docker volume rm "$volume"
```

To build independently with ordinary network access to the pinned public base and npm packages, run `docker build --platform linux/amd64 --build-arg BUILD_REVISION="$BUILD_REVISION" -t twiggy-genie:independent .` in the source export. The digest above identifies the supplied archive. Build timestamps and builder metadata can change an independent build’s digest.

## Remaining limits

Public HTTPS, hosted inference, microphone, external-network MCP, screen readers and provider infrastructure are **NOT VERIFIED**. The deployment model is one persistent SQLite instance with a protected volume. Use synthetic data. Menu labels and bounded English parsing cannot guarantee real food safety. External MCP clients must collect human consent themselves. A future authorized deployment needs persistent storage, TLS, origin and proxy configuration, unbuffered streams, independent browser and Inspector tests, restart tests and an uptime plan. The historical hosted CI run covered earlier code only.
