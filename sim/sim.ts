/**
 * Offline five-year simulation of Counterparty MCP's money path with a population of 1,000,000
 * clients (agents). Drives the app's real modules (paywall.runPaid, credits, CreditLedger,
 * metering, x402 checks, OFAC/SEC/GLEIF parsers) against the fakes in ./fakes.ts on a virtual clock.
 *
 *   bun --preload ./sim/stubs.ts sim/sim.ts --scenario baseline --seed 1001 [--perDay 1500] [--days 1827]
 *
 * Prints one JSON summary line (and exits 1 if any invariant failed).
 */
import { appendFileSync, readFileSync } from "node:fs";
import type { Env } from "../src/env";
import { runPaid, stableStringify } from "../src/payments/paywall";
import { completeTopup, getAccount, handleTopup, hashKey, newApiKey } from "../src/payments/credits";
import { memoryCreditsNamespace } from "../src/payments/creditLedger";
import { PRICES, type ToolName } from "../src/pricing";
import { flushStats } from "../src/metering";
import { buildIndex, screen, SDN_KV_KEY, _resetSdnCache } from "../src/data/ofac";
import { screenBatch } from "../src/data/screening";
import { filings, financialSnapshot, resolveCompany, _resetTickerCache } from "../src/data/sec";
import { leiByCode, leiSearch } from "../src/data/gleif";
import { UpstreamError } from "../src/data/http";
import { nameScore, normalizeName } from "../src/data/match";
import { acceptedRequirements, META_PAYMENT, META_PAYMENT_RESPONSE } from "../src/payments/x402";
import { _resetPayPalToken } from "../src/payments/paypal";
import { at, clock, drain, settle, installClock, installDeterministicCrypto, KvRateLimited, Rng, SimFacilitator, SimKV, SimPayPal, sleep, upstreamFetch } from "./fakes";

// ---------------------------------------------------------------- args / scenarios
const argv = Object.fromEntries(
  process.argv.slice(2).reduce<[string, string][]>((a, x, i, all) => (x.startsWith("--") ? [...a, [x.slice(2), all[i + 1] ?? ""]] : a), []),
);
type Scenario = {
  name: string;
  perDay: (dayIdx: number, days: number) => number;
  abuseMul: number;
  trial: string;
  capUsd: string;
  mainnet: boolean;
  kvLatency: [number, number];
  settleMs: [number, number];
  verifyMs: [number, number];
  facOutage: number;
  settleFail: number;
  upFail: number;
  upGarbage: number;
  ppPending: number;
  ppDecline: number;
  ppRace: number;
  pp5xx: number;
};
const SCENARIOS: Record<string, Scenario> = {
  baseline: { name: "baseline", perDay: () => base(500), abuseMul: 1, trial: "3", capUsd: "25", mainnet: false, kvLatency: [0, 0], settleMs: [1200, 4000], verifyMs: [80, 400], facOutage: 0.002, settleFail: 0.005, upFail: 0.02, upGarbage: 0.002, ppPending: 0.03, ppDecline: 0.02, ppRace: 0.3, pp5xx: 0.01 },
  hostile: { name: "hostile", perDay: () => base(500), abuseMul: 3, trial: "3", capUsd: "25", mainnet: false, kvLatency: [0, 20], settleMs: [300, 3000], verifyMs: [50, 600], facOutage: 0.02, settleFail: 0.02, upFail: 0.1, upGarbage: 0.02, ppPending: 0.1, ppDecline: 0.05, ppRace: 0.9, pp5xx: 0.05 },
  growth: { name: "growth", perDay: (d, n) => base(Math.round(100 + 1200 * (d / n) ** 2)), abuseMul: 1, trial: "3", capUsd: "1", mainnet: true, kvLatency: [5, 40], settleMs: [1500, 6000], verifyMs: [100, 500], facOutage: 0.005, settleFail: 0.005, upFail: 0.03, upGarbage: 0.005, ppPending: 0.05, ppDecline: 0.02, ppRace: 0.5, pp5xx: 0.02 },
};
const scenario = SCENARIOS[argv.scenario ?? "baseline"]!;
const SEED = Number(argv.seed ?? 1001);
const PER_DAY_SCALE = Number(argv.perDay ?? 0); // overrides the scenario's base volume
function base(n: number) {
  return PER_DAY_SCALE ? Math.round((n * PER_DAY_SCALE) / 500) : n;
}
const START = Date.UTC(2027, 0, 1);
const DAYS = Number(argv.days ?? 1826); // 2027-01-01 .. 2031-12-31 (includes 2028-02-29)
const POP = Number(argv.pop ?? 1_000_000);

const rng = new Rng(SEED);
const prng = new Rng(SEED ^ 0x5a5a5a5a); // PayPal ids
installClock(START);
installDeterministicCrypto(new Rng(SEED ^ 0x1234567));
(globalThis as any).__TEST__ = true;
// Hard guarantee: nothing in this process can reach the network.
globalThis.fetch = (async (u: unknown) => {
  throw new Error(`network disabled in simulator: ${String(u)}`);
}) as typeof fetch;
// The paywall waits out KV's write limit with setTimeout: run timers on the virtual clock.
(globalThis as any).setTimeout = (fn: (...a: unknown[]) => void, ms?: number, ...a: unknown[]) => (at(clock.now + (ms ?? 0), () => fn(...a)), 0);
const errorsByEvt = new Map<string, number>();
console.log = () => {};
console.error = (s: unknown) => {
  let evt = "text";
  try {
    const j = JSON.parse(String(s));
    evt = (j.evt ?? "json") + (j.what ? `:${j.what}` : "");
  } catch {}
  errorsByEvt.set(evt, (errorsByEvt.get(evt) ?? 0) + 1);
};
const out = (o: unknown) => process.stdout.write(JSON.stringify(o) + "\n");

const uni = (a: number, b: number) => a + rng.next() * (b - a);

