#!/bin/bash
# Runs the simulation regression tests without node_modules: bun's test runner understands the
# vitest imports, and sim/stubs.ts stands in for `jose` (only used with CDP keys, never in tests).
cd "$(dirname "$0")/.."
exec "${BUN:-/root/.bun/bin/bun}" test --preload ./sim/stubs.ts test/sim-regressions.test.ts "$@"
