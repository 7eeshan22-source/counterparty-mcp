import type { Env } from "./env";

export interface UsageEvent {
  tool: string;
  outcome: "free" | "trial" | "paid" | "payment_required" | "payment_invalid" | "replay_rejected" | "idempotent_replay" | "settle_failed" | "error" | "credit" | "credit_rejected";
  usd: number;
  payer: string;
  tx?: string;
  /** Error code for failed calls (e.g. not_found, upstream_unavailable); never the query itself. */
  code?: string;
}

/** Pulls the `error` code out of a tool error result, for miss analytics. */
export function errCode(r: { isError?: boolean; content?: unknown }): string | undefined {
  if (!r.isError) return undefined;
  try {
    const c = (r.content as { type: string; text?: string }[] | undefined)?.[0];
    const code = c?.text ? (JSON.parse(c.text) as { error?: unknown }).error : undefined;
    return typeof code === "string" && /^[a-z_]{1,40}$/.test(code) ? code : "unknown";
  } catch {
    return "unknown";
  }
}

// Per-isolate counters, flushed to KV after each MCP request (see flushStats). Counts only:
// tool, outcome and error code. No names, queries, IPs or payer addresses are stored.
const pending = new Map<string, number>();
export const STATS_PREFIX = "stats:";

/**
 * Adds this isolate's pending counts into the day's KV aggregate. Best effort: analytics only.
 * Counts whose write failed (KV refuses a second write to the same key within a second, which
 * happens whenever two requests finish in the same second) go back into the queue for the next flush.
 */
export async function flushStats(env: Env, now = Date.now()): Promise<void> {
  if (pending.size === 0) return;
  const batch = new Map(pending);
  pending.clear();
  const key = STATS_PREFIX + new Date(now).toISOString().slice(0, 10);
  try {
    const cur = ((await env.LEDGER.get(key, "json")) as { counts?: Record<string, number> } | null)?.counts ?? {};
    for (const [k, n] of batch) cur[k] = (cur[k] ?? 0) + n;
    await env.LEDGER.put(key, JSON.stringify({ counts: cur, updated: new Date(now).toISOString() }), { expirationTtl: 120 * 24 * 3600 });
  } catch {
    // never fail a request over analytics; keep the counts for the next flush
    for (const [k, n] of batch) pending.set(k, (pending.get(k) ?? 0) + n);
  }
}

/** Adds a money counter (micro-USD) to the day's stats, e.g. card/PayPal top-ups and credit spent. */
export function countMicros(name: "topup_micro_usd" | "credit_spent_micro_usd", micros: number) {
  pending.set(name, (pending.get(name) ?? 0) + Math.round(micros));
}

/** Test hook. */
export function _pendingStats() {
  return pending;
}

/**
 * Records usage + revenue. Analytics Engine is append-only and cheap; query it with SQL
 * (see README "Revenue reporting"). Also emits a structured log line for Workers Logs.
 * Payer addresses are public on-chain identifiers; client IPs are hashed upstream before
 * they reach here (see index.ts) so no raw IPs are stored.
 */
export function meter(env: Env, e: UsageEvent) {
  try {
    env.USAGE?.writeDataPoint({
      blobs: [e.tool, e.outcome, e.payer, e.tx ?? ""],
      doubles: [e.usd, 1],
      indexes: [e.tool],
    });
  } catch {
    // metering must never break a paid call
  }
  const k = `${e.tool}|${e.outcome}${e.code ? `|${e.code}` : ""}`;
  pending.set(k, (pending.get(k) ?? 0) + 1);
  if (e.usd > 0) pending.set("revenue_micro_usd", (pending.get("revenue_micro_usd") ?? 0) + Math.round(e.usd * 1e6));
  console.log(JSON.stringify({ evt: "usage", ...e }));
}