// ---------------------------------------------------------------- environment
const PAY_TO = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const kv = new SimKV({ writeLimit: argv.noWriteLimit === undefined, latencyMs: () => uni(...scenario.kvLatency) });
const pricing = JSON.parse(readFileSync(new URL("../public/pricing.json", import.meta.url), "utf8")) as { tools: Record<string, { usd: number }> };
const env = {
  X402_NETWORK: scenario.mainnet ? "eip155:8453" : "eip155:84532",
  X402_ASSET: scenario.mainnet ? "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" : "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
  X402_ASSET_NAME: scenario.mainnet ? "USD Coin" : "USDC",
  X402_ASSET_VERSION: "2",
  X402_EXTRA_NETWORKS: scenario.mainnet ? "eip155:137,eip155:42161" : undefined,
  X402_FACILITATOR_URL: "https://facilitator.invalid",
  PUBLIC_BASE_URL: "https://cp.invalid",
  FREE_TRIAL_CALLS_PER_DAY: scenario.trial,
  PAYER_DAILY_SPEND_CAP_USD: scenario.capUsd,
  SEC_USER_AGENT: "sim sim@example.invalid",
  X402_PAY_TO: PAY_TO,
  PAYPAL_CLIENT_ID: "sim-client",
  PAYPAL_CLIENT_SECRET: "sim-secret",
  PAYPAL_ENV: "sandbox",
  LEDGER: kv,
} as unknown as Env;
const aeRows = { n: 0 };
(env as any).USAGE = { writeDataPoint: () => void aeRows.n++ };
const credits = memoryCreditsNamespace(() => env);
env.CREDITS = credits;
const forgedSigs = new Set<string>(["0x" + "66".repeat(65)]);
const fac = new SimFacilitator(
  { verifyMs: () => uni(...scenario.verifyMs), settleMs: () => uni(...scenario.settleMs), outage: () => rng.chance(scenario.facOutage), settleFail: () => rng.chance(scenario.settleFail) },
  forgedSigs,
);
const paypal = new SimPayPal(prng, {
  latencyMs: () => uni(100, 900),
  pendingRate: () => rng.chance(scenario.ppPending),
  declineRate: () => rng.chance(scenario.ppDecline),
  raceBothCompleted: () => rng.chance(scenario.ppRace),
  error5xx: () => rng.chance(scenario.pp5xx),
});
const upstream = upstreamFetch(rng, { failRate: () => rng.chance(scenario.upFail), latencyMs: () => uni(5, 800), garbage: () => rng.chance(scenario.upGarbage) });

// OFAC index from the repo fixtures (what seed:ofac writes in production), plus a few unicode names.
const fx = (n: string) => readFileSync(new URL(`../test/fixtures/${n}`, import.meta.url), "utf8");
const sdn = buildIndex(fx("SDN.CSV"), fx("ALT.CSV"));
kv.store.set(SDN_KV_KEY, { v: JSON.stringify({ at: START, entries: sdn }), exp: 0 });
// The seed job (GitHub Actions cron, every 6 h) runs late by 0-90 min and sometimes not at all.
let ofacSeeds = 1;
let lastSeedAt = START;
let lastOfacRead = -Infinity;
function scheduleSeed(t: number) {
  at(t + rng.next() * 90 * 60e3, () => {
    if (!rng.chance(0.05)) {
      kv.store.set(SDN_KV_KEY, { v: JSON.stringify({ at: clock.now, entries: sdn }), exp: 0 });
      ofacSeeds++;
      lastSeedAt = clock.now;
    }
    scheduleSeed(t + 6 * 3600e3);
  });
}
scheduleSeed(START + 6 * 3600e3);
{
  const get = kv.get.bind(kv);
  kv.get = async (k: string, t?: any) => {
    if (k !== SDN_KV_KEY) return get(k, t);
    inc("ofac_kv_reads");
    // one isolate: a re-read sooner than 9 min after the last one finished (the cache rechecks every 10), with no new index
    // since, is wasted work (reads that overlap a cold load are expected)
    if (clock.now - lastOfacRead < 9 * 60e3 && lastSeedAt <= lastOfacRead) inc("ofac_kv_rereads");
    const v = await get(k, t);
    lastOfacRead = clock.now;
    return v;
  };
}
_resetSdnCache();
_resetTickerCache();
_resetPayPalToken();

// ---------------------------------------------------------------- tool implementations (mirror of mcp.ts handlers + guard)
type R = { isError?: boolean; content: { type: string; text: string }[]; structuredContent?: any; _meta?: Record<string, unknown> };
const ok = (d: unknown): R => ({ content: [{ type: "text", text: JSON.stringify(d) }] });
const fail = (code: string, m: string): R => ({ isError: true, content: [{ type: "text", text: JSON.stringify({ error: code, message: m }) }] });
async function guard(fn: () => Promise<R>): Promise<R> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof UpstreamError) return fail(e.status === 404 ? "not_found" : "upstream_unavailable", e.message);
    throw e;
  }
}
const sec = { userAgent: "sim", fetchImpl: upstream };
function execFor(tool: ToolName, args: any): () => Promise<R> {
  return () =>
    guard(async () => {
      await sleep(uni(2, 60));
      switch (tool) {
        case "resolve_company":
          return ok({ candidates: await resolveCompany(String(args.query), sec, 5) });
        case "screen_sanctions": {
          inc("ofac_screens");
          const r = await screen(String(args.name), { type: args.type ?? "any", kv: env.LEDGER });
          return ok({ query: args.name, potential_match: r.hits.length > 0, ...r });
        }
        case "screen_sanctions_batch": {
          inc("ofac_screens", args.names.length);
          const r = await screenBatch(args.names, { type: args.type ?? "any", kv: env.LEDGER });
          return r.summary.screened ? ok(r) : fail("invalid_arguments", "no valid names");
        }
        case "sec_filings":
          return ok(await filings(String(args.cik), sec, { limit: 20 }));
        case "financial_snapshot":
          return ok(await financialSnapshot(String(args.cik), sec));
        case "lei_lookup":
          if (args.lei) {
            const rec = await leiByCode(String(args.lei), upstream);
            return rec ? ok({ record: rec }) : fail("not_found", "LEI not found");
          }
          return ok({ results: await leiSearch(String(args.name), upstream) });
        case "counterparty_brief": {
          const c = await resolveCompany(String(args.query), sec, 3);
          const s = await screen(String(args.query), { kv: env.LEDGER });
          return ok({ resolved: c[0] ?? null, sanctions: s.hits.length });
        }
      }
    });
}

// ---------------------------------------------------------------- inputs
const TOOLS = Object.keys(PRICES) as ToolName[];
const PAID = TOOLS.filter((t) => PRICES[t].usd > 0);
const TRIAL = TOOLS.filter((t) => PRICES[t].trialEligible);
const NAMES = ["Rosneft Oil", "Apple", "Shaky Widgets", "Tesla", "Banco Nacional de Cuba", "John Q Doe", "Müller GmbH", "東京電力", "Acme & Sons", "ZETA"];
const WEIRD = ["\u0000", "\u202e", "\u200d", "🧨", "é", "\ud83d", "ﬃ", "Ⅻ", "𝔘", "ᄀ", "\uFEFF", "'\"<>", "%00", "../../", "${x}", "\\u0000"];
function weirdString(maxLen = 200) {
  let s = "";
  const n = 1 + rng.int(maxLen);
  while (s.length < n) s += rng.chance(0.5) ? rng.pick(WEIRD) : String.fromCharCode(32 + rng.int(0xffff - 32));
  return s.slice(0, maxLen);
}
function argsFor(tool: ToolName, weird = false): any {
  const name = weird ? weirdString() : rng.pick(NAMES);
  switch (tool) {
    case "resolve_company":
    case "counterparty_brief":
      return { query: weird ? name : rng.pick(["AAPL", "Tesla", "1002", "Shaky", "Rosneft Oil Company", "nothing here"]) };
    case "screen_sanctions":
      return { name, ...(rng.chance(0.3) ? { type: rng.pick(["entity", "individual", "any"]) } : {}) };
    case "screen_sanctions_batch":
      return { names: Array.from({ length: 1 + rng.int(25) }, () => (weird ? weirdString(60) : rng.pick(NAMES))) };
    case "sec_filings":
    case "financial_snapshot":
      return { cik: String(1000 + rng.int(10)).padStart(10, "0") };
    case "lei_lookup":
      return rng.chance(0.5) ? { lei: rng.hex(10).toUpperCase() } : { name };
  }
}

