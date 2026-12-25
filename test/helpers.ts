import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Env } from "../src/env";
import { buildIndex, SDN_KV_KEY } from "../src/data/ofac";
import { memoryCreditsNamespace } from "../src/payments/creditLedger";
import type { FacilitatorClient, PaymentPayload, PaymentRequirements } from "../src/payments/x402";

(globalThis as any).__TEST__ = true;

export class MemoryKV {
  store = new Map<string, string>();
  async get(key: string, type?: string) {
    const v = this.store.get(key);
    if (v === undefined) return null;
    return type === "json" ? JSON.parse(v) : v;
  }
  async put(key: string, value: string) {
    this.store.set(key, value);
  }
  async delete(key: string) {
    this.store.delete(key);
  }
}

export const fakeCredits = memoryCreditsNamespace;

export const PAY_TO = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
export const PAYER = "0x857b06519E91e3A54538791bDbb0E22373e36b66";
export const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";

export function makeEnv(over: Partial<Env> = {}): Env {
  const env: Env = {
    X402_NETWORK: "eip155:84532",
    X402_ASSET: USDC,
    X402_ASSET_NAME: "USDC",
    X402_ASSET_VERSION: "2",
    X402_FACILITATOR_URL: "https://facilitator.test",
    PUBLIC_BASE_URL: "https://cp.test",
    FREE_TRIAL_CALLS_PER_DAY: "0",
    PAYER_DAILY_SPEND_CAP_USD: "25",
    SEC_USER_AGENT: "test test@example.com",
    X402_PAY_TO: PAY_TO,
    LEDGER: seededKV() as unknown as KVNamespace,
    CREDITS: undefined as unknown as DurableObjectNamespace,
    ...over,
  };
  if (!over.CREDITS) env.CREDITS = fakeCredits(() => env);
  return env;
}

export function makePayment(amount: string, opts: { nonce?: string; validBefore?: number; to?: string } = {}): PaymentPayload {
  const now = Math.floor(Date.now() / 1000);
  return {
    x402Version: 2,
    accepted: {
      scheme: "exact",
      network: "eip155:84532",
      amount,
      asset: USDC,
      payTo: opts.to ?? PAY_TO,
      maxTimeoutSeconds: 120,
      extra: { name: "USDC", version: "2" },
    },
    payload: {
      signature: "0x" + "ab".repeat(65),
      authorization: {
        from: PAYER,
        to: opts.to ?? PAY_TO,
        value: amount,
        validAfter: String(now - 10),
        validBefore: String(opts.validBefore ?? now + 90),
        nonce: opts.nonce ?? "0x" + "11".repeat(32),
      },
    },
  };
}

export function fakeFacilitator(o: { valid?: boolean; settleOk?: boolean } = {}) {
  const calls = { verify: 0, settle: 0, settledNonces: new Set<string>() };
  const f = {
    async verify(_p: PaymentPayload, _r: PaymentRequirements) {
      calls.verify++;
      return o.valid === false ? { isValid: false, invalidReason: "invalid_exact_evm_payload_signature", payer: PAYER } : { isValid: true, payer: PAYER };
    },
    async settle(p: PaymentPayload, r: PaymentRequirements) {
      calls.settle++;
      const n = p.payload.authorization.nonce;
      // Emulate on-chain nonce uniqueness.
      if (o.settleOk === false || calls.settledNonces.has(n)) return { success: false, errorReason: "nonce_already_used", transaction: "", network: r.network };
      calls.settledNonces.add(n);
      return { success: true, transaction: "0x" + "cd".repeat(32), network: r.network, payer: PAYER };
    },
  } as unknown as FacilitatorClient;
  return { f, calls };
}

export const fx = (n: string) => readFileSync(fileURLToPath(`${import.meta.url.replace(/helpers\.ts$/, "")}fixtures/${n}`), "utf8");

export const TICKERS = {
  "0": { cik_str: 320193, ticker: "AAPL", title: "Apple Inc." },
  "1": { cik_str: 1318605, ticker: "TSLA", title: "Tesla, Inc." },
  "2": { cik_str: 1111111, ticker: "SHKY", title: "Shaky Widgets Corp" },
};

export const SUBMISSIONS_SHAKY = {
  cik: "1111111",
  name: "Shaky Widgets Corp",
  tickers: ["SHKY"],
  exchanges: ["Nasdaq"],
  sic: "3990",
  sicDescription: "Miscellaneous Manufacturing Industries",
  stateOfIncorporation: "DE",
  fiscalYearEnd: "1231",
  formerNames: [{ name: "Rosneft Oil Company", from: "2001", to: "2005" }],
  addresses: { business: { city: "Wilmington", stateOrCountry: "DE" } },
  filings: {
    recent: {
      accessionNumber: ["0001111111-26-000010", "0001111111-26-000009", "0001111111-25-000001"],
      filingDate: [new Date(Date.now() - 20 * 86400e3).toISOString().slice(0, 10), new Date(Date.now() - 40 * 86400e3).toISOString().slice(0, 10), "2025-03-01"],
      form: ["8-K", "NT 10-K", "10-K"],
      primaryDocument: ["d8k.htm", "nt10k.htm", "d10k.htm"],
      items: ["4.01,9.01", "", ""],
    },
  },
};

export const FACTS_SHAKY = {
  entityName: "Shaky Widgets Corp",
  facts: {
    "us-gaap": {
      Revenues: { units: { USD: [{ end: "2024-12-31", val: 1000, fy: 2024, fp: "FY", form: "10-K", filed: "2025-03-01" }] } },
      NetIncomeLoss: { units: { USD: [{ end: "2024-12-31", val: -200, fy: 2024, fp: "FY", form: "10-K", filed: "2025-03-01" }] } },
      Assets: { units: { USD: [{ end: "2024-12-31", val: 500, fy: 2024, fp: "FY", form: "10-K", filed: "2025-03-01" }, { end: "2025-06-30", val: 9, fp: "Q2", form: "10-Q" }] } },
      Liabilities: { units: { USD: [{ end: "2024-12-31", val: 800, fy: 2024, fp: "FY", form: "10-K", filed: "2025-03-01" }] } },
      AssetsCurrent: { units: { USD: [{ end: "2024-12-31", val: 100, fy: 2024, fp: "FY", form: "10-K" }] } },
      LiabilitiesCurrent: { units: { USD: [{ end: "2024-12-31", val: 200, fy: 2024, fp: "FY", form: "10-K" }] } },
    },
  },
};

export function mockFetch(over: Record<string, () => Response> = {}) {
  const calls: string[] = [];
  const impl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    for (const [k, fn] of Object.entries(over)) if (url.includes(k)) return fn();
    if (url.endsWith("SDN.CSV")) return new Response(fx("SDN.CSV"));
    if (url.endsWith("ALT.CSV")) return new Response(fx("ALT.CSV"));
    if (url.includes("company_tickers.json")) return Response.json(TICKERS);
    if (url.includes("submissions/CIK0001111111")) return Response.json(SUBMISSIONS_SHAKY);
    if (url.includes("companyfacts/CIK0001111111")) return Response.json(FACTS_SHAKY);
    if (url.includes("api.gleif.org")) return Response.json({ data: [] });
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { impl, calls };
}

/** KV pre-loaded with the OFAC index built from fixtures (what `npm run seed:ofac` writes in production). */
export function seededKV() {
  const kv = new MemoryKV();
  kv.store.set(SDN_KV_KEY, JSON.stringify({ at: Date.now(), entries: buildIndex(fx("SDN.CSV"), fx("ALT.CSV")) }));
  return kv;
}
