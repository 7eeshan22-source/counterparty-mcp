import { beforeEach, describe, expect, it } from "vitest";
import { handleMcp } from "../src/index";
import { _resetSdnCache } from "../src/data/ofac";
import { _resetTickerCache } from "../src/data/sec";
import { fakeFacilitator, makeEnv, makePayment, mockFetch, MemoryKV } from "./helpers";
import type { Env } from "../src/env";
import { _pendingStats } from "../src/metering";

let id = 0;
async function rpc(env: Env, rc: any, method: string, params: any = {}) {
  const req = new Request("https://cp.test/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
  });
  const res = await handleMcp(req, env, rc);
  const body: any = await res.json();
  if (body.error) throw new Error(JSON.stringify(body.error));
  return body.result;
}
const call = (env: Env, rc: any, name: string, args: any, _meta?: any) => rpc(env, rc, "tools/call", { name, arguments: args, ...(_meta ? { _meta } : {}) });
const parse = (r: any) => JSON.parse(r.content[0].text);

beforeEach(() => {
  _resetSdnCache();
  _resetTickerCache();
});

describe("discovery", () => {
  it("lists the seven tools with prices in descriptions", async () => {
    const env = makeEnv();
    const r = await rpc(env, { clientIp: "c1", fetchImpl: mockFetch().impl }, "tools/list");
    const names = r.tools.map((t: any) => t.name).sort();
    expect(names).toEqual(["counterparty_brief", "financial_snapshot", "lei_lookup", "resolve_company", "screen_sanctions", "screen_sanctions_batch", "sec_filings"]);
    expect(r.tools.find((t: any) => t.name === "counterparty_brief").description).toContain("$0.15");
  });

  it("free tool works without payment", async () => {
    const env = makeEnv();
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl }, "resolve_company", { query: "AAPL" });
    expect(r.isError).toBeFalsy();
    expect(parse(r).candidates[0]).toMatchObject({ cik: "0000320193", ticker: "AAPL" });
  });
});