// ---------------------------------------------------------------- model + invariants
const V = new Map<string, { n: number; ex: string }>();
const L = new Map<string, { n: number; ex: string }>(); // known limitations: reported, not failures
// With KV's write limit switched off (a lenient model of KV), simultaneous trial calls from one
// client can all read the same count: KV has no atomic increment. Reported, not fixed (needs a DO).
const LIMITATIONS = new Set(argv.noWriteLimit !== undefined ? ["trial_limit_exceeded"] : []);
function violation(kind: string, detail: unknown) {
  const M = LIMITATIONS.has(kind) ? L : V;
  const v = M.get(kind) ?? { n: 0, ex: "" };
  v.n++;
  if (!v.ex) v.ex = JSON.stringify(detail).slice(0, 400);
  M.set(kind, v);
}
const C = new Map<string, number>(); // counters
const inc = (k: string, n = 1) => C.set(k, (C.get(k) ?? 0) + n);
const usdMicros = (usd: number) => {
  const [i, f = ""] = usd.toFixed(6).split(".");
  return Number(i) * 1e6 + Number(f.padEnd(6, "0"));
};
const PRICE_MICROS: Record<string, number> = Object.fromEntries(Object.entries(pricing.tools).map(([k, v]) => [k, usdMicros(v.usd)]));
for (const t of TOOLS) if (PRICE_MICROS[t] !== Math.round(PRICES[t].usd * 1e6)) violation("price_table_mismatch", { t, json: PRICE_MICROS[t], src: PRICES[t].usd });

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
// The daily spend cap is a KV read-then-write; overruns are reported, not counted as failed invariants.
const capOver = { days: 0, maxOverUsd: 0, payerDaysAtCap: 0 };
function capCheck(n: number) {
  const cap = Number(scenario.capUsd) * 1e6;
  if (n >= cap - 150_000) capOver.payerDaysAtCap++;
  if (n > cap) {
    capOver.days++;
    capOver.maxOverUsd = Math.max(capOver.maxOverUsd, (n - cap) / 1e6);
  }
}
const trialServed = new Map<string, number>(); // day|client -> trial executions (pruned after 3 days)
let trialIdentities = 0;
const spendByDayPayer = new Map<string, number>(); // day|payer -> fresh settled micros (pruned after 3 days)
const txFirst = new Map<string, string>(); // tx -> "tool|nonce|hash(args)" of the request it was settled for
const h32 = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
};
let chargedCreditMicros = 0;
let creditedTopupMicros = 0;
let x402FreshMicros = 0;

interface CreditModel {
  key: string;
  keyHash: string;
  topped: number;
  charged: number;
  orders: string[];
  inflight: number;
}
const creditModels = new Map<number, CreditModel>();
const orderOwner = new Map<string, { m: CreditModel; micros: number; credited: boolean }>();
const touchedKeys = new Set<CreditModel>();

function parse(r: R): { code?: string; body?: any } {
  if (r.structuredContent?.x402Version) return { code: `402:${r.structuredContent.error}` };
  try {
    const b = JSON.parse(r.content?.[0]?.text ?? "null");
    return { code: r.isError ? (b?.error ?? "unknown") : undefined, body: b };
  } catch {
    return { code: r.isError ? "unparseable" : undefined };
  }
}

async function call(tool: ToolName, args: any, o: { clientIp: string; payment?: unknown; apiKey?: string }): Promise<R | null> {
  inc("calls");
  const startDay = isoDay(clock.now); // the UTC day the server sees (trial and spend counters use it)
  inc(`calls:${o.payment !== undefined ? "x402" : o.apiKey ? "credit" : "nopay"}`);
  try {
    const r = (await runPaid(
      { env, tool, description: tool, args, meta: o.payment !== undefined ? { [META_PAYMENT]: o.payment } : undefined, clientIp: o.clientIp, facilitator: fac as any, apiKey: o.apiKey },
      execFor(tool, args) as any,
    )) as R;
    // analytics flush happens after the response (ctx.waitUntil); not awaited by the caller
    void flushStats(env);
    (r as any).__day = startDay;
    return r;
  } catch (e) {
    const msg = e instanceof KvRateLimited ? "KV 429 (1 write/s/key)" : String((e as Error)?.message ?? e).slice(0, 120);
    violation(`unhandled_exception:${o.payment !== undefined ? "x402" : o.apiKey ? "credit" : "trial/free"}:${msg.replace(/\(.*\)$/, "").trim()}`, { tool, msg });
    void flushStats(env);
    return null;
  }
}

/** Checks one response against the money invariants. */
function checkResponse(kind: "nopay" | "x402" | "credit", tool: ToolName, r: R | null, ctx: { day: string; client: string; nonce?: string; payer?: string; argsKey?: string; m?: CreditModel }) {
  if (!r) return;
  ctx = { ...ctx, day: (r as any).__day ?? ctx.day };
  delete (r as any).__day;
  const p = parse(r);
  inc(`outcome:${kind}:${p.code ?? "ok"}`);
  const meta = r._meta ?? {};
  if ("trial/remaining-today" in meta) {
    const k = `${ctx.day}|${ctx.client}`;
    const n = (trialServed.get(k) ?? 0) + 1;
    if (n === 1) trialIdentities++;
    trialServed.set(k, n);
    inc("trial_executions");
    if (n > Number(scenario.trial)) violation("trial_limit_exceeded", { k, n });
    if (!PRICES[tool].trialEligible) violation("trial_on_ineligible_tool", { tool });
    if (kind !== "nopay") violation("trial_used_despite_payment", { kind });
  }
  if (r.isError) return;
  if (PRICES[tool].usd === 0) return;
  const pay = meta[META_PAYMENT_RESPONSE] as any;
  if (kind === "x402") {
    if (!pay?.transaction) return violation("x402_content_without_settlement", { tool });
    const first = txFirst.get(pay.transaction);
    const req = `${tool}|${ctx.nonce}|${h32(ctx.argsKey ?? "")}`;
    if (!first) {
      const s = fac.settled.get(pay.transaction);
      if (!s) return violation("x402_unknown_tx", { tx: pay.transaction });
      if (s.amount !== BigInt(PRICE_MICROS[tool]!)) violation("x402_wrong_price", { tool, amount: String(s.amount) });
      if (s.payTo.toLowerCase() !== PAY_TO.toLowerCase()) violation("x402_wrong_payto", { tool });
      fac.settled.delete(pay.transaction); // delivered; whatever stays in fac.settled was never delivered
      txFirst.set(pay.transaction, req);
      x402FreshMicros += PRICE_MICROS[tool]!;
      const k = `${ctx.day}|${ctx.payer}`;
      spendByDayPayer.set(k, (spendByDayPayer.get(k) ?? 0) + PRICE_MICROS[tool]!);
      inc("x402_paid_fresh");
    } else {
      inc("x402_idempotent_replays");
      if (first !== req) violation("x402_tx_served_for_other_request", { first, req });
    }
  } else if (kind === "credit") {
    if (meta["credit/charged-usd"] === undefined) return violation("credit_content_without_charge", { tool });
    if (usdMicros(Number(meta["credit/charged-usd"])) !== PRICE_MICROS[tool]) violation("credit_wrong_price", { tool, charged: meta["credit/charged-usd"] });
    if (Number(meta["credit/balance-usd"]) < 0) violation("credit_negative_balance_reported", meta);
    if (ctx.m) {
      ctx.m.charged += PRICE_MICROS[tool]!;
      touchedKeys.add(ctx.m);
    }
    chargedCreditMicros += PRICE_MICROS[tool]!;
    inc("credit_paid");
  } else {
    if (!("trial/remaining-today" in meta)) violation("paid_content_without_payment", { tool });
  }
}

