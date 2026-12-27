#!/usr/bin/env bash
set -euo pipefail
image="$1"
commit="$2"
[[ "$(git rev-parse HEAD)" == "$commit" ]]
[[ "$(docker image inspect --format '{{.Id}}' "$image")" == "$(docker inspect --format '{{.Image}}' twiggy-ci)" ]]
docker cp verification/official.json twiggy-ci:/tmp/preflight-report.json
docker cp verification/release-security.json twiggy-ci:/tmp/release-security.json
image_id="$(docker image inspect --format '{{.Id}}' "$image")"
docker exec -i -e STEP_MS=30000 -e DB_PATH=/tmp/official-check.sqlite twiggy-ci node --input-type=module < scripts/ci/preflight.mjs > verification/preflight.json
jq -e --arg commit "$commit" '.eligible and .revision==$commit' verification/preflight.json >/dev/null
root="$(pwd)"
directory="$root/release"
mkdir -p "$directory"
scratch="$(mktemp -d -t twiggy-release-XXXXXXXXXX)"
bundle="$scratch/bundle"
project="$(basename "$scratch" | tr '[:upper:]' '[:lower:]')"
mkdir "$bundle"
override=()
compose() {
  TWIGGY_IMAGE="$image" TWIGGY_PORT=3300 docker compose     --file "$bundle/compose.yaml" "${override[@]}" --env-file "$bundle/.env"     --project-directory "$bundle" --project-name "$project" "$@"
}
clean_up() {
  local result=$?
  if [[ -f "$bundle/.env" ]]; then
    if (( result != 0 )); then compose logs --tail 80 || true; fi
    compose down --volumes >/dev/null || true
  fi
  rm -rf "$scratch"
}
trap clean_up EXIT

ready() {
  curl --fail --silent --show-error --retry 24 --retry-delay 2 --retry-all-errors --max-time 3     "$base/ready"
}
smoke() {
  BASE_URL="$base" PACKAGE_BUYER="$scratch/buyer.json" MCP_INSPECTOR="$RUNNER_TEMP/qa/node_modules/.bin/mcp-inspector" python3 tests/package_client.py "$1"
  BASE_URL="$base" RELEASE_SMOKE_STATE="$scratch/account.json" node scripts/ci/release-smoke.mjs "$1"
}
container_id() { compose ps --all --quiet twiggy; }
check_running_image() {
  [[ "$(docker inspect --format '{{.Image}}' "$(container_id)")" == "$image_id" ]]
}
stop_cleanly() {
  local id
  id="$(container_id)"
  compose stop
  [[ "$(docker inspect --format '{{.State.ExitCode}}' "$id")" == 0 ]]
}

