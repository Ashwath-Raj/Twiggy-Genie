#!/usr/bin/env bash
set -euo pipefail
image="$1"
commit="$2"
root="$(pwd)"
directory="$root/release"
mkdir -p "$directory"
scratch="$(mktemp -d)"
compose() {
  TWIGGY_PORT=3300 docker compose --file "$scratch/compose.yaml" --env-file "$scratch/.env" \
    --project-directory "$scratch" --project-name twiggy-release-check "$@"
}
clean_up() {
  if [[ -f "$scratch/.env" ]]; then compose down --volumes >/dev/null; fi
  rm -rf "$scratch"
}
trap clean_up EXIT

cp compose.yaml RELEASE.md "$scratch/"
printf 'TWIGGY_IMAGE=%s\nTWIGGY_PORT=3000\n' "$image" > "$scratch/.env"
docker image save "$image" | gzip -n > "$scratch/twiggy-image.tar.gz"
cp verification/container.cdx.json "$scratch/sbom.cdx.json"
cp verification/container-vulnerabilities.json "$scratch/vulnerabilities.json"
docker image inspect "$image" | jq --arg commit "$commit" --arg image "$image" '
  .[0] | { commit: $commit, image: $image, imageId: .Id, platform: (.Os + "/" + .Architecture),
           sourceLabel: .Config.Labels["org.opencontainers.image.revision"],
           environment: .Config.Env }' > "$scratch/build.json"
jq -e --arg revision "$commit" '.sourceLabel == $revision' "$scratch/build.json" > /dev/null
(
  cd "$scratch"
  sha256sum twiggy-image.tar.gz sbom.cdx.json vulnerabilities.json build.json compose.yaml RELEASE.md .env > SHA256SUMS
  sha256sum --check SHA256SUMS
)
docker stop --time 30 twiggy-ci >/dev/null
docker rm twiggy-ci >/dev/null
docker image rm "$image" >/dev/null
docker image load --input "$scratch/twiggy-image.tar.gz" >/dev/null
compose up -d --pull never
BASE_URL=http://127.0.0.1:3300
curl --fail --silent --show-error --retry 24 --retry-delay 2 --retry-all-errors --max-time 3 "$BASE_URL/health"
BASE_URL="$BASE_URL" node scripts/ci/release-smoke.mjs
tar --directory "$scratch" --sort=name --mtime="@$(git show -s --format=%ct "$commit")" \
  --owner=0 --group=0 --numeric-owner -cf - . | gzip -n > "$directory/twiggy-${commit:0:12}.tar.gz"
(cd "$directory" && sha256sum ./*.tar.gz > SHA256SUMS)