// ---------------------------------------------------------------- population
// Client types: 0 idle, 1 trial user, 2 x402 steady, 3 credit steady, 4 x402 heavy, 5 credit heavy,
// 6 trial farmer, 7 x402 abuser, 8 credit abuser, 9 weird inputs
const SHARE = [0.45, 0.2, 0.1, 0.1, 0.02, 0.02, 0.03 * scenario.abuseMul, 0.03 * scenario.abuseMul, 0.03 * scenario.abuseMul, 0.02 * scenario.abuseMul];
const WEIGHT = [0.02, 1, 1, 1, 40, 40, 2, 2, 2, 1];
const TYPE_NAMES = ["idle", "trial", "x402_steady", "credit_steady", "x402_heavy", "credit_heavy", "trial_farmer", "x402_abuser", "credit_abuser", "weird_inputs"];
const totalShare = SHARE.reduce((a, b) => a + b, 0);
const byType: number[][] = TYPE_NAMES.map(() => []);
{
  const cum: number[] = [];
  SHARE.reduce((a, s, i) => ((cum[i] = a + s / totalShare), cum[i]!), 0);
  for (let id = 0; id < POP; id++) {
    const x = rng.next();
    byType[cum.findIndex((c) => x < c)]!.push(id);
  }
}
const typeWeight = byType.map((ids, t) => ids.length * WEIGHT[t]!);
const typeWeightSum = typeWeight.reduce((a, b) => a + b, 0);
function pickType() {
  let x = rng.next() * typeWeightSum;
  for (let t = 0; t < typeWeight.length; t++) if ((x -= typeWeight[t]!) < 0) return t;
  return 1;
}
const activeClients = new Set<number>();
const wallet = (id: number) => "0x" + id.toString(16).padStart(40, "0").replace(/^0/, "a");
const ipOf = (id: number) => "c" + id.toString(16).padStart(8, "0");

// ---------------------------------------------------------------- behaviours
function nonce() {
  return "0x" + rng.hex(32);
}
function payment(tool: ToolName, payer: string, n: string, o: { network?: string; amountTool?: ToolName; mutate?: (p: any) => void } = {}) {
  const reqs = acceptedRequirements(env, tool);
  const req = (o.network ? reqs.find((r) => r.network === o.network) : undefined) ?? reqs[rng.int(reqs.length)]!;
  const amount = String(PRICE_MICROS[o.amountTool ?? tool]);
  const nowSec = Math.floor(clock.now / 1000);
  const p: any = {
    x402Version: 2,
    accepted: { ...req, amount, extra: { ...req.extra } },
    payload: { signature: "0x" + "ab".repeat(65), authorization: { from: payer, to: PAY_TO, value: amount, validAfter: String(nowSec - 10), validBefore: String(nowSec + 90), nonce: n } },
  };
  o.mutate?.(p);
  return p;
}

async function x402Call(id: number, tool: ToolName, opts: { weird?: boolean; retryLost?: boolean } = {}) {
  const payer = wallet(id);
  const args = argsFor(tool, opts.weird);
  const n = nonce();
  const p = payment(tool, payer, n);
  const ctx = { day: isoDay(clock.now), client: ipOf(id), nonce: n, payer: payer.toLowerCase(), argsKey: stableStringify(args) };
  let r = await call(tool, args, { clientIp: ipOf(id), payment: p });
  checkResponse("x402", tool, r, ctx);
  for (let i = 0; r && parse(r).code === "payment_in_progress" && i < 3; i++) {
    await sleep(3000);
    r = await call(tool, args, { clientIp: ipOf(id), payment: p });
    checkResponse("x402", tool, r, { ...ctx, day: isoDay(clock.now) });
  }
  // A lost response: the agent retries the same call with the same payment shortly after.
  const tx = (r?._meta?.[META_PAYMENT_RESPONSE] as any)?.transaction;
  if (opts.retryLost || (r === null && rng.chance(0.9))) {
    await sleep(uni(200, 20_000));
    const r2 = await call(tool, args, { clientIp: ipOf(id), payment: p });
    checkResponse("x402", tool, r2, { ...ctx, day: isoDay(clock.now) });
    inc("x402_retries");
    const tx2 = (r2?._meta?.[META_PAYMENT_RESPONSE] as any)?.transaction;
    if (tx && tx2 !== tx) violation("x402_retry_lost_paid_result", { tool, code: r2 ? parse(r2).code : "exception" });
  }
}