describe("x402 paywall", () => {
  it("returns x402 PaymentRequired for an unpaid call", async () => {
    const env = makeEnv();
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl }, "screen_sanctions", { name: "Rosneft" });
    expect(r.isError).toBe(true);
    expect(r.structuredContent.x402Version).toBe(2);
    expect(r.structuredContent.accepts[0]).toMatchObject({ scheme: "exact", amount: "20000", network: "eip155:84532" });
    expect(parse(r)).toEqual(r.structuredContent);
  });

  it("free trial allows N calls per day then requires payment", async () => {
    const env = makeEnv({ FREE_TRIAL_CALLS_PER_DAY: "1" });
    const rc = { clientIp: "c1", fetchImpl: mockFetch().impl };
    const first = await call(env, rc, "screen_sanctions", { name: "Rosneft Oil" });
    expect(first.isError).toBeFalsy();
    expect(first._meta["trial/remaining-today"]).toBe(0);
    const second = await call(env, rc, "screen_sanctions", { name: "Rosneft Oil" });
    expect(second.isError).toBe(true);
    expect(second.structuredContent.accepts).toBeDefined();
  });

  it("declares x402 bazaar discovery metadata for the MCP tool", async () => {
    const env = makeEnv();
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl }, "sec_filings", { cik: "320193" });
    const pr = r.structuredContent;
    expect(pr.resource.url).toMatch(/\/mcp$/);
    const input = pr.extensions.bazaar.info.input;
    expect(input).toMatchObject({ type: "mcp", toolName: "sec_filings", transport: "streamable-http", example: { cik: "320193" } });
    expect(input.inputSchema.type).toBe("object");
    expect(input.inputSchema.required).toEqual(["cik"]);
    expect(input.description).not.toContain("Costs $");
    expect(pr.extensions.bazaar.schema.properties.input.required).toEqual(["type", "toolName", "inputSchema"]);
  });

  it("the discovery example call always gets a payment challenge, even with trial calls left", async () => {
    const env = makeEnv({ FREE_TRIAL_CALLS_PER_DAY: "5" });
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl }, "screen_sanctions", { name: "Rosneft" });
    expect(r.isError).toBe(true);
    expect(r.structuredContent.accepts[0].amount).toBe("20000");
  });

  it("payment challenge keeps the x402 JSON first and adds plain-language payment help", async () => {
    const env = makeEnv();
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl }, "counterparty_brief", { query: "SHKY" });
    expect(JSON.parse(r.content[0].text).accepts[0].amount).toBe("150000");
    expect(r.content[1].text).toContain("PAYMENT NEEDED: counterparty_brief costs $0.15");
    expect(r.content[1].text).toContain("@coinbase/payments-mcp");
  });

  it("offers Base, Polygon and Arbitrum USDC when extra networks are enabled", async () => {
    const env = makeEnv({ X402_EXTRA_NETWORKS: "eip155:137, eip155:42161, eip155:999" });
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl }, "sec_filings", { cik: "320193" });
    const nets = r.structuredContent.accepts.map((a: any) => a.network);
    expect(nets).toEqual(["eip155:84532", "eip155:137", "eip155:42161"]);
    const poly = r.structuredContent.accepts[1];
    expect(poly.asset).toBe("0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359");
    expect(poly.extra).toEqual({ name: "USD Coin", version: "2" });
    expect(poly.payTo).toBe(r.structuredContent.accepts[0].payTo);
    expect(poly.amount).toBe("20000");
  });

  it("settles a payment made on an extra network against that network's requirements", async () => {
    const env = makeEnv({ X402_EXTRA_NETWORKS: "eip155:137" });
    const { f, calls } = fakeFacilitator();
    const seen: string[] = [];
    const orig = (f as any).verify.bind(f);
    (f as any).verify = async (p: any, req: any) => { seen.push(`${req.network}|${req.asset}`); return orig(p, req); };
    const pay = makePayment("20000");
    pay.accepted = { ...pay.accepted, network: "eip155:137", asset: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", extra: { name: "USD Coin", version: "2" } };
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f }, "screen_sanctions", { name: "Rosneft Oil" }, { "x402/payment": pay });
    expect(r.isError).toBeFalsy();
    expect(seen).toEqual(["eip155:137|0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359"]);
    expect(calls.settle).toBe(1);
    expect(r._meta["x402/payment-response"].network).toBe("eip155:137");
  });

  it("rejects a payment on a network that is not enabled", async () => {
    const env = makeEnv();
    const { f, calls } = fakeFacilitator();
    const pay = makePayment("20000");
    pay.accepted = { ...pay.accepted, network: "eip155:137", asset: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359" };
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f }, "screen_sanctions", { name: "Rosneft Oil" }, { "x402/payment": pay });
    expect(r.isError).toBe(true);
    expect(r.structuredContent.error).toBe("network_mismatch");
    expect(calls.verify).toBe(0);
  });

  it("our own monitoring probes are served but not counted in usage stats", async () => {
    _pendingStats().clear();
    const env = makeEnv();
    const probe = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl, probe: true }, "screen_sanctions", { name: "Rosneft Oil" });
    expect(probe.isError).toBe(true);
    expect(_pendingStats().size).toBe(0);
    await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl }, "screen_sanctions", { name: "Rosneft Oil" });
    expect(_pendingStats().get("screen_sanctions|payment_required")).toBe(1);
    _pendingStats().clear();
  });

  it("premium tool is never trial-eligible", async () => {
    const env = makeEnv({ FREE_TRIAL_CALLS_PER_DAY: "5" });
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl }, "counterparty_brief", { query: "SHKY" });
    expect(r.isError).toBe(true);
    expect(r.structuredContent.accepts[0].amount).toBe("150000");
  });

  it("verifies, executes, settles, and returns the settlement receipt", async () => {
    const env = makeEnv();
    const { f, calls } = fakeFacilitator();
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f }, "screen_sanctions", { name: "Rosneft" }, { "x402/payment": makePayment("20000") });
    expect(r.isError).toBeFalsy();
    expect(calls).toMatchObject({ verify: 1, settle: 1 });
    expect(r._meta["x402/payment-response"]).toMatchObject({ success: true, network: "eip155:84532" });
    const body = parse(r);
    expect(body.potential_match).toBe(true);
    expect(body.hits[0].sdn_id).toBe("7140");
  });

  it("is idempotent: a retry with the same payment + args returns the cached result without charging again", async () => {
    const env = makeEnv();
    const { f, calls } = fakeFacilitator();
    const rc = { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f };
    const p = makePayment("20000");
    const a = await call(env, rc, "screen_sanctions", { name: "Rosneft" }, { "x402/payment": p });
    const b = await call(env, rc, "screen_sanctions", { name: "Rosneft" }, { "x402/payment": p });
    expect(b).toEqual(a);
    expect(calls.settle).toBe(1);
    expect(calls.verify).toBe(1);
  });

  it("rejects replay of a used payment on a different request", async () => {
    const env = makeEnv();
    const { f, calls } = fakeFacilitator();
    const rc = { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f };
    const p = makePayment("20000");
    await call(env, rc, "screen_sanctions", { name: "Rosneft" }, { "x402/payment": p });
    const r = await call(env, rc, "screen_sanctions", { name: "Someone Else" }, { "x402/payment": p });
    expect(r.isError).toBe(true);
    expect(r.structuredContent.error).toBe("payment_already_used");
    expect(calls.settle).toBe(1);
  });

  it("even if the ledger is lost, the on-chain nonce prevents double settlement and output is withheld", async () => {
    const env = makeEnv();
    const { f } = fakeFacilitator();
    const rc = { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f };
    const p = makePayment("20000");
    await call(env, rc, "screen_sanctions", { name: "Rosneft" }, { "x402/payment": p });
    for (const k of [...(env.LEDGER as unknown as MemoryKV).store.keys()]) if (k.startsWith("pay:")) (env.LEDGER as unknown as MemoryKV).store.delete(k);
    const r = await call(env, rc, "screen_sanctions", { name: "Rosneft" }, { "x402/payment": p });
    expect(r.isError).toBe(true);
    expect(r.structuredContent.error).toMatch(/Settlement failed/);
    expect(JSON.stringify(r)).not.toContain("ROSNEFT OIL");
  });

  it("rejects a payment signed for a cheaper tool before calling the facilitator", async () => {
    const env = makeEnv();
    const { f, calls } = fakeFacilitator();
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f }, "counterparty_brief", { query: "SHKY" }, { "x402/payment": makePayment("10000") });
    expect(r.structuredContent.error).toBe("amount_mismatch");
    expect(calls.verify).toBe(0);
  });

  it("rejects payments to a different wallet, expired, or with long validity windows", async () => {
    const env = makeEnv();
    const { f, calls } = fakeFacilitator();
    const rc = { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f };
    const now = Math.floor(Date.now() / 1000);
    const other = "0x000000000000000000000000000000000000dEaD";
    expect((await call(env, rc, "lei_lookup", { name: "X Co" }, { "x402/payment": makePayment("10000", { to: other }) })).structuredContent.error).toBe("payto_mismatch");
    expect((await call(env, rc, "lei_lookup", { name: "X Co" }, { "x402/payment": makePayment("10000", { validBefore: now - 1 }) })).structuredContent.error).toBe("authorization_expired");
    expect((await call(env, rc, "lei_lookup", { name: "X Co" }, { "x402/payment": makePayment("10000", { validBefore: now + 86400 }) })).structuredContent.error).toBe("authorization_window_too_long");
    expect((await call(env, rc, "lei_lookup", { name: "X Co" }, { "x402/payment": { junk: true } })).structuredContent.error).toBe("invalid_payment_payload");
    expect(calls.verify).toBe(0);
  });

  it("returns facilitator verification failures as PaymentRequired", async () => {
    const env = makeEnv();
    const { f, calls } = fakeFacilitator({ valid: false });
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f }, "screen_sanctions", { name: "Rosneft" }, { "x402/payment": makePayment("20000") });
    expect(r.structuredContent.error).toBe("invalid_exact_evm_payload_signature");
    expect(calls.settle).toBe(0);
  });

  it("does not settle (no charge) when the upstream data source fails", async () => {
    const env = makeEnv();
    const { f, calls } = fakeFacilitator();
    const fetchImpl = mockFetch({ "submissions/": () => new Response("busy", { status: 503 }) }).impl;
    const r = await call(env, { clientIp: "c1", fetchImpl, facilitator: f }, "sec_filings", { cik: "1111111" }, { "x402/payment": makePayment("20000") });
    expect(r.isError).toBe(true);
    expect(parse(r).error).toBe("upstream_unavailable");
    expect(calls.verify).toBe(1);
    expect(calls.settle).toBe(0);
    expect([...(env.LEDGER as unknown as MemoryKV).store.keys()].filter((k) => k.startsWith("pay:"))).toEqual([]);
  });

  it("enforces the per-payer daily spend cap", async () => {
    const env = makeEnv({ PAYER_DAILY_SPEND_CAP_USD: "0.03" });
    const { f } = fakeFacilitator();
    const rc = { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f };
    const a = await call(env, rc, "screen_sanctions", { name: "Rosneft" }, { "x402/payment": makePayment("20000", { nonce: "0x" + "01".repeat(32) }) });
    expect(a.isError).toBeFalsy();
    const b = await call(env, rc, "screen_sanctions", { name: "Rosneft" }, { "x402/payment": makePayment("20000", { nonce: "0x" + "02".repeat(32) }) });
    expect(parse(b).error).toBe("spend_cap_reached");
  });

  it("refuses paid calls when the receiving wallet is not configured", async () => {
    const env = makeEnv({ X402_PAY_TO: "" });
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl }, "screen_sanctions", { name: "x y" });
    expect(parse(r).error).toBe("server_misconfigured");
  });
});

