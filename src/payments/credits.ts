/**
 * Prepaid credit for buyers without a crypto wallet: a card or PayPal top-up adds US dollars to
 * an access key, and each successful paid call takes its price from that key.
 *
 * Money only comes in. A top-up is a PayPal order that we capture; nothing here refunds, pays out
 * or sends money anywhere. Credit is an internal balance that can only be spent on tool calls.
 *
 * Storage:
 *   Balances live in the CreditLedger Durable Object, one per sha256(key) (the key itself is never
 *   stored). It applies changes one at a time and adds each PayPal order at most once.
 *   KV LEDGER keeps only topup:<paypal order> -> TopupRecord (7 days, 90 once credited), which maps
 *   a returning order to its key. Old KV balances (credit:<hash>) are copied into the ledger once.
 *
 * A call reserves its price before it runs and gets it back if it fails, so simultaneous calls
 * can never spend more than the balance.
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { Env } from "../env";
import { PRICES, type ToolName } from "../pricing";
import { countMicros, errCode, type UsageEvent } from "../metering";
import { sha256Hex } from "./paywall";
import { ledgerCall, type CreditAccount, type ReserveResult, type TopupResult } from "./creditLedger";
import { captureOrder, createOrder, PayPalError, paypalEnabled, type TopupMethod } from "./paypal";

export const KEY_PREFIX = "cpk_";
const KEY_RE = /^cpk_[A-Za-z0-9]{32,64}$/;
/** Top-up sizes in US dollars. The smallest keeps PayPal's fixed fee a small share of the payment. */
export const TOPUP_AMOUNTS_USD = [5, 10, 25, 50, 100] as const;
const TOPUP_TTL = 7 * 24 * 3600;
const TOPUP_TTL_DONE = 90 * 24 * 3600;

export type { CreditAccount };

interface TopupRecord {
  keyHash: string;
  hint: string;
  value: string; // "10.00"
  micros: number;
  method: TopupMethod;
  createdAt: number;
  status: "created" | "pending" | "credited" | "amount_mismatch" | "declined";
  captureId?: string;
}

export const keyHint = (key: string) => key.slice(-4);
export const hashKey = (key: string) => sha256Hex(`apikey:${key}`);
const usd = (micros: number) => Math.round(micros / 1e4) / 100;

export function newApiKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return KEY_PREFIX + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The buyer's access key, from "Authorization: Bearer cpk_..." or "x-api-key: cpk_...".
 * Other bearer tokens (for example an MCP client's own OAuth token) are ignored, not rejected.
 */
export function readApiKey(request: Request): string | undefined {
  const auth = request.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(auth.trim());
  const candidate = m?.[1]?.startsWith(KEY_PREFIX) ? m[1] : request.headers.get("x-api-key")?.trim();
  return candidate?.startsWith(KEY_PREFIX) ? candidate : undefined;
}

export async function getAccount(env: Env, keyHash: string): Promise<CreditAccount | null> {
  return ledgerCall<CreditAccount | null>(env, { op: "get", keyHash });
}

function creditError(code: string, message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: code, message }) }] };
}

const topupUrl = (env: Env) => `${(env.PUBLIC_BASE_URL ?? "").replace(/\/$/, "")}/#buy`;