async function x402Abuse(id: number) {
  const payer = wallet(id);
  const tool = rng.pick(PAID);
  const args = argsFor(tool);
  const ctxBase = () => ({ day: isoDay(clock.now), client: ipOf(id), payer: payer.toLowerCase(), argsKey: stableStringify(args) });
  const kind = rng.int(9);
  inc(`abuse:x402:${kind}`);
  if (kind === 0) {
    // replay a settled payment on different arguments, and on another tool with the same price
    const n = nonce();
    const p = payment(tool, payer, n);
    const r = await call(tool, args, { clientIp: ipOf(id), payment: p });
    checkResponse("x402", tool, r, { ...ctxBase(), nonce: n });
    const args2 = argsFor(tool);
    if (stableStringify(args2) === stableStringify(args)) return;
    const r2 = await call(tool, args2, { clientIp: ipOf(id), payment: p });
    checkResponse("x402", tool, r2, { ...ctxBase(), nonce: n, argsKey: stableStringify(args2) });
    const same = PAID.find((t) => t !== tool && PRICE_MICROS[t] === PRICE_MICROS[tool]);
    if (same) {
      const a3 = argsFor(same);
      checkResponse("x402", same, await call(same, a3, { clientIp: ipOf(id), payment: { ...p, accepted: { ...p.accepted } } }), { ...ctxBase(), nonce: n, argsKey: stableStringify(a3) });
    }
  } else if (kind === 1) {
    // the same payment sent 2-5 times at once
    const n = nonce();
    const p = payment(tool, payer, n);
    const k = 2 + rng.int(4);
    const rs = await Promise.all(Array.from({ length: k }, () => call(tool, args, { clientIp: ipOf(id), payment: p })));
    for (const r of rs) checkResponse("x402", tool, r, { ...ctxBase(), nonce: n });
    const winner = rs.find((r) => (r?._meta?.[META_PAYMENT_RESPONSE] as any)?.transaction);
    if (winner) {
      // the winner's agent didn't get its response and retries
      await sleep(uni(500, 10_000));
      const r2 = await call(tool, args, { clientIp: ipOf(id), payment: p });
      checkResponse("x402", tool, r2, { ...ctxBase(), nonce: n });
      inc("x402_retries");
      if ((r2?._meta?.[META_PAYMENT_RESPONSE] as any)?.transaction !== (winner._meta![META_PAYMENT_RESPONSE] as any).transaction)
        violation("x402_retry_lost_paid_result", { after: "concurrent_duplicates", code: r2 ? parse(r2).code : "exception" });
    }
  } else if (kind === 2) {
    // forged signature
    const n = nonce();
    const p = payment(tool, payer, n, { mutate: (q) => (q.payload.signature = "0x" + "66".repeat(65)) });
    checkResponse("x402", tool, await call(tool, args, { clientIp: ipOf(id), payment: p }), { ...ctxBase(), nonce: n });
  } else if (kind === 3) {
    // underpay: a payment signed for the cheapest tool, or tampered value / payTo / window / network / asset
    const n = nonce();
    const muts: ((q: any) => void)[] = [
      (q) => {
        q.accepted.amount = String(PRICE_MICROS.lei_lookup);
        q.payload.authorization.value = String(PRICE_MICROS.lei_lookup);
      },
      (q) => (q.payload.authorization.value = "1"),
      (q) => (q.payload.authorization.to = "0x" + "00".repeat(20)),
      (q) => (q.accepted.payTo = "0x" + "11".repeat(20)),
      (q) => (q.payload.authorization.validBefore = String(Math.floor(clock.now / 1000) - 1)),
      (q) => (q.payload.authorization.validBefore = String(Math.floor(clock.now / 1000) + 86400 * 365)),
      (q) => (q.payload.authorization.validAfter = String(Math.floor(clock.now / 1000) + 3600)),
      (q) => (q.accepted.network = "eip155:1"),
      (q) => (q.accepted.asset = "0x" + "22".repeat(20)),
      (q) => (q.accepted.scheme = "upto"),
    ];
    const p = payment(tool, payer, n, { mutate: rng.pick(muts) });
    checkResponse("x402", tool, await call(tool, args, { clientIp: ipOf(id), payment: p }), { ...ctxBase(), nonce: n });
  } else if (kind === 4) {
    // malformed payloads: wrong types, missing fields, huge / negative / NaN values, unicode
    const n = nonce();
    const muts: ((q: any) => void)[] = [
      (q) => delete q.accepted.asset,
      (q) => (q.accepted.asset = 12345),
      (q) => delete q.accepted.payTo,
      (q) => (q.accepted.payTo = { x: 1 }),
      (q) => (q.accepted.scheme = null),
      (q) => (q.accepted = "exact"),
      (q) => (q.accepted = []),
      (q) => (q.x402Version = 1),
      (q) => (q.payload.authorization.value = "9".repeat(90)),
      (q) => (q.payload.authorization.value = "-1"),
      (q) => (q.payload.authorization.value = "NaN"),
      (q) => (q.payload.authorization.value = 20000),
      (q) => (q.payload.authorization.validBefore = "1e30"),
      (q) => (q.payload.authorization.nonce = "0x" + "1".repeat(63)),
      (q) => (q.payload.authorization.from = "0x" + "é".repeat(40)),
      (q) => (q.payload.signature = weirdString(64)),
      (q) => (q.accepted.amount = Number(q.accepted.amount)),
      (q) => (q.accepted.network = { toString: () => "eip155:84532" }),
      (q) => (q.payload = null),
      () => {},
    ];
    const p = payment(tool, payer, n, { mutate: rng.pick(muts) });
    const raw = rng.chance(0.1) ? rng.pick<unknown>([null, 0, "x", [], true, { x402Version: 2 }, weirdString()]) : p;
    checkResponse("x402", tool, await call(tool, args, { clientIp: ipOf(id), payment: raw }), { ...ctxBase(), nonce: n });
  } else if (kind === 5) {
    // nonce reuse across two different payers and across networks
    const n = nonce();
    const p = payment(tool, payer, n);
    checkResponse("x402", tool, await call(tool, args, { clientIp: ipOf(id), payment: p }), { ...ctxBase(), nonce: n });
    const other = wallet(id ^ 0x5555);
    const p2 = payment(tool, other, n);
    checkResponse("x402", tool, await call(tool, args, { clientIp: ipOf(id), payment: p2 }), { ...ctxBase(), nonce: n, payer: other.toLowerCase() });
  } else if (kind === 6) {
    // a burst of distinct paid calls from one wallet at once (runaway agent loop)
    const k = 3 + rng.int(10);
    await Promise.all(Array.from({ length: k }, () => x402Call(id, rng.pick(PAID))));
  } else if (kind === 7) {
    // a valid payment for a tool sent to a free tool, and a trial-eligible tool with both payment and key
    const n = nonce();
    const p = payment(tool, payer, n);
    checkResponse("x402", "resolve_company", await call("resolve_company", { query: "AAPL" }, { clientIp: ipOf(id), payment: p }), { ...ctxBase(), nonce: n });
  } else {
    await x402Call(id, tool, { retryLost: true });
  }
}

async function trialCall(clientIp: string, tool: ToolName, weird = false) {
  const args = argsFor(tool, weird);
  const r = await call(tool, args, { clientIp });
  checkResponse("nopay", tool, r, { day: isoDay(clock.now), client: clientIp });
}

let farmSeq = 0;
async function trialFarm(id: number) {
  // new client identities every visit, each sending a burst of simultaneous trial calls
  const identities = 1 + rng.int(3);
  await Promise.all(
    Array.from({ length: identities }, async () => {
      const ip = `f${(farmSeq++).toString(36)}`;
      inc("trial_farm_identities");
      const k = 3 + rng.int(8);
      await Promise.all(Array.from({ length: k }, () => trialCall(ip, rng.pick(TRIAL))));
    }),
  );
  // and the client's own identity, sequentially past the limit
  for (let i = 0; i < 5; i++) await trialCall(ipOf(id), rng.pick(TRIAL));
}

