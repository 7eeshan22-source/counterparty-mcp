/**
 * Deterministic offline stand-ins for everything outside the Worker: a virtual clock with a
 * timer queue, Workers KV (TTL + the documented 1-write-per-second-per-key limit), the x402
 * facilitator (on-chain nonce uniqueness), PayPal Orders v2, and the SEC / GLEIF upstreams.
 * No network: every fetch is answered here; anything unexpected throws.
 */
import { createHash } from "node:crypto";

// ---- seeded RNG -------------------------------------------------------------------------
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 0x9e3779b9;
  }
  next(): number {
    // mulberry32
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(n: number) {
    return Math.floor(this.next() * n);
  }
  chance(p: number) {
    return this.next() < p;
  }
  pick<T>(a: readonly T[]): T {
    return a[this.int(a.length)]!;
  }
  hex(bytes: number) {
    let s = "";
    for (let i = 0; i < bytes; i++) s += this.int(256).toString(16).padStart(2, "0");
    return s;
  }
}

// ---- virtual clock + timers ------------------------------------------------------------
export const clock = { now: 0 };
const realDateNow = Date.now;
export function installClock(startMs: number) {
  clock.now = startMs;
  Date.now = () => clock.now;
}
export function uninstallClock() {
  Date.now = realDateNow;
}

interface Timer {
  t: number;
  seq: number;
  fn: () => void;
}
const heap: Timer[] = [];
let seq = 0;
function less(a: Timer, b: Timer) {
  return a.t < b.t || (a.t === b.t && a.seq < b.seq);
}
function push(x: Timer) {
  heap.push(x);
  let i = heap.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (!less(heap[i]!, heap[p]!)) break;
    [heap[i], heap[p]] = [heap[p]!, heap[i]!];
    i = p;
  }
}
function pop(): Timer | undefined {
  if (!heap.length) return undefined;
  const top = heap[0]!;
  const last = heap.pop()!;
  if (heap.length) {
    heap[0] = last;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1,
        r = l + 1;
      let m = i;
      if (l < heap.length && less(heap[l]!, heap[m]!)) m = l;
      if (r < heap.length && less(heap[r]!, heap[m]!)) m = r;
      if (m === i) break;
      [heap[i], heap[m]] = [heap[m]!, heap[i]!];
      i = m;
    }
  }
  return top;
}
export function at(t: number, fn: () => void) {
  push({ t: Math.max(t, clock.now), seq: seq++, fn });
}
/** Virtual sleep: resolves when the driver advances the clock past it. */
export function sleep(ms: number): Promise<void> {
  return new Promise((r) => at(clock.now + Math.max(0, ms), r));
}
const tick = () => new Promise<void>((r) => setImmediate(r));
/** Runs every scheduled timer in time order, letting all microtasks settle between them. */
export async function drain(until = Infinity) {
  for (;;) {
    await tick();
    const top = heap[0];
    if (!top || top.t > until) break;
    pop();
    clock.now = top.t;
    top.fn();
  }
  if (until !== Infinity && clock.now < until) clock.now = until;
}

// ---- deterministic crypto --------------------------------------------------------------
export function installDeterministicCrypto(rng: Rng) {
  // SHA-256 synchronously (same digest as WebCrypto) so async resolution order is deterministic.
  const subtle = crypto.subtle as any;
  subtle.digest = async (_alg: unknown, data: ArrayBuffer | ArrayBufferView) => {
    const buf = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array((data as ArrayBufferView).buffer, (data as ArrayBufferView).byteOffset, (data as ArrayBufferView).byteLength);
    const d = createHash("sha256").update(buf).digest();
    return d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength);
  };
  (crypto as any).getRandomValues = <T extends ArrayBufferView>(a: T): T => {
    const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    for (let i = 0; i < u.length; i++) u[i] = rng.int(256);
    return a;
  };
}

// ---- Workers KV ------------------------------------------------------------------------
export class KvRateLimited extends Error {
  constructor(key: string) {
    super(`KV PUT failed: 429 Too Many Requests (${key.split(":")[0]})`);
  }
}
/**
 * Strongly consistent single-location KV (the most forgiving case: real KV is eventually
 * consistent across locations). Honors expirationTtl (min 60 s like real KV) and, when
 * `writeLimit` is on, Cloudflare's documented limit of one write per second per key.
 */
