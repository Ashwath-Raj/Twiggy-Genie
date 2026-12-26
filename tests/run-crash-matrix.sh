#!/usr/bin/env bash
set -euo pipefail
umask 077
MATRIX_TMP=$(mktemp -d)
export MATRIX_TMP
trap 'rm -rf -- "$MATRIX_TMP"' EXIT
export MATRIX_LOG="${1:?supply a new output path}"
test ! -e "$MATRIX_LOG"
export DB_PATH=:memory: QUIET=1 OPENAI_API_KEY='' GENIE_SECONDARY_API_KEY=''
node --import ./tests/capture-mutations.mjs --test --test-concurrency=1 \
  tests/{account-recovery,bench,catalogue-publication,commerce-extensions,commerce,control,discovery,food-knowledge,governance,local-product,planning,recommendations,simulation}.test.ts
node tests/crash-matrix.mjs
