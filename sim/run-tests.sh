#!/bin/bash
# Runs the test suite without node_modules. bun's test runner understands the vitest imports, and
# sim/stubs-mcp.ts stands in for jose, zod, zod-to-json-schema and the parts of the MCP SDK this server
# uses, so the MCP-level tests (tools/list, tools/call, x402, credits) run too. CI runs the real
# packages under vitest. Usage: sim/run-tests.sh [bun test args, e.g. a file or -t pattern]
cd "$(dirname "$0")/.."
# test/cdp-auth.test.ts signs real JWTs with jose, which has no offline stand-in, so it runs in CI only.
if [ "$#" -eq 0 ]; then set -- $(ls test/*.test.ts | grep -v cdp-auth); fi
exec "${BUN:-/root/.bun/bin/bun}" test --preload ./sim/stubs-mcp.ts "$@"