/** Runs a paid tool on prepaid credit. The price is held before the call and returned if it fails. */
export async function runWithCredit(
  env: Env,
  tool: ToolName,
  apiKey: string,
  exec: () => Promise<CallToolResult>,
  meter: (env: Env, e: UsageEvent) => void,
): Promise<CallToolResult> {
  const priceMicros = Math.round(PRICES[tool].usd * 1e6);
  if (!KEY_RE.test(apiKey)) return creditError("unknown_api_key", "This access key is not valid. Check it, or buy credit for a new key at " + topupUrl(env));
  const keyHash = await hashKey(apiKey);
  const held = await ledgerCall<ReserveResult>(env, { op: "reserve", keyHash, micros: priceMicros });
  if (held.status === "unknown") return creditError("unknown_api_key", "This access key has no credit yet. Buy credit with a card or PayPal at " + topupUrl(env));
  const payer = `key:${keyHash.slice(0, 12)}`;
  if (held.status === "insufficient") {
    meter(env, { tool, outcome: "credit_rejected", usd: 0, payer });
    return creditError(
      "insufficient_credit",
      `${tool} costs $${PRICES[tool].usd.toFixed(2)} and this key has $${usd(Math.max(0, held.balanceMicros)).toFixed(2)} left. Add credit at ${topupUrl(env)}. You have not been charged.`,
    );
  }

  let result: CallToolResult;
  try {
    result = await exec();
  } catch (e) {
    console.error(JSON.stringify({ evt: "tool_error", tool, err: String(e) }));
    result = creditError("tool_failed", "The tool failed. You have not been charged.");
  }
  if (result.isError) {
    await ledgerCall(env, { op: "refund", keyHash, micros: priceMicros });
    meter(env, { tool, outcome: "error", usd: 0, payer, code: errCode(result) });
    return result;
  }

  meter(env, { tool, outcome: "credit", usd: 0, payer });
  countMicros("credit_spent_micro_usd", priceMicros);
  return {
    ...result,
    _meta: { ...(result._meta ?? {}), "credit/charged-usd": PRICES[tool].usd, "credit/balance-usd": usd(Math.max(0, held.balanceMicros)) },
  };
}

// ---- HTTP routes ---------------------------------------------------------------------------

const NO_STORE = { "cache-control": "no-store" };
const jsonRes = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(data, null, 2), { status, headers: { "content-type": "application/json", ...NO_STORE, ...headers } });

/**
 * POST /v1/topup {"amount_usd": 10, "method": "card" | "paypal", "key"?: "cpk_..."}
 * Starts a PayPal checkout. Without a key, a new one is made and returned; it holds no credit
 * until the payment is captured. Returns {approve_url, order_id, key?, key_hint, amount_usd}.
 */
export async function handleTopup(request: Request, env: Env, base: string, fetchImpl: typeof fetch, headers: HeadersInit): Promise<Response> {
  if (!paypalEnabled(env)) return jsonRes({ error: "topup_unavailable", message: "Card and PayPal top-ups are not switched on for this server yet." }, 503, headers);
  let body: { amount_usd?: unknown; method?: unknown; key?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonRes({ error: "invalid_request", message: 'Send JSON like {"amount_usd": 10, "method": "card"}.' }, 400, headers);
  }
  const amount = Number(body?.amount_usd);
  if (!(TOPUP_AMOUNTS_USD as readonly number[]).includes(amount)) {
    return jsonRes({ error: "invalid_amount", message: `amount_usd must be one of ${TOPUP_AMOUNTS_USD.join(", ")}.` }, 400, headers);
  }
  const method: TopupMethod | null = body?.method === "card" ? "card" : body?.method === "paypal" ? "paypal" : null;
  if (!method) return jsonRes({ error: "invalid_method", message: 'method must be "card" or "paypal".' }, 400, headers);

  let key: string;
  let isNew = false;
  if (body.key !== undefined && body.key !== null && body.key !== "") {
    if (typeof body.key !== "string" || !KEY_RE.test(body.key)) return jsonRes({ error: "unknown_api_key", message: "That access key is not valid. Leave it out to get a new key." }, 400, headers);
    key = body.key;
  } else {
    key = newApiKey();
    isNew = true;
  }
  const keyHash = await hashKey(key);
  const value = amount.toFixed(2);
  const reference = `cp_${Date.now().toString(36)}_${keyHash.slice(0, 8)}`;
  let order;
  try {
    order = await createOrder(env, fetchImpl, {
      value,
      method,
      reference,
      returnUrl: `${base}/v1/paypal/return`,
      cancelUrl: `${base}/?topup=cancelled#buy`,
    });
  } catch (e) {
    const issue = e instanceof PayPalError ? e.issue : "network";
    console.error(JSON.stringify({ evt: "paypal_order_failed", issue }));
    return jsonRes({ error: "payment_provider_error", message: "PayPal could not start the checkout. Try again in a minute." }, 502, headers);
  }
  const record: TopupRecord = { keyHash, hint: keyHint(key), value, micros: amount * 1e6, method, createdAt: Date.now(), status: "created" };
  await env.LEDGER.put(`topup:${order.id}`, JSON.stringify(record), { expirationTtl: TOPUP_TTL });
  return jsonRes(
    { approve_url: order.approveUrl, order_id: order.id, amount_usd: amount, method, key_hint: record.hint, ...(isNew ? { key } : {}) },
    200,
    headers,
  );
}

