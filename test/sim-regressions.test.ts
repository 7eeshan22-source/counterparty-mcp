/**
 * Regressions found by the five-year offline simulation (sim/). They call the paywall, credit and
 * metering modules directly, so they also run without the MCP SDK installed:
 *   bun test --preload ./sim/stubs.ts test/sim-regressions.test.ts
 */
import { beforeEach, describe, expect, it } from "vitest";
import { runPaid, type PaidCallContext } from "../src/payments/paywall";
import { parsePaymentPayload, META_PAYMENT_RESPONSE } from "../src/payments/x402";
import { completeTopup, getAccount, hashKey, handleTopup } from "../src/payments/credits";
import { _resetPayPalToken } from "../src/payments/paypal";
import { _pendingStats, flushStats, meter } from "../src/metering";
import { fakeFacilitator, makeEnv, makePayment, MemoryKV } from "./helpers";
import type { Env } from "../src/env";

type R = { isError?: boolean; content: { type: string; text: string }[]; structuredContent?: any; _meta?: Record<string, unknown> };
const okResult = (): R => ({ content: [{ type: "text", text: JSON.stringify({ ok: true }) }] });
const code = (r: R) => (r.structuredContent?.x402Version ? r.structuredContent.error : JSON.parse(r.content[0]!.text).error);

/** Workers KV refuses a second write to the same key within a second (HTTP 429), and can fail any write. */
class StrictKV extends MemoryKV {
  last = new Map<string, number>();
  failPut: (key: string) => boolean = () => false;
  private write(key: string) {
    const now = Date.now();
    const t = this.last.get(key);
    if (this.failPut(key) || (t !== undefined && now - t < 1000)) throw new Error("KV PUT failed: 429 Too Many Requests");
    this.last.set(key, now);
  }
  override async put(key: string, value: string) {
    this.write(key);
    return super.put(key, value);
  }
  override async delete(key: string) {
    this.write(key);
    return super.delete(key);
  }
}

function ctx(env: Env, over: Partial<PaidCallContext> = {}): PaidCallContext {
  return { env, tool: "screen_sanctions", description: "OFAC SDN screening", args: { name: "Rosneft Oil" }, meta: undefined, clientIp: "client-1", ...over };
}
const pay = (amount = "20000", nonce?: string) => ({ "x402/payment": makePayment(amount, { nonce }) });

beforeEach(() => {
  _pendingStats().clear();
  _resetPayPalToken();
});

describe("forged x402 payloads", () => {
  it("rejects a payload whose accepted fields are missing or not strings, instead of throwing", async () => {
    const env = makeEnv();
    const { f, calls } = fakeFacilitator();
    for (const mutate of [(a: any) => delete a.asset, (a: any) => (a.asset = 12345), (a: any) => delete a.payTo, (a: any) => (a.payTo = { x: 1 }), (a: any) => (a.amount = 20000)]) {
      const p = makePayment("20000");
      mutate(p.accepted);
      expect(parsePaymentPayload(p)).toBeNull();
      const r = (await runPaid(ctx(env, { meta: { "x402/payment": p }, facilitator: f }), async () => okResult() as any)) as R;
      expect(r.isError).toBe(true);
      expect(code(r)).toBe("invalid_payment_payload");
    }
    expect(calls.settle).toBe(0);
  });
});