export class SimKV {
  store = new Map<string, { v: string; exp: number }>();
  lastWrite = new Map<string, number>();
  noTtlWrites = new Map<string, number>();
  rateLimited = 0;
  puts = 0;
  constructor(private opts: { writeLimit: boolean; latencyMs?: () => number }) {}
  private async lat() {
    const l = this.opts.latencyMs?.() ?? 0;
    if (l > 0) await sleep(l);
  }
  private alive(k: string) {
    const e = this.store.get(k);
    if (!e) return undefined;
    if (e.exp && e.exp <= clock.now) {
      this.store.delete(k);
      return undefined;
    }
    return e;
  }
  private write(k: string) {
    if (this.opts.writeLimit) {
      const last = this.lastWrite.get(k);
      if (last !== undefined && clock.now - last < 1000) {
        this.rateLimited++;
        throw new KvRateLimited(k);
      }
    }
    this.lastWrite.set(k, clock.now);
    this.puts++;
  }
  async get(key: string, type?: string | { type?: string }) {
    await this.lat();
    const e = this.alive(key);
    if (!e) return null;
    const t = typeof type === "string" ? type : type?.type;
    return t === "json" ? JSON.parse(e.v) : e.v;
  }
  async put(key: string, value: string, o?: { expirationTtl?: number; expiration?: number }) {
    await this.lat();
    if (typeof value !== "string") throw new TypeError("KV value must be a string in this app");
    if (o?.expirationTtl !== undefined && !(o.expirationTtl >= 60)) throw new Error("KV PUT failed: 400 Invalid expiration_ttl (min 60)");
    this.write(key);
    const exp = o?.expirationTtl ? clock.now + o.expirationTtl * 1000 : o?.expiration ? o.expiration * 1000 : 0;
    if (!exp) {
      const p = key.split(":")[0]!;
      this.noTtlWrites.set(p, (this.noTtlWrites.get(p) ?? 0) + 1);
    }
    this.store.set(key, { v: value, exp });
  }
  async delete(key: string) {
    await this.lat();
    this.write(key);
    this.store.delete(key);
  }
  /** Drops expired keys (real KV does this itself) and the write-rate bookkeeping older than 1 s. */
  purge() {
    for (const [k, e] of this.store) if (e.exp && e.exp <= clock.now) this.store.delete(k);
    for (const [k, t] of this.lastWrite) if (clock.now - t >= 1000) this.lastWrite.delete(k);
  }
  /** Live keys grouped by prefix, with the oldest remaining expiry headroom check. */
  census() {
    const out: Record<string, number> = {};
    for (const [k, e] of this.store) {
      if (e.exp && e.exp <= clock.now) continue;
      const p = k.split(":")[0]!;
      out[p] = (out[p] ?? 0) + 1;
    }
    return out;
  }
}

// ---- x402 facilitator ------------------------------------------------------------------
export interface FacConfig {
  verifyMs: () => number;
  settleMs: () => number;
  outage: () => boolean; // throw (network error)
  settleFail: () => boolean; // e.g. insufficient funds discovered at settlement
}
/** Emulates on-chain EIP-3009: a (payer, nonce) can be settled once; amounts are recorded. */
export class SimFacilitator {
  usedNonce = new Map<string, number>(); // (network|payer|nonce) -> settle time
  /** Settled transactions not yet seen in a response (the simulator removes them once delivered). */
  settled = new Map<string, { amount: bigint; network: string; payTo: string; payer: string }>();
  settledTotal = 0n;
  settledCount = 0;
  verifies = 0;
  settles = 0;
  txSeq = 0;
  constructor(private cfg: FacConfig, private forgedSigs: Set<string>) {}
  private key(p: any) {
    return `${p.accepted?.network}|${String(p.payload.authorization.from).toLowerCase()}|${String(p.payload.authorization.nonce).toLowerCase()}`;
  }
  /** Memory bound for long runs: an EIP-3009 authorization is only valid for minutes, so a nonce
   *  settled more than a day ago can never reach settlement again (precheck rejects it as expired). */
  forgetOlderThan(t: number) {
    for (const [k, at] of this.usedNonce) if (at < t) this.usedNonce.delete(k);
  }
  async verify(p: any, r: any) {
    this.verifies++;
    await sleep(this.cfg.verifyMs());
    if (this.cfg.outage()) throw new Error("facilitator unreachable");
    const a = p.payload.authorization;
    if (this.forgedSigs.has(p.payload.signature)) return { isValid: false, invalidReason: "invalid_exact_evm_payload_signature", payer: a.from };
    if (BigInt(a.value) !== BigInt(r.amount)) return { isValid: false, invalidReason: "invalid_exact_evm_payload_authorization_value", payer: a.from };
    if (String(a.to).toLowerCase() !== String(r.payTo).toLowerCase()) return { isValid: false, invalidReason: "invalid_exact_evm_payload_recipient_mismatch", payer: a.from };
    if (this.usedNonce.has(this.key(p))) return { isValid: false, invalidReason: "invalid_exact_evm_payload_authorization_nonce_used", payer: a.from };
    return { isValid: true, payer: a.from };
  }
  async settle(p: any, r: any) {
    this.settles++;
    await sleep(this.cfg.settleMs());
    if (this.cfg.outage()) throw new Error("facilitator unreachable");
    const k = this.key(p);
    if (this.forgedSigs.has(p.payload.signature)) return { success: false, errorReason: "invalid_signature", transaction: "", network: r.network };
    if (this.usedNonce.has(k)) return { success: false, errorReason: "nonce_already_used", transaction: "", network: r.network };
    if (this.cfg.settleFail()) return { success: false, errorReason: "insufficient_funds", transaction: "", network: r.network };
    this.usedNonce.set(k, clock.now);
    const tx = "0x" + (++this.txSeq).toString(16).padStart(64, "0");
    const amount = BigInt(p.payload.authorization.value);
    this.settled.set(tx, { amount, network: r.network, payTo: r.payTo, payer: p.payload.authorization.from.toLowerCase() });
    this.settledTotal += amount;
    this.settledCount++;
    return { success: true, transaction: tx, network: r.network, payer: p.payload.authorization.from };
  }
}