export type TopupOutcome =
  | { kind: "credited"; addedUsd: number; balanceUsd: number; hint: string }
  | { kind: "pending" | "not_approved" | "declined" | "not_found" | "mismatch" | "error"; hint?: string };

/**
 * Updates an order's status record. Only a shortcut for the next return-page load: if KV refuses the
 * write (for example a second write within a second when the page loads twice), the next load asks
 * PayPal again and the ledger still adds the order at most once.
 */
async function saveRecord(env: Env, recKey: string, record: TopupRecord, ttl: number) {
  try {
    await env.LEDGER.put(recKey, JSON.stringify(record), { expirationTtl: ttl });
  } catch (e) {
    console.error(JSON.stringify({ evt: "kv_write_failed", what: "topup_record", err: String(e) }));
  }
}

/** Captures the order PayPal sent the buyer back with, and adds its amount to the key once. */
export async function completeTopup(env: Env, orderId: string, fetchImpl: typeof fetch): Promise<TopupOutcome> {
  if (!/^[A-Z0-9]{8,40}$/.test(orderId)) return { kind: "not_found" };
  const recKey = `topup:${orderId}`;
  const record = (await env.LEDGER.get(recKey, "json")) as TopupRecord | null;
  if (!record) return { kind: "not_found" };
  const hint = record.hint;
  const balanceOf = async () => usd((await getAccount(env, record.keyHash))?.balanceMicros ?? 0);
  if (record.status === "credited") return { kind: "credited", addedUsd: 0, balanceUsd: await balanceOf(), hint };
  if (record.status === "amount_mismatch") return { kind: "mismatch", hint };

  let cap;
  try {
    cap = await captureOrder(env, fetchImpl, orderId);
  } catch (e) {
    console.error(JSON.stringify({ evt: "paypal_capture_failed", order: orderId, issue: e instanceof PayPalError ? e.issue : "network" }));
    return { kind: "error", hint };
  }
  if (cap.status === "pending") {
    await saveRecord(env, recKey, { ...record, status: "pending" }, TOPUP_TTL);
    return { kind: "pending", hint };
  }
  if (cap.status === "not_approved") return { kind: "not_approved", hint };
  if (cap.status === "declined") return { kind: "declined", hint };
  if (cap.status !== "completed") return { kind: "error", hint };

  if (cap.currency !== "USD" || cap.value !== record.value) {
    console.error(JSON.stringify({ evt: "PAYPAL_AMOUNT_MISMATCH", order: orderId, got: `${cap.currency} ${cap.value}`, expected: `USD ${record.value}` }));
    await saveRecord(env, recKey, { ...record, status: "amount_mismatch", captureId: cap.captureId }, TOPUP_TTL_DONE);
    return { kind: "mismatch", hint };
  }
  // The ledger adds each order at most once, so a second return page (or a retry after a crash
  // between capture and credit) is safe: it either adds the missing credit or adds nothing.
  const t = await ledgerCall<TopupResult>(env, { op: "topup", keyHash: record.keyHash, orderId, micros: record.micros, hint });
  await saveRecord(env, recKey, { ...record, status: "credited", captureId: cap.captureId }, TOPUP_TTL_DONE);
  if (!t.added) return { kind: "credited", addedUsd: 0, balanceUsd: usd(t.balanceMicros), hint };
  countMicros("topup_micro_usd", record.micros);
  console.log(JSON.stringify({ evt: "topup_credited", order: orderId, capture: cap.captureId, usd: record.value, method: record.method }));
  return { kind: "credited", addedUsd: usd(record.micros), balanceUsd: usd(t.balanceMicros), hint };
}