describe("x402 bookkeeping after money has moved", () => {
  it("returns the paid result when the daily spend counter can't be written", async () => {
    const kv = new StrictKV();
    kv.failPut = (k) => k.startsWith("spend:");
    const env = makeEnv({ LEDGER: kv as unknown as KVNamespace });
    const { f, calls } = fakeFacilitator();
    const r = (await runPaid(ctx(env, { meta: pay(), facilitator: f }), async () => okResult() as any)) as R;
    expect(calls.settle).toBe(1);
    expect(r.isError).toBeFalsy();
    expect((r._meta?.[META_PAYMENT_RESPONSE] as any)?.success).toBe(true);
  });

  it("still stores the settled entry when the first write is refused, so a retry is free", async () => {
    const kv = new StrictKV();
    let refused = 0;
    kv.failPut = (k) => k.startsWith("pay:") && kv.store.has(k) && refused++ === 0; // the pending->settled overwrite fails once
    const env = makeEnv({ LEDGER: kv as unknown as KVNamespace });
    const { f, calls } = fakeFacilitator();
    const meta = pay();
    const r = (await runPaid(ctx(env, { meta, facilitator: f }), async () => okResult() as any)) as R;
    expect(r.isError).toBeFalsy();
    const again = (await runPaid(ctx(env, { meta, facilitator: f }), async () => okResult() as any)) as R;
    expect(again).toEqual(r);
    expect(calls.settle).toBe(1);
  });

  it("keeps the settled entry when a simultaneous duplicate of the same payment fails to settle", async () => {
    // KV reads take a few milliseconds (and can be stale), so both copies see no entry yet
    const kv = new (class extends MemoryKV {
      override async get(key: string, type?: string) {
        await new Promise((res) => setTimeout(res, 5));
        return super.get(key, type);
      }
    })();
    const env = makeEnv({ LEDGER: kv as unknown as KVNamespace });
    const { f, calls } = fakeFacilitator();
    const meta = pay("20000", "0x" + "42".repeat(32));
    let n = 0;
    const exec = async () => {
      // the second copy finishes its tool call later, so it settles (and fails) after the first stored its result
      await new Promise((res) => setTimeout(res, n++ === 0 ? 1 : 20));
      return okResult() as any;
    };
    const [a, b] = (await Promise.all([runPaid(ctx(env, { meta, facilitator: f }), exec), runPaid(ctx(env, { meta, facilitator: f }), exec)])) as R[];
    expect(calls.settle).toBe(2);
    const winner = [a!, b!].find((r) => !r.isError)!;
    expect(winner).toBeDefined();
    const retry = (await runPaid(ctx(env, { meta, facilitator: f }), exec)) as R;
    expect(retry).toEqual(winner);
  });

  it("answers payment_in_progress when a duplicate's pending write is refused", async () => {
    const kv = new StrictKV();
    const env = makeEnv({ LEDGER: kv as unknown as KVNamespace });
    const { f } = fakeFacilitator();
    const meta = pay("20000", "0x" + "43".repeat(32));
    const rs = (await Promise.all([1, 2, 3].map(() => runPaid(ctx(env, { meta, facilitator: f }), async () => okResult() as any)))) as R[];
    expect(rs.filter((r) => !r.isError)).toHaveLength(1);
    for (const r of rs.filter((x) => x.isError)) expect(["payment_in_progress", "Settlement failed: nonce_already_used"]).toContain(code(r));
  });

  it("returns a failed tool's error (uncharged) even if the pending entry can't be removed", async () => {
    const kv = new StrictKV();
    const env = makeEnv({ LEDGER: kv as unknown as KVNamespace });
    const { f, calls } = fakeFacilitator();
    const r = (await runPaid(ctx(env, { meta: pay(), facilitator: f }), async () => ({ isError: true, content: [{ type: "text", text: JSON.stringify({ error: "not_found", message: "x" }) }] }) as any)) as R;
    expect(code(r)).toBe("not_found");
    expect(calls.settle).toBe(0);
  });
});

describe("free trial", () => {
  it("never gives more than the daily limit to simultaneous calls from one client", async () => {
    // KV refuses all but one of the simultaneous counter writes; those calls look again a second later
    const kv = new StrictKV();
    const env = makeEnv({ FREE_TRIAL_CALLS_PER_DAY: "3", LEDGER: kv as unknown as KVNamespace });
    let ran = 0;
    const rs = (await Promise.all(Array.from({ length: 10 }, () => runPaid(ctx(env), async () => (ran++, okResult() as any))))) as R[];
    expect(ran).toBeGreaterThan(0);
    expect(ran).toBeLessThanOrEqual(3);
    expect(rs.filter((r) => r.isError).every((r) => code(r) === "Payment required to access this resource")).toBe(true);
  }, 10_000);

  it("answers with a payment challenge, not an exception, when the trial counter can't be written", async () => {
    const kv = new StrictKV();
    kv.failPut = (k) => k.startsWith("trial:");
    const env = makeEnv({ FREE_TRIAL_CALLS_PER_DAY: "3", LEDGER: kv as unknown as KVNamespace });
    let ran = 0;
    const r = (await runPaid(ctx(env), async () => (ran++, okResult() as any))) as R;
    expect(ran).toBe(0);
    expect(r.structuredContent?.x402Version).toBe(2);
  });

  it("turns a tool that throws into an uncharged tool error on the trial and free paths", async () => {
    const env = makeEnv({ FREE_TRIAL_CALLS_PER_DAY: "3" });
    const boom = async () => {
      throw new SyntaxError("JSON Parse error: Unrecognized token '<'");
    };
    const t = (await runPaid(ctx(env), boom as any)) as R;
    expect(code(t)).toBe("tool_failed");
    const free = (await runPaid(ctx(env, { tool: "resolve_company", args: { query: "x" } }), boom as any)) as R;
    expect(code(free)).toBe("tool_failed");
  });
});