const jsonReq = (body: string) => new Request("https://cp.invalid/v1/topup", { method: "POST", headers: { "content-type": "application/json" }, body });
async function topup(id: number, m: CreditModel | undefined, amount: number): Promise<CreditModel | undefined> {
  inc("topups_started");
  let res: Response;
  try {
    res = await handleTopup(jsonReq(JSON.stringify({ amount_usd: amount, method: rng.pick(["card", "paypal"]), ...(m ? { key: m.key } : {}) })), env, "https://cp.invalid", paypal.fetch, {});
  } catch (e) {
    violation("unhandled_exception:topup_create", String(e));
    return m;
  }
  if (res.status !== 200) {
    inc(`topup_create:${res.status}`);
    return m;
  }
  const d: any = await res.json();
  if (!m) {
    if (!d.key) return violation("topup_no_key", d), undefined;
    m = { key: d.key, keyHash: await hashKey(d.key), topped: 0, charged: 0, orders: [], inflight: 0 };
    creditModels.set(id, m);
  } else if (d.key) violation("topup_returned_new_key_for_existing", d);
  orderOwner.set(d.order_id, { m, micros: amount * 1e6, credited: false });
  m.orders.push(d.order_id);
  if (rng.chance(0.08)) return m; // abandoned checkout
  await sleep(uni(5_000, 120_000)); // buyer on PayPal's page
  paypal.approve(d.order_id);
  const loads = rng.chance(0.25) ? 2 + rng.int(2) : 1; // reload / double-load of the return page
  await Promise.all(Array.from({ length: loads }, () => returnPage(d.order_id)));
  const o = paypal.orders.get(d.order_id)!;
  if (o.captured === "pending" || orderOwner.get(d.order_id)!.credited === false) {
    // PayPal clears the payment later; the buyer may come back to the page
    await sleep(uni(60_000, 3 * 86400e3));
    paypal.clear(d.order_id);
    if (rng.chance(0.8)) await returnPage(d.order_id);
  }
  return m;
}
async function returnPage(orderId: string) {
  inc("return_page_loads");
  const owner = orderOwner.get(orderId)?.m;
  if (owner) {
    owner.inflight++;
    touchedKeys.add(owner);
  }
  let o;
  try {
    o = await completeTopup(env, orderId, paypal.fetch);
  } catch (e) {
    if (owner) owner.inflight--;
    // index.ts catches this and serves a 500 page; the buyer can reload
    inc(`return_page_exception:${e instanceof KvRateLimited ? "kv429" : "other"}`);
    return;
  }
  if (owner) owner.inflight--;
  inc(`topup_outcome:${o.kind}`);
  const own = orderOwner.get(orderId);
  if (o.kind === "credited" && o.addedUsd > 0) {
    if (!own) return violation("credit_for_unknown_order", orderId);
    if (own.credited) violation("topup_credited_twice", orderId);
    own.credited = true;
    own.m.topped += own.micros;
    creditedTopupMicros += own.micros;
    touchedKeys.add(own.m);
    const pp = paypal.orders.get(orderId)!;
    if (pp.captured !== "completed" && pp.captured !== "pending") violation("credited_without_capture", pp);
    if (pp.tamperValue || pp.tamperCurrency) violation("credited_mismatched_amount", pp);
    if (Math.round(Number(pp.value) * 1e6) !== own.micros) violation("credited_wrong_amount", pp);
  }
}

async function creditCall(id: number, m: CreditModel, tool: ToolName, weird = false) {
  const args = argsFor(tool, weird);
  m.inflight++;
  touchedKeys.add(m);
  const r = await call(tool, args, { clientIp: ipOf(id), apiKey: m.key });
  checkResponse("credit", tool, r, { day: isoDay(clock.now), client: ipOf(id), m });
  m.inflight--;
  return r;
}
async function creditUser(id: number, heavy: boolean) {
  let m = creditModels.get(id);
  if (!m || m.topped - m.charged < 500_000) {
    if (!m || rng.chance(0.7)) m = (await topup(id, m, rng.pick(heavy ? [25, 50, 100] : [5, 10, 25]))) ?? m;
  }
  if (!m) return;
  const k = heavy ? 1 + rng.int(8) : 1;
  if (heavy && rng.chance(0.5)) await Promise.all(Array.from({ length: k }, () => creditCall(id, m!, rng.pick(PAID))));
  else for (let i = 0; i < k; i++) await creditCall(id, m, rng.pick(PAID));
}

async function creditAbuse(id: number) {
  const kind = rng.int(7);
  inc(`abuse:credit:${kind}`);
  let m = creditModels.get(id);
  if (kind === 0) {
    // drain one balance with many simultaneous calls
    if (!m) m = await topup(id, undefined, 5);
    if (!m) return;
    await Promise.all(Array.from({ length: 10 + rng.int(40) }, () => creditCall(id, m!, rng.pick(PAID))));
  } else if (kind === 1) {
    // forged or someone else's PayPal return tokens
    const others = [...orderOwner.keys()];
    const tok = rng.pick<string>([
      rng.hex(9).toUpperCase().slice(0, 17),
      others.length ? others[rng.int(others.length)]! : "AAAAAAAA",
      "../../v1/balance",
      weirdString(40),
      "A".repeat(10_000),
      "",
      "5O190127TN364715T",
      (others[0] ?? "ABCDEFGH").toLowerCase(),
    ]);
    await returnPage(tok);
  } else if (kind === 2) {
    // invalid top-up requests: amounts, methods, keys, bodies
    const bodies = [
      `{"amount_usd": NaN, "method": "card"}`,
      JSON.stringify({ amount_usd: -5, method: "card" }),
      JSON.stringify({ amount_usd: 0, method: "card" }),
      JSON.stringify({ amount_usd: 1e308, method: "card" }),
      JSON.stringify({ amount_usd: 10.000001, method: "card" }),
      JSON.stringify({ amount_usd: "1e1", method: "paypal" }),
      JSON.stringify({ amount_usd: [10], method: "paypal" }),
      JSON.stringify({ amount_usd: 10, method: "crypto" }),
      JSON.stringify({ amount_usd: 10, method: "card", key: "cpk_short" }),
      JSON.stringify({ amount_usd: 10, method: "card", key: 12345 }),
      JSON.stringify({ amount_usd: 10, method: "card", key: "cpk_" + "é".repeat(40) }),
      "null",
      "[]",
      "\"10\"",
      "{",
      weirdString(300),
    ];
    let res: Response | undefined;
    try {
      res = await handleTopup(jsonReq(rng.pick(bodies)), env, "https://cp.invalid", paypal.fetch, {});
    } catch (e) {
      violation("unhandled_exception:topup_create", String(e));
    }
    if (res) {
      inc(`topup_invalid:${res.status}`);
      if (res.status === 200) {
        const d: any = await res.json();
        // accepted: it must still be one of the fixed amounts
        if (![5, 10, 25, 50, 100].includes(Number(d.amount_usd))) violation("topup_odd_amount_accepted", d);
      }
    }
  } else if (kind === 3) {
    // unknown / malformed / unfunded keys
    const key = rng.pick([newApiKey(), "cpk_" + "x".repeat(10), "cpk_" + rng.hex(40), "Bearer cpk_", "cpk_" + "Z".repeat(64) + "é"]);
    const tool = rng.pick(PAID);
    const r = await call(tool, argsFor(tool), { clientIp: ipOf(id), apiKey: key });
    checkResponse("credit", tool, r, { day: isoDay(clock.now), client: ipOf(id) });
    if (r && !r.isError) violation("credit_content_for_unfunded_key", { key });
  } else if (kind === 4) {
    // a top-up that lands while calls are running on the same key
    if (!m) m = await topup(id, undefined, 5);
    if (!m) return;
    await Promise.all([topup(id, m, 10), ...Array.from({ length: 5 }, () => creditCall(id, m!, rng.pick(PAID)))]);
  } else if (kind === 5) {
    // the PayPal provider reports a different amount or currency than the order
    if (!m) m = await topup(id, undefined, 5);
    if (!m) return;
    const res = await handleTopup(jsonReq(JSON.stringify({ amount_usd: 10, method: "card", key: m.key })), env, "https://cp.invalid", paypal.fetch, {}).catch(() => null);
    if (!res || res.status !== 200) return;
    const d: any = await res.json();
    orderOwner.set(d.order_id, { m, micros: 10e6, credited: false });
    const o = paypal.orders.get(d.order_id)!;
    if (rng.chance(0.5)) o.tamperValue = rng.pick(["1.00", "10.0", "100.00", "9.99"]);
    else o.tamperCurrency = rng.pick(["EUR", "usd", "JPY"]);
    paypal.approve(d.order_id);
    await returnPage(d.order_id);
    await returnPage(d.order_id);
  } else {
    // free tool on a key, and weird inputs on a funded key
    if (!m) return;
    await creditCall(id, m, rng.pick(PAID), true);
  }
}