cp compose.yaml docs/operations/RELEASE.md scripts/ci/verify-image.sh "$bundle/"
sed -i '/    command:/d; /    environment:$/d; /NODE_ENV: test/c\      - ./preflight.json:/app/preflight.json:ro' "$bundle/compose.yaml"
printf 'TWIGGY_IMAGE=%s\nTWIGGY_PORT=3000\n' "$image" > "$bundle/.env"
digest=$(sha256sum verification/preflight.json | cut -d' ' -f1)
jq -e --arg id "$image_id" '.security.imageId == $id and .security.releaseFindings==0 and .security.fixableFindings==0' verification/preflight.json >/dev/null
printf '    environment:\n      TWIGGY_RELEASE_IMAGE: "%s"\n      TWIGGY_RELEASE_RECORD: "%s"\n' "$image_id" "$digest" > "$scratch/identity"
sed -i "/    cap_drop:/r $scratch/identity" "$bundle/compose.yaml"
# Verify that even a valid record for the same revision cannot authorize a different image.
if timeout 45 docker run --rm -e TWIGGY_RELEASE_IMAGE=wrong -v "$root/verification/preflight.json:/app/preflight.json:ro" "$image" >"$scratch/denied" 2>&1; then exit 1; fi
grep -F 'Release image qualification required' "$scratch/denied" >/dev/null
echo 'PASS mismatched release identity rejected'
# A direct boot must check mounted assets before opening persistent storage.
printf 'incorrect model bytes' > "$scratch/altered-model"
if timeout 45 docker run --rm -e "TWIGGY_RELEASE_IMAGE=$image_id" -e "TWIGGY_RELEASE_RECORD=$digest" -v "$root/verification/preflight.json:/app/preflight.json:ro" -v "$scratch/altered-model:/app/var/voice-model/onnx/encoder_model_quantized.onnx:ro" "$image" >"$scratch/denied" 2>&1; then exit 1; fi
grep -F 'Release content qualification required' "$scratch/denied" >/dev/null
echo 'PASS changed packaged speech weights rejected'
if timeout 45 docker run --rm -e "TWIGGY_RELEASE_IMAGE=$image_id" -e "TWIGGY_RELEASE_RECORD=$digest" -e BUILD_REVISION=wrong -v "$root/verification/preflight.json:/app/preflight.json:ro" "$image" >"$scratch/denied" 2>&1; then exit 1; fi
grep -F 'Release source revision required' "$scratch/denied" >/dev/null
echo 'PASS overridden source revision rejected'
if timeout 45 docker run --rm -e "TWIGGY_RELEASE_IMAGE=$image_id" -e TWIGGY_RELEASE_RECORD=other -v "$root/verification/preflight.json:/app/preflight.json:ro" "$image" >"$scratch/denied" 2>&1; then exit 1; fi
grep -F 'Release preflight digest required' "$scratch/denied" >/dev/null
echo 'PASS substituted preflight rejected before storage'
if timeout 45 docker run --rm -e NODE_ENV=test -e BUILD_REVISION=local "$image" node server/main.ts --local-evaluation >"$scratch/denied" 2>&1; then exit 1; fi
grep -F 'Release production configuration required' "$scratch/denied" >/dev/null
echo 'PASS versioned image rejects development Compose mode'
# Each test must fail for the expected gate, rather than simply timing out.
reject_record() {
  local expression="$1" reason="$2" changed
  jq "$expression" verification/preflight.json > "$scratch/negative.json"
  changed=$(sha256sum "$scratch/negative.json" | cut -d' ' -f1)
  if timeout 70 docker run --rm -e "TWIGGY_RELEASE_IMAGE=$image_id" -e "TWIGGY_RELEASE_RECORD=$changed" -v "$scratch/negative.json:/app/preflight.json:ro" "$image" >"$scratch/denied" 2>&1; then exit 1; fi
  grep -F "$reason" "$scratch/denied" >/dev/null || { tail -10 "$scratch/denied"; exit 1; }
  printf 'PASS blocked %s\n' "$expression"
}
reject_record 'del(.security.scanSha256)' 'Release image qualification required'
reject_record 'del(.security.sbomSha256)' 'Release image qualification required'
reject_record '.security.releaseFindings=1' 'Release image qualification required'
reject_record '.instance="different-build"' 'Release image qualification required'
reject_record '.contract.schema="obsolete"' 'Release migration qualification required'
reject_record '.contract.content="different"' 'Release content qualification required'
reject_record '.revision="different"' 'Release evaluation required'
reject_record '.metrics.violations=1' 'Release evaluation required'
reject_record '.configuration.dataset="unknown"' 'Release evaluation required'
reject_record '.configuration.fingerprint="obsolete"' 'Release evaluation required'
if timeout 45 docker run --rm -e TWIGGY_EVALUATION_ONLY=1 "$image" >"$scratch/denied" 2>&1; then exit 1; fi
grep -F '/app/preflight.json' "$scratch/denied" >/dev/null
echo 'PASS obsolete evaluation switch cannot bypass production preflight'
if timeout 45 docker run --rm -e NODE_ENV=test "$image" >"$scratch/denied" 2>&1; then exit 1; fi
grep -F 'Release production configuration required' "$scratch/denied" >/dev/null
echo 'PASS an environment override alone cannot bypass production preflight'
if timeout 45 docker run --rm -e DB_PATH=:memory: "$image" >"$scratch/denied" 2>&1; then exit 1; fi
grep -F 'Unsafe production configuration for DB_PATH' "$scratch/denied" >/dev/null
echo 'PASS ephemeral production database rejected'
docker image save "$image" | gzip -n > "$bundle/twiggy-image.tar.gz"
tar -xOzf "$bundle/twiggy-image.tar.gz" oci-layout | jq -e '.imageLayoutVersion == "1.0.0"' >/dev/null
cp verification/preflight.json "$bundle/"
cp verification/container.cdx.json "$bundle/sbom.cdx.json"
cp verification/container-vulnerabilities.json "$bundle/vulnerabilities.json"
cp verification/scanner.json "$bundle/scanner.json"
docker image inspect "$image" | jq --arg commit "$commit" --arg image "$image" '
  .[0] | { commit: $commit, image: $image, imageId: .Id, platform: (.Os + "/" + .Architecture),
           sourceLabel: .Config.Labels["org.opencontainers.image.revision"],
           environment: .Config.Env }' > "$bundle/build.json"
jq -e --arg revision "$commit" '.sourceLabel == $revision' "$bundle/build.json" >/dev/null
(
  cd "$bundle"
  sha256sum twiggy-image.tar.gz sbom.cdx.json vulnerabilities.json scanner.json build.json preflight.json compose.yaml RELEASE.md verify-image.sh .env > SHA256SUMS
  sha256sum --strict --check SHA256SUMS
)
docker stop --time 30 twiggy-ci >/dev/null
[[ "$(docker inspect --format '{{.State.ExitCode}}' twiggy-ci)" == 0 ]]
docker rm twiggy-ci >/dev/null
docker image rm "$image" >/dev/null
docker image load --input "$bundle/twiggy-image.tar.gz" >/dev/null
[[ "$(docker image inspect --format '{{.Id}}' "$image")" == "$image_id" ]]

(cd "$bundle" && bash verify-image.sh)
base=http://127.0.0.1:3300
compose up -d --pull never
ready
check_running_image
smoke seed
compose exec -T twiggy node server/backup.ts keygen /data/smoke.key
compose exec -T twiggy node server/backup.ts create /data/twiggy.sqlite /data/smoke.backup /data/smoke.key
compose exec -T twiggy node server/backup.ts restore /data/smoke.backup /data/restored.sqlite /data/smoke.key

original="$(container_id)"
stop_cleanly
compose start
ready
[[ "$(container_id)" == "$original" ]]
smoke restart
stop_cleanly
compose up -d --force-recreate --pull never
ready
[[ "$(container_id)" != "$original" ]]
check_running_image
smoke replacement
stop_cleanly
cat > "$scratch/restored.yaml" <<'YAML'
services:
  twiggy:
    environment:
      DB_PATH: /data/restored.sqlite
YAML
override=(--file "$scratch/restored.yaml")
compose up -d --force-recreate --pull never
ready
check_running_image
smoke restore
stop_cleanly

tar --directory "$bundle" --sort=name --mtime="@$(git show -s --format=%ct "$commit")" \
  --owner=0 --group=0 --numeric-owner -cf - . | gzip -n > "$directory/twiggy-${commit:0:12}.tar.gz"
(cd "$directory" && sha256sum "./twiggy-${commit:0:12}.tar.gz" > SHA256SUMS)
# Publish the inner tarball digest separately from GitHub's enclosing ZIP digest.
cp "$directory/SHA256SUMS" "$root/verification/release-SHA256SUMS"
