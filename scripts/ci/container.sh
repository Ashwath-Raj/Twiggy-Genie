#!/usr/bin/env bash
set -euo pipefail
image="$1"
phase="$2"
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
    docker volume create twiggy-ci-data >/dev/null
    docker run --detach --name twiggy-ci -p 127.0.0.1:3000:3000 -e NODE_ENV=test -e STEP_MS=2000 \
      -v twiggy-ci-data:/data "$image" node server/main.ts --local-evaluation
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
    docker run --detach --name twiggy-ci -p 127.0.0.1:3000:3000 -e NODE_ENV=test -e STEP_MS=2000 \
      -v twiggy-ci-data:/data "$image" node server/main.ts --local-evaluation >/dev/null
    ready
    qa 3
    ;;
  *) exit 2 ;;
esac
