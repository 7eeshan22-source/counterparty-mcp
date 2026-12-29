#!/bin/bash
# Five-year runs: 1,000,000 clients, 2027-01-01..2031-12-31, three scenarios in parallel, plus one year
# (2027) with KV's write limit switched off (a lenient KV model) to show what that limit was hiding.
# Usage: sim/run-all.sh [outdir] [perDay]   (needs bun, no node_modules; perDay scales request volume, default 250)
set -u
cd "$(dirname "$0")/.."
OUT=${1:-sim/out}
mkdir -p "$OUT"
BUN=${BUN:-/root/.bun/bin/bun}
PER_DAY=${2:-250}
run() { "$BUN" --preload ./sim/stubs.ts sim/sim.ts --scenario "$1" --seed "$2" --progressFile "$OUT/progress.txt" --perDay "$PER_DAY" ${3:-} > "$OUT/$4.json" 2> "$OUT/$4.err"; echo "$4 exit $?" >> "$OUT/status.txt"; }
: > "$OUT/status.txt"
run baseline 1001 "" baseline-1001 &
run hostile 2002 "" hostile-2002 &
run growth 3003 "" growth-3003 &
run baseline 4004 "--noWriteLimit 1 --days 366" lax-kv-4004 &
wait
cat "$OUT/status.txt"