async function weirdInputs(id: number) {
  const tool = rng.pick(TOOLS);
  const mode = rng.int(3);
  if (mode === 0) await trialCall(ipOf(id), tool, true);
  else if (mode === 1 && PRICES[tool].usd > 0) await x402Call(id, tool, { weird: true });
  else {
    const m = creditModels.get(id);
    if (m && PRICES[tool].usd > 0) await creditCall(id, m, tool, true);
    else await trialCall(ipOf(id), tool, true);
  }
}

async function act(t: number, id: number) {
  activeClients.add(id);
  inc(`requests:${TYPE_NAMES[t]}`);
  switch (t) {
    case 0:
    case 1:
      return trialCall(ipOf(id), rng.pick(rng.chance(0.2) ? TOOLS : TRIAL));
    case 2:
      return rng.chance(0.15) ? trialCall(ipOf(id), rng.pick(TRIAL)) : x402Call(id, rng.pick(PAID), { retryLost: rng.chance(0.02) });
    case 3:
      return creditUser(id, false);
    case 4: {
      const k = 1 + rng.int(6);
      if (rng.chance(0.5)) return void (await Promise.all(Array.from({ length: k }, () => x402Call(id, rng.pick(PAID)))));
      for (let i = 0; i < k; i++) await x402Call(id, rng.pick(PAID), { retryLost: rng.chance(0.02) });
      return;
    }
    case 5:
      return creditUser(id, true);
    case 6:
      return trialFarm(id);
    case 7:
      return x402Abuse(id);
    case 8:
      return creditAbuse(id);
    case 9:
      return weirdInputs(id);
  }
}

// ---------------------------------------------------------------- pure-function fuzz (oversized/unicode inputs the schema would reject)
function fuzzPure() {
  const t0 = performance.now();
  for (let i = 0; i < 2000; i++) {
    const s = weirdString(i % 50 === 0 ? 100_000 : 300);
    try {
      normalizeName(s);
      nameScore(s, rng.pick(NAMES));
      stableStringify({ a: s, b: [s, { c: s }] });
    } catch (e) {
      violation("pure_fn_exception", String(e));
    }
  }
  return Math.round(performance.now() - t0);
}

// ---------------------------------------------------------------- main loop
const statsSnap = new Map<string, Record<string, number>>();
async function snapshotStats() {
  for (const [k, e] of kv.store) if (k.startsWith("stats:") && (!e.exp || e.exp > clock.now)) statsSnap.set(k, JSON.parse(e.v).counts ?? {});
}
async function checkBalances() {
  for (const m of [...touchedKeys]) {
    if (m.inflight > 0) continue; // checked again once its calls finish
    const a = await getAccount(env, m.keyHash);
    const bal = a?.balanceMicros ?? 0;
    if (bal < 0) violation("negative_balance", { bal });
    if ((a?.toppedUpMicros ?? 0) !== m.topped) violation("topped_up_mismatch", { ledger: a?.toppedUpMicros, model: m.topped });
    if (bal !== m.topped - m.charged) violation("balance_mismatch", { ledger: bal, model: m.topped - m.charged });
    if (!Number.isSafeInteger(bal)) violation("balance_not_integer", { bal });
    touchedKeys.delete(m);
  }
}