// ---- PayPal Orders v2 ------------------------------------------------------------------
export interface PayPalOrderState {
  id: string;
  value: string;
  approved: boolean;
  captured: "no" | "pending" | "completed" | "declined";
  captureId?: string;
  capturedMicros: number; // money actually taken (counted once)
  tamperValue?: string; // reported capture value differs (provider/currency anomaly)
  tamperCurrency?: string;
}
export interface PayPalConfig {
  latencyMs: () => number;
  pendingRate: () => boolean;
  declineRate: () => boolean;
  raceBothCompleted: () => boolean; // two simultaneous captures both answer COMPLETED
  error5xx: () => boolean;
}
export class SimPayPal {
  orders = new Map<string, PayPalOrderState>();
  capturesCalled = 0;
  constructor(private rng: Rng, private cfg: PayPalConfig) {}
  moneyTakenMicros() {
    let s = 0;
    for (const o of this.orders.values()) s += o.capturedMicros;
    return s;
  }
  private capJson(o: PayPalOrderState) {
    const status = o.captured === "completed" ? "COMPLETED" : o.captured === "pending" ? "PENDING" : "DECLINED";
    return {
      id: o.id,
      status: "COMPLETED",
      purchase_units: [{ payments: { captures: [{ id: o.captureId, status, amount: { currency_code: o.tamperCurrency ?? "USD", value: o.tamperValue ?? o.value } }] } }],
    };
  }
  fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    await sleep(this.cfg.latencyMs());
    if (!url.startsWith("https://api-m.sandbox.paypal.com") && !url.startsWith("https://api-m.paypal.com")) throw new Error(`unexpected network call: ${url}`);
    if (url.endsWith("/v1/oauth2/token")) return Response.json({ access_token: "tok", expires_in: 32400 });
    if (this.cfg.error5xx()) return Response.json({ name: "INTERNAL_SERVER_ERROR" }, { status: 500 });
    if (url.endsWith("/v2/checkout/orders") && method === "POST") {
      const body = JSON.parse(String(init?.body));
      const id = this.rng.hex(9).toUpperCase().slice(0, 17);
      this.orders.set(id, { id, value: body.purchase_units[0].amount.value, approved: false, captured: "no", capturedMicros: 0 });
      return Response.json({ id, status: "CREATED", links: [{ rel: "approve", href: `https://www.sandbox.paypal.com/checkoutnow?token=${id}` }] }, { status: 201 });
    }
    const m = /\/v2\/checkout\/orders\/([^/]+)(\/capture)?$/.exec(url);
    if (!m) return new Response("not found", { status: 404 });
    const o = this.orders.get(decodeURIComponent(m[1]!));
    if (!o) return Response.json({ name: "RESOURCE_NOT_FOUND", details: [{ issue: "INVALID_RESOURCE_ID" }] }, { status: 404 });
    if (m[2]) {
      this.capturesCalled++;
      if (!o.approved) return Response.json({ name: "UNPROCESSABLE_ENTITY", details: [{ issue: "ORDER_NOT_APPROVED" }] }, { status: 422 });
      if (o.captured === "no") {
        o.captureId = "CAP" + this.rng.hex(6).toUpperCase();
        if (this.cfg.declineRate()) {
          o.captured = "declined";
          return Response.json({ name: "UNPROCESSABLE_ENTITY", details: [{ issue: "INSTRUMENT_DECLINED" }] }, { status: 422 });
        }
        o.captured = this.cfg.pendingRate() ? "pending" : "completed";
        o.capturedMicros = Math.round(Number(o.value) * 1e6);
        (o as any).lastCaptureAt = Date.now();
        return Response.json(this.capJson(o), { status: 201 });
      }
      if (o.captured === "declined") return Response.json({ name: "UNPROCESSABLE_ENTITY", details: [{ issue: "INSTRUMENT_DECLINED" }] }, { status: 422 });
      // A capture that raced the first one can also come back COMPLETED (see test/credit-races).
      if (Date.now() - ((o as any).lastCaptureAt ?? 0) < 50 && this.cfg.raceBothCompleted()) return Response.json(this.capJson(o), { status: 201 });
      return Response.json({ name: "UNPROCESSABLE_ENTITY", details: [{ issue: "ORDER_ALREADY_CAPTURED" }] }, { status: 422 });
    }
    if (o.captured === "no") return Response.json({ id: o.id, status: o.approved ? "APPROVED" : "CREATED", purchase_units: [{}] });
    return Response.json(this.capJson(o));
  }) as typeof fetch;
  /** The buyer approves on PayPal's page; a pending capture may clear later. */
  approve(id: string) {
    const o = this.orders.get(id);
    if (o) o.approved = true;
  }
  clear(id: string) {
    const o = this.orders.get(id);
    if (o && o.captured === "pending") o.captured = "completed";
  }
}