describe("tool outputs", () => {
  it("counterparty_brief flags auditor change, late filing, former-name sanctions hit, and leverage", async () => {
    const env = makeEnv();
    const { f } = fakeFacilitator();
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f }, "counterparty_brief", { query: "SHKY" }, { "x402/payment": makePayment("150000") });
    expect(r.isError).toBeFalsy();
    const b = parse(r);
    const flags = b.risk_flags.map((x: any) => x.flag).join(" | ");
    expect(flags).toContain("8-K item 4.01");
    expect(flags).toContain("Late filing notice (NT 10-K)");
    expect(flags).toContain("potential_ofac_match");
    expect(flags).toContain("liabilities_exceed_assets");
    expect(flags).toContain("current_ratio_below_1");
    expect(b.risk_level).toBe("high");
    expect(b.financials.annual_metrics_usd.total_assets.value).toBe(500); // ignores the 10-Q point
  });

  it("does not flag a clean name", async () => {
    const env = makeEnv();
    const { f } = fakeFacilitator();
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f }, "screen_sanctions", { name: "Apple Inc." }, { "x402/payment": makePayment("20000") });
    expect(parse(r).potential_match).toBe(false);
  });
});

describe("lei_lookup argument aliases", () => {
  it("accepts a generic query (name) instead of failing with invalid_arguments", async () => {
    const env = makeEnv({ FREE_TRIAL_CALLS_PER_DAY: "5" });
    const fetchLog = mockFetch();
    const r = await call(env, { clientIp: "q1", fetchImpl: fetchLog.impl }, "lei_lookup", { query: "Apple Inc" });
    expect(r.isError).toBeFalsy();
    expect(fetchLog.calls.some((u) => u.includes("api.gleif.org") && u.includes("Apple"))).toBe(true);
  });
  it("routes a 20-character query to the LEI code lookup", async () => {
    const env = makeEnv({ FREE_TRIAL_CALLS_PER_DAY: "5" });
    const fetchLog = mockFetch();
    await call(env, { clientIp: "q2", fetchImpl: fetchLog.impl }, "lei_lookup", { query: "HWUPKR0MPOU8FGXBT394" });
    expect(fetchLog.calls.some((u) => u.includes("HWUPKR0MPOU8FGXBT394"))).toBe(true);
  });
  it("treats a malformed lei as a name instead of rejecting it", async () => {
    const env = makeEnv({ FREE_TRIAL_CALLS_PER_DAY: "5" });
    const fetchLog = mockFetch();
    const r = await call(env, { clientIp: "q3", fetchImpl: fetchLog.impl }, "lei_lookup", { lei: "Apple Inc" });
    expect(r.isError).toBeFalsy();
    expect(fetchLog.calls.some((u) => u.includes("api.gleif.org") && u.includes("Apple"))).toBe(true);
  });
  it("accepts company / legal_name as aliases of name", async () => {
    const env = makeEnv({ FREE_TRIAL_CALLS_PER_DAY: "5" });
    for (const [ip, args] of [["q4", { company: "Apple Inc" }], ["q5", { legal_name: "Apple Inc" }]] as const) {
      const fetchLog = mockFetch();
      const r = await call(env, { clientIp: ip, fetchImpl: fetchLog.impl }, "lei_lookup", args);
      expect(r.isError).toBeFalsy();
      expect(fetchLog.calls.some((u) => u.includes("api.gleif.org") && u.includes("Apple"))).toBe(true);
    }
  });
});
