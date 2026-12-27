#!/usr/bin/env bash
set -euo pipefail
image="$1"
phase="$2"
identity=$(docker image inspect --format '{{.Id}}' "$image")
preflight="$PWD/verification/browser-preflight.json"
launch() {
  local digest
  digest=$(sha256sum "$preflight" | cut -d' ' -f1)
  docker run --detach --name twiggy-ci -p 127.0.0.1:3000:3000 -e STEP_MS=2000 \
    -e "TWIGGY_RELEASE_IMAGE=$identity" -e "TWIGGY_RELEASE_RECORD=$digest" \
    -v "$preflight:/app/preflight.json:ro" -v twiggy-ci-data:/data "$image"
}
ready() {
  curl --silent --show-error --fail --retry 24 --retry-delay 2 --retry-all-errors --max-time 3 \
    http://127.0.0.1:3000/ready
}
qa() {
  docker exec -i -e QA_PHASE="$1" twiggy-ci node --input-type=module < tests/container.mjs
}
case "$phase" in
  start)
    # A raw image must not start in production without release evidence.
    if timeout 45 docker run --rm "$image" >verification/unqualified.log 2>&1; then
      echo 'Unexpected startup without qualification' >&2
      exit 1
    fi
    grep -F '/app/preflight.json' verification/unqualified.log
    # No externally reachable server exists until evaluation finishes. Only
    # the isolated loopback benchmark runs in this separate disposable volume.
    docker run --rm -i --network none -e STEP_MS=2000 -e DB_PATH=/tmp/browser.sqlite \
      -e "TWIGGY_RELEASE_IMAGE=$identity" \
      -v "$PWD/verification/release-security.json:/tmp/release-security.json:ro" \
      "$image" node --input-type=module - --browser < scripts/ci/preflight.mjs > "$preflight"
    jq -e --arg id "$identity" '.eligible and .security.imageId==$id and .metrics.n==40' "$preflight" >/dev/null
    docker volume create twiggy-ci-data >/dev/null
    launch
    ready
    qa 1
    ;;
  restart)
    docker stop --time 30 twiggy-ci >/dev/null
    [[ "$(docker inspect --format '{{.State.ExitCode}}' twiggy-ci)" == 0 ]]
    docker start twiggy-ci >/dev/null
    ready
    qa 2
    docker stop --time 30 twiggy-ci >/dev/null
    [[ "$(docker inspect --format '{{.State.ExitCode}}' twiggy-ci)" == 0 ]]
    docker rm twiggy-ci >/dev/null
    launch >/dev/null
    ready
    qa 3
    ;;
  *) exit 2 ;;
esac
