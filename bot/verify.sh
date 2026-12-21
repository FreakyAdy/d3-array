#!/usr/bin/env bash
# The gate for this fork: the upstream project's own tests and lint.
# A change that fails here never becomes a PR.
set -euo pipefail

if [ ! -d node_modules ]; then
  pnpm install --frozen-lockfile
fi

pnpm exec vitest run
pnpm exec eslint