describe("usage stats", () => {
  it("keeps counts whose KV write was refused and adds them on the next flush", async () => {
    const kv = new StrictKV();
    const env = makeEnv({ LEDGER: kv as unknown as KVNamespace });
    const now = Date.UTC(2028, 1, 29, 12);
    meter(env, { tool: "screen_sanctions", outcome: "paid", usd: 0.02, payer: "p" });
    await flushStats(env, now);
    meter(env, { tool: "screen_sanctions", outcome: "paid", usd: 0.02, payer: "p" });
    await flushStats(env, now); // refused: same key written less than a second ago
    meter(env, { tool: "screen_sanctions", outcome: "paid", usd: 0.02, payer: "p" });
    kv.last.clear();
    await flushStats(env, now);
    const day = (await kv.get("stats:2028-02-29", "json")) as any;
    expect(day.counts["revenue_micro_usd"]).toBe(60_000);
    expect(day.counts["screen_sanctions|paid"]).toBe(3);
  });

  it("does not lose counts when flushes overlap", async () => {
    const kv = new StrictKV();
    const env = makeEnv({ LEDGER: kv as unknown as KVNamespace });
    const now = Date.UTC(2031, 11, 31, 23, 59);
    const flushes: Promise<void>[] = [];
    for (let i = 0; i < 20; i++) {
      meter(env, { tool: "lei_lookup", outcome: "paid", usd: 0.01, payer: "p" });
      flushes.push(flushStats(env, now));
    }
    await Promise.all(flushes);
    kv.last.clear(); // a second later
    await flushStats(env, now);
    const day = (await env.LEDGER.get("stats:2031-12-31", "json")) as any;
    expect(day.counts["revenue_micro_usd"]).toBe(200_000);
  });
});

describe("PayPal return page", () => {
  it("shows the credit, not an error, when the order's status record can't be updated", async () => {
    const kv = new StrictKV();
    const env = makeEnv({ PAYPAL_CLIENT_ID: "c", PAYPAL_CLIENT_SECRET: "s", LEDGER: kv as unknown as KVNamespace });
    const ORDER = "5O190127TN364715T";
    const pp = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/v1/oauth2/token")) return Response.json({ access_token: "tok", expires_in: 3600 });
      if (url.endsWith("/v2/checkout/orders") && init?.method === "POST")
        return Response.json({ id: ORDER, links: [{ rel: "approve", href: "https://www.sandbox.paypal.com/checkoutnow?token=x" }] }, { status: 201 });
      if (url.endsWith("/capture"))
        return Response.json({ purchase_units: [{ payments: { captures: [{ id: "C1", status: "COMPLETED", amount: { currency_code: "USD", value: "10.00" } }] } }] }, { status: 201 });
      return new Response("nf", { status: 404 });
    }) as typeof fetch;
    const req = new Request("https://cp.test/v1/topup", { method: "POST", body: JSON.stringify({ amount_usd: 10, method: "card" }) });
    const d: any = await (await handleTopup(req, env, "https://cp.test", pp, {})).json();
    kv.failPut = (k) => k.startsWith("topup:");
    const o = await completeTopup(env, d.order_id, pp);
    expect(o.kind).toBe("credited");
    expect((await getAccount(env, await hashKey(d.key)))!.balanceMicros).toBe(10e6);
    kv.failPut = () => false;
    const again = await completeTopup(env, d.order_id, pp);
    expect(again).toMatchObject({ kind: "credited", addedUsd: 0 });
    expect((await getAccount(env, await hashKey(d.key)))!.balanceMicros).toBe(10e6);
  });
});

import { loadSdn, _resetSdnCache, SDN_KV_KEY } from "../src/data/ofac";

describe("OFAC index cache", () => {
  it("doesn't re-read and re-parse the KV index on every call once the stored index is over 6 hours old", async () => {
    const kv = new MemoryKV();
    let reads = 0;
    const get = kv.get.bind(kv);
    kv.get = async (k: string, t?: string) => {
      if (k === SDN_KV_KEY) reads++;
      return get(k, t);
    };
    const now = Date.UTC(2029, 5, 1, 12);
    const entry = { id: "1", name: "ROSNEFT", type: "", programs: ["RUSSIA-EO14024"], remarks: "", aliases: [] };
    await kv.put(SDN_KV_KEY, JSON.stringify({ at: now - 7 * 3600e3, entries: [entry] })); // the last seed run is late
    _resetSdnCache();
    for (let i = 0; i < 50; i++) expect((await loadSdn({ kv: kv as unknown as KVNamespace }, now + i * 1000)).entries).toHaveLength(1);
    expect(reads).toBe(1);
    // a newer index is picked up within minutes
    await kv.put(SDN_KV_KEY, JSON.stringify({ at: now, entries: [entry, { ...entry, id: "2" }] }));
    expect((await loadSdn({ kv: kv as unknown as KVNamespace }, now + 11 * 60e3)).entries).toHaveLength(2);
    _resetSdnCache();
  });
});

describe("free trial under KV's write limit", () => {
  it("serves a client's quick back-to-back trial calls, just a second apart", async () => {
    const kv = new StrictKV();
    const env = makeEnv({ FREE_TRIAL_CALLS_PER_DAY: "3", LEDGER: kv as unknown as KVNamespace });
    let ran = 0;
    const rs: R[] = [];
    for (let i = 0; i < 4; i++) rs.push((await runPaid(ctx(env), async () => (ran++, okResult() as any))) as R);
    expect(ran).toBe(3);
    expect(rs.map((r) => r._meta?.["trial/remaining-today"])).toEqual([2, 1, 0, undefined]);
  }, 10_000);
});