// ---- upstream data APIs (SEC, GLEIF); OFAC is read from KV -------------------------------
export function upstreamFetch(rng: Rng, cfg: { failRate: () => boolean; latencyMs: () => number; garbage: () => boolean }) {
  const tickers: Record<string, { cik_str: number; ticker: string; title: string }> = {};
  const names = ["Apple Inc.", "Tesla, Inc.", "Shaky Widgets Corp", "Rosneft Oil Company", "Müller Gmbh", "東京電力ホールディングス", "Acme Holdings Group", "Zeta & Sons LLC"];
  names.forEach((n, i) => (tickers[String(i)] = { cik_str: 1000 + i, ticker: n.slice(0, 4).toUpperCase(), title: n }));
  const day = (d: number) => new Date(Date.now() - d * 86400e3).toISOString().slice(0, 10);
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    await sleep(cfg.latencyMs());
    if (cfg.failRate()) return new Response("upstream down", { status: rng.pick([429, 500, 502, 503]) });
    if (cfg.garbage()) return new Response("<html>not json</html>", { status: 200 });
    if (url.includes("company_tickers.json")) return Response.json(tickers);
    const cm = /CIK(\d{10})/.exec(url);
    if (url.includes("data.sec.gov/submissions/") && cm) {
      const cik = Number(cm[1]);
      if (cik < 1000 || cik >= 1000 + names.length) return new Response("nf", { status: 404 });
      return Response.json({
        cik: String(cik), name: names[cik - 1000], tickers: ["X"], exchanges: ["Nasdaq"], sic: "1", sicDescription: "x", stateOfIncorporation: "DE", fiscalYearEnd: "1231",
        formerNames: [{ name: "Rosneft Oil Company", from: "2001", to: "2005" }], addresses: { business: { city: "W", stateOrCountry: "DE" } },
        filings: { recent: { accessionNumber: ["0001-26-1", "0001-26-2"], filingDate: [day(20), day(400)], form: ["8-K", "10-K"], primaryDocument: ["a.htm", "b.htm"], items: ["4.01,9.01", ""] } },
      });
    }
    if (url.includes("companyfacts/") && cm) {
      return Response.json({ entityName: "x", facts: { "us-gaap": { Assets: { units: { USD: [{ end: "2024-12-31", val: 500, fy: 2024, fp: "FY", form: "10-K", filed: "2025-03-01" }] } }, Liabilities: { units: { USD: [{ end: "2024-12-31", val: 800, fy: 2024, fp: "FY", form: "10-K", filed: "2025-03-01" }] } } } } });
    }
    if (url.includes("api.gleif.org")) {
      if (url.includes("/lei-records/") && !url.includes("filter")) {
        if (rng.chance(0.3)) return new Response("nf", { status: 404 });
        const lei = decodeURIComponent(url.split("/lei-records/")[1]!.split(/[/?]/)[0]!);
        return Response.json({ data: { id: lei, attributes: { lei, entity: { legalName: { name: "Acme" } }, registration: { status: rng.chance(0.2) ? "LAPSED" : "ISSUED" } } } });
      }
      return Response.json({ data: [] });
    }
    throw new Error(`unexpected network call: ${url}`);
  }) as typeof fetch;
}

/** Awaits a promise from outside the timer loop, advancing virtual time until it settles. */
export async function settle<T>(p: Promise<T>): Promise<T> {
  let done = false;
  const q = p.finally(() => {
    done = true;
  });
  q.catch(() => {});
  while (!done) await drain(clock.now + 1000);
  return q;
}