/** GET /v1/balance with the key in the Authorization header. */
export async function handleBalance(request: Request, env: Env, headers: HeadersInit): Promise<Response> {
  const key = readApiKey(request);
  if (!key || !KEY_RE.test(key)) return jsonRes({ error: "missing_api_key", message: "Send Authorization: Bearer cpk_..." }, 401, headers);
  const acct = await getAccount(env, await hashKey(key));
  if (!acct) return jsonRes({ error: "unknown_api_key", message: "This access key has no credit yet." }, 404, headers);
  return jsonRes({ key_hint: acct.hint, balance_usd: usd(Math.max(0, acct.balanceMicros)), topped_up_usd: usd(acct.toppedUpMicros) }, 200, headers);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The page PayPal returns the buyer to. Shows the result, and the key kept in this browser. */
export function topupResultHtml(base: string, o: TopupOutcome): string {
  const lines: Record<TopupOutcome["kind"], [string, string]> = {
    credited: ["Payment received", ""],
    pending: ["PayPal is still checking this payment", "Your credit is added as soon as PayPal clears it. Reload this page later to check."],
    not_approved: ["The payment wasn't finished", "Go back and complete the checkout on PayPal, or start again."],
    declined: ["The payment was declined", "Nothing was taken. Try another card or PayPal funding source."],
    not_found: ["We couldn't find this checkout", "Start a new top-up from the home page."],
    mismatch: ["The amount paid didn't match the order", "No credit was added yet. Contact the server owner with the PayPal receipt so it can be checked by hand."],
    error: ["PayPal didn't respond", "Reload this page in a minute. If money was taken, the credit is added when it goes through."],
  };
  const [title, sub] = lines[o.kind];
  const detail =
    o.kind === "credited"
      ? `${o.addedUsd > 0 ? `$${o.addedUsd.toFixed(2)} was added. ` : ""}The key ending <b>${esc(o.hint)}</b> now has <b>$${o.balanceUsd.toFixed(2)}</b> of credit.`
      : esc(sub);
  const hint = JSON.stringify(o.hint ?? "");
  const mcpUrl = JSON.stringify(`${base}/mcp`);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Counterparty MCP</title><meta name="robots" content="noindex"><link rel="icon" href="/icon.png">
<style>
:root{color-scheme:light dark;--fg:#14213d;--muted:#5c677d;--bg:#fff;--card:#f4f6fa;--accent:#0f2b5c}
@media (prefers-color-scheme:dark){:root{--fg:#e8ecf3;--muted:#9aa5b8;--bg:#0d1420;--card:#162033;--accent:#8fb4ff}}
body{font:16px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--fg);background:var(--bg);margin:0}
main{max-width:680px;margin:0 auto;padding:48px 20px}h1{font-size:26px;margin:0 0 8px}
pre,code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:14px}pre{background:var(--card);padding:14px;border-radius:8px;overflow:auto;white-space:pre-wrap;word-break:break-all}
button{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid var(--accent);background:var(--accent);color:var(--bg);cursor:pointer}
a{color:var(--accent)}small{color:var(--muted)}#keybox{display:none}
</style></head><body><main>
<h1>${esc(title)}</h1>
<p>${detail}</p>
<div id="keybox">
<h2>Your access key</h2>
<p>Keep it somewhere safe. It is the only way to spend this credit, and we can't show it again.</p>
<pre id="key"></pre><button type="button" id="copy">Copy key</button>
<h2>Add it to your assistant</h2>
<pre id="cfg"></pre>
<p><small>Or send <code>Authorization: Bearer &lt;key&gt;</code> on <code>/mcp</code> or <code>/x402/&lt;tool&gt;</code>. Each successful call takes its listed price from the credit. Failed calls are free.</small></p>
</div>
<p><a href="/check"><b>Check a company now →</b></a> · <a href="/">Back to Counterparty MCP</a></p>
<script>
(function(){
  var hint=${hint}, key=null;
  try{key=localStorage.getItem("cpk")}catch(e){}
  if(!key||!hint||key.slice(-4)!==hint)return;
  document.getElementById("keybox").style.display="block";
  document.getElementById("key").textContent=key;
  document.getElementById("cfg").textContent=JSON.stringify({mcpServers:{counterparty:{type:"http",url:${mcpUrl},headers:{Authorization:"Bearer "+key}}}},null,2);
  document.getElementById("copy").onclick=function(){navigator.clipboard&&navigator.clipboard.writeText(key);this.textContent="Copied"};
})();
</script>
</main></body></html>`;
}