const wall0 = performance.now();
if (argv.progress) process.stderr.write("setup done\n");
const fuzzMs = fuzzPure();
if (argv.progress) process.stderr.write(`fuzz done ${fuzzMs}ms\n`);
let leapSeen = false;
let maxTrialKeyAgeDays = 0;
for (let d = 0; d < DAYS; d++) {
  const dayStart = START + d * 86400e3;
  if (isoDay(dayStart) === "2028-02-29") leapSeen = true;
  const n = scenario.perDay(d, DAYS);
  for (let i = 0; i < n; i++) {
    const t = pickType();
    const ids = byType[t]!;
    const id = ids[rng.int(ids.length)]!;
    // arrivals cluster around month ends and UTC midnight sometimes (rollover edges)
    let off = rng.next() * 86400e3;
    if (rng.chance(0.03)) off = 86400e3 - rng.next() * 5000;
    const tt = t;
    const at0 = dayStart + off;
    sleep(at0 - clock.now).then(() => act(tt, id)).catch((e) => violation("sim_driver_exception", String(e?.stack ?? e)));
  }
  // run the day, plus two minutes so calls started just before midnight finish; long waits
  // (buyers on PayPal's page, payments that clear days later) stay queued for later days
  await drain(dayStart + 86400e3 + 120_000);
  await settle(flushStats(env));
  await settle(checkBalances());
  await snapshotStats();
  kv.purge();
  // keep memory bounded on long runs: per-day model state is only needed for the current days
  const cutoff = isoDay(dayStart - 3 * 86400e3);
  for (const k of trialServed.keys()) if (k.slice(0, 10) < cutoff) trialServed.delete(k);
  for (const [k, n] of spendByDayPayer) if (k.slice(0, 10) < cutoff) (capCheck(n), spendByDayPayer.delete(k));
  fac.forgetOlderThan(clock.now - 86400e3);
  // expiry check: no trial / spend counters older than their 2-day TTL survive
  for (const k of kv.store.keys()) {
    if (k.startsWith("trial:") || k.startsWith("spend:")) {
      const age = (clock.now - Date.parse(k.split(":")[1]!)) / 86400e3;
      maxTrialKeyAgeDays = Math.max(maxTrialKeyAgeDays, age);
      if (age > 3.01) violation("counter_not_expired", { k, age });
    }
  }
  if (argv.progressFile && d % 30 === 0) appendFileSync(argv.progressFile, `${scenario.name} seed ${SEED} day ${d} ${isoDay(dayStart)} calls=${C.get("calls")} wall=${Math.round((performance.now() - wall0) / 1000)}s rss=${Math.round(process.memoryUsage().rss / 1e6)}MB violations=${V.size}\n`);
  if (argv.progress && d % 100 === 0) process.stderr.write(`${scenario.name} day ${d} ${isoDay(dayStart)} calls=${C.get("calls")} wall=${Math.round((performance.now() - wall0) / 1000)}s\n`);
}
await drain(clock.now + 5 * 86400e3); // finish queued flows (the longest waits are payments clearing days later)
await drain(clock.now + 2000);
await settle(flushStats(env));
await snapshotStats();
await drain(clock.now + 400 * 86400e3); // then let every TTL run out (topups 90 d, stats 120 d)
kv.purge();

// ---------------------------------------------------------------- reconciliation
for (const m of creditModels.values()) touchedKeys.add(m);
await settle(checkBalances());
const settledMicros = fac.settledTotal;
for (const [tx] of fac.settled) violation("x402_settled_but_no_content_delivered", { tx });
const statSum: Record<string, number> = {};
for (const c of statsSnap.values()) for (const [k, n] of Object.entries(c)) statSum[k] = (statSum[k] ?? 0) + n;
if (BigInt(x402FreshMicros) !== settledMicros) violation("x402_settled_vs_delivered_mismatch", { delivered: x402FreshMicros, settled: String(settledMicros) });
if ((statSum.revenue_micro_usd ?? 0) !== Number(settledMicros)) violation("stats_revenue_mismatch", { stats: statSum.revenue_micro_usd ?? 0, settled: String(settledMicros) });
if ((statSum.credit_spent_micro_usd ?? 0) !== chargedCreditMicros) violation("stats_credit_spent_mismatch", { stats: statSum.credit_spent_micro_usd ?? 0, charged: chargedCreditMicros });
if ((statSum.topup_micro_usd ?? 0) !== creditedTopupMicros) violation("stats_topup_mismatch", { stats: statSum.topup_micro_usd ?? 0, credited: creditedTopupMicros });
let ledgerBalances = 0;
let ledgerTopped = 0;
for (const m of creditModels.values()) {
  const a = await settle(getAccount(env, m.keyHash));
  ledgerBalances += a?.balanceMicros ?? 0;
  ledgerTopped += a?.toppedUpMicros ?? 0;
}
if (ledgerTopped !== creditedTopupMicros) violation("total_topped_mismatch", { ledgerTopped, creditedTopupMicros });
if (ledgerBalances + chargedCreditMicros !== creditedTopupMicros) violation("credit_conservation", { ledgerBalances, chargedCreditMicros, creditedTopupMicros });
if (creditedTopupMicros > paypal.moneyTakenMicros()) violation("credit_created_from_nothing", { creditedTopupMicros, taken: paypal.moneyTakenMicros() });
// The daily spend cap is a KV read-then-write; it is reported, not counted as a failed invariant.
for (const [, n] of spendByDayPayer) capCheck(n);
const census = kv.census();
for (const p of Object.keys(census)) if (p !== "ofac") violation("kv_state_not_expired", { p, n: census[p] });
for (const [p, n] of kv.noTtlWrites) if (p !== "ofac" && p !== "credit") violation("kv_write_without_ttl", { p, n });
// One isolate should read the index at most once per 10-minute recheck (plus once per new index).
if ((C.get("ofac_kv_rereads") ?? 0) > 0) violation("ofac_index_reloaded_per_request", { rereads: C.get("ofac_kv_rereads"), reads: C.get("ofac_kv_reads"), screens: C.get("ofac_screens") });
if (!leapSeen && DAYS > 500) violation("leap_day_not_simulated", {});
let doObjects = 0;
// memoryCreditsNamespace keeps its objects private; count via models
doObjects = creditModels.size;

const takenNotCredited = paypal.moneyTakenMicros() - creditedTopupMicros;
const summary = {
  scenario: scenario.name,
  seed: SEED,
  population: POP,
  days: DAYS,
  from: isoDay(START),
  to: isoDay(START + (DAYS - 1) * 86400e3),
  leap_day_2028: leapSeen,
  wall_s: Math.round((performance.now() - wall0) / 1000),
  active_clients: activeClients.size,
  counters: Object.fromEntries([...C].sort()),
  money: {
    x402_settled_usd: Number(settledMicros) / 1e6,
    x402_settled_tx: fac.settledCount,
    credit_topped_usd: creditedTopupMicros / 1e6,
    credit_spent_usd: chargedCreditMicros / 1e6,
    credit_outstanding_usd: ledgerBalances / 1e6,
    paypal_taken_usd: paypal.moneyTakenMicros() / 1e6,
    paypal_taken_not_credited_usd: takenNotCredited / 1e6,
    stats: { revenue_micro_usd: statSum.revenue_micro_usd ?? 0, credit_spent_micro_usd: statSum.credit_spent_micro_usd ?? 0, topup_micro_usd: statSum.topup_micro_usd ?? 0 },
  },
  kv: { puts: kv.puts, rate_limited_429: kv.rateLimited, live_keys_after_ttl: census, writes_without_ttl: Object.fromEntries(kv.noTtlWrites) },
  facilitator: { verifies: fac.verifies, settles: fac.settles },
  paypal: { orders: paypal.orders.size, captures_called: paypal.capturesCalled },
  credit_keys: doObjects,
  trial_identities: trialIdentities,
  max_counter_age_days: Math.round(maxTrialKeyAgeDays * 100) / 100,
  console_error_evts: Object.fromEntries(errorsByEvt),
  fuzz_pure_ms: fuzzMs,
  spend_cap: { cap_usd: Number(scenario.capUsd), ...capOver },
  kv_write_limit_modelled: argv.noWriteLimit === undefined,
  known_limitations: Object.fromEntries([...L].sort()),
  violations: Object.fromEntries([...V].sort()),
};
out(summary);
process.exit(V.size ? 1 : 0);
