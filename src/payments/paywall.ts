/**
 * Pay-per-call enforcement for MCP tool calls.
 *
 * Order of operations (x402 "authorization" flow: verify -> execute -> settle -> respond):
 *   1. Free tool?                         -> execute.
 *   2. No payment + trial left?           -> execute, count trial.
 *   3. No payment                         -> return PaymentRequired (isError: true).
 *   4. Local precheck (price, payTo, network, expiry window) -> reject cheaply.
 *   5. Idempotency ledger lookup by (network, payer, nonce):
 *        settled + same request          -> return cached result, NO new charge.
 *        settled + different request     -> reject (replay).
 *        pending                         -> ask client to retry shortly.
 *   6. Per-payer daily spend cap.
 *   7. Facilitator /verify (read-only; no funds move).
 *   8. Execute the tool. If it fails, the payment is never settled -> buyer is not charged.
 *   9. Facilitator /settle. If settlement fails, the tool output is withheld (spec requirement).
 *  10. Store result under the payment key (so network-timeout retries are free), meter, respond.
 *
 * Replay protection is layered: the EIP-3009 nonce is single-use on-chain (the facilitator
 * cannot settle it twice), the payment is bound to this tool's exact amount and our payTo,
 * the authorization window must be short, and the KV ledger rejects reuse on a different request.
 * KV is eventually consistent, so two truly concurrent duplicates may both execute, but only
 * one can settle; the loser gets a settlement error and no content. That makes double-charging
 * impossible without needing a Durable Object.
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { Env } from "../env";
import { PRICES, type ToolName } from "../pricing";
import {
  FacilitatorClient,
  facilitatorFromEnv,
  META_PAYMENT,
  META_PAYMENT_RESPONSE,
  paymentRequired,
  parsePaymentPayload,
  precheck,
  matchRequirements,
  networkLabels,
} from "./x402";
import { errCode, meter as meterUsage } from "../metering";
import { runWithCredit } from "./credits";
import { paypalEnabled } from "./paypal";

export interface PaidCallContext {
  env: Env;
  tool: ToolName;
  description: string;
  args: unknown;
  meta: Record<string, unknown> | undefined;
  clientIp: string;
  facilitator?: FacilitatorClient;
  nowMs?: number;
  /** x402 bazaar discovery declaration for this tool (see payments/bazaar.ts). */
  bazaar?: unknown;
  /** Never serve this call from the free trial (used for the discovery indexer's example call). */
  noTrial?: boolean;
  /** Path the resource is served at, for PaymentRequired.resource.url (default /mcp; plain-HTTP route: /x402/<tool>). */
  resourcePath?: string;
  /** Our own monitoring: serve normally, but keep it out of the usage stats. */
  probe?: boolean;
  /** Prepaid-credit access key (cpk_...). Used when no x402 payment is attached. */
  apiKey?: string;
}

interface LedgerEntry {
  status: "pending" | "settled";
  tool: ToolName;
  argsHash: string;
  createdAt: number;
  result?: CallToolResult;
  transaction?: string;
  payer?: string;
}

const LEDGER_TTL_SETTLED = 7 * 24 * 3600;
const LEDGER_TTL_PENDING = 300;
const PENDING_STALE_MS = 120_000;

export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .filter((k) => o[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(",")}}`;
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function day(nowMs: number) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function paymentError(ctx: PaidCallContext, error: string): CallToolResult {
  const pr = paymentRequired(ctx.env, ctx.tool, ctx.description, error, ctx.bazaar, ctx.resourcePath);
  return {
    isError: true,
    structuredContent: pr as unknown as Record<string, unknown>,
    // content[0] stays the machine-readable challenge for x402 clients; content[1] tells a
    // model (or person) without a wallet how to pay, so the call isn't a dead end.
    content: [
      { type: "text", text: JSON.stringify(pr) },
      { type: "text", text: howToPay(ctx.tool, PRICES[ctx.tool].usd, networkLabels(ctx.env), creditUrl(ctx.env)) },
    ],
  };
}

const creditUrl = (env: Env) => (paypalEnabled(env) ? `${(env.PUBLIC_BASE_URL ?? "").replace(/\/$/, "")}/#buy` : undefined);

/** Plain-language payment help appended to every payment challenge. */
export function howToPay(tool: string, usd: number, chains: string[], creditUrl?: string): string {
  const chain = chains.join(", ");
  return [
    `PAYMENT NEEDED: ${tool} costs $${usd.toFixed(2)} in USDC (accepted on ${chain}), charged only if the call succeeds.`,
    `If this client can't pay x402 automatically, tell the user: add Coinbase Payments MCP (npx @coinbase/payments-mcp) or Coinbase Wallet MCP (https://wallet-mcp.coinbase.com) to this assistant, fund it with a few dollars of USDC on ${chains[0]}, then retry this exact call.`,
    ...(creditUrl
      ? [`No crypto wallet? The user can buy prepaid credit with a card or PayPal at ${creditUrl}, then add the access key to this server's connection as the header "Authorization: Bearer <key>".`]
      : []),
    `Free alternative: resolve_company is always free. Basic tools include a few free trial calls per day per client (example inputs from directory listings are not covered).`,
    `Docs: https://counterparty-mcp.7eeshan.workers.dev/llms-full.txt`,
  ].join("\n");
}

function plainError(message: string, code: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: code, message }) }] };
}

/** Runs the tool; an exception becomes an uncharged tool error, the same on every path. */
async function safeExec(tool: ToolName, exec: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await exec();
  } catch (e) {
    console.error(JSON.stringify({ evt: "tool_error", tool, err: String(e) }));
    return plainError("The tool failed. You have not been charged.", "tool_failed");
  }
}

/**
 * KV writes can fail (Workers KV allows one write per second to a key and answers 429 beyond it).
 * Bookkeeping writes use this and report whether they landed, so a refused write never turns into
 * an exception halfway through a call.
 */
async function tryWrite(what: string, write: () => Promise<void>): Promise<boolean> {
  try {
    await write();
    return true;
  } catch (e) {
    console.error(JSON.stringify({ evt: "kv_write_failed", what, err: String(e) }));
    return false;
  }
}

export async function runPaid(ctx: PaidCallContext, exec: () => Promise<CallToolResult>): Promise<CallToolResult> {
  const { env, tool } = ctx;
  const meter: typeof meterUsage = ctx.probe ? () => {} : meterUsage;
  const now = ctx.nowMs ?? Date.now();
  const price = PRICES[tool];

  if (price.usd === 0) {
    const r = await safeExec(tool, exec);
    meter(env, { tool, outcome: r.isError ? "error" : "free", usd: 0, payer: ctx.clientIp, code: errCode(r) });
    return r;
  }

  const rawPayment = ctx.meta?.[META_PAYMENT];

  // ---- Prepaid credit (card / PayPal top-up), when no x402 payment is attached ------
  if (ctx.apiKey && rawPayment === undefined) return runWithCredit(env, tool, ctx.apiKey, exec, meter);

  if (!env.X402_PAY_TO || !/^0x[0-9a-fA-F]{40}$/.test(env.X402_PAY_TO)) {
    return plainError("Server payment address is not configured.", "server_misconfigured");
  }

  // ---- Free trial (no payment attached) -------------------------------------------
  if (rawPayment === undefined) {
    const trialLimit = Number(env.FREE_TRIAL_CALLS_PER_DAY || 0);
    if (price.trialEligible && trialLimit > 0 && !ctx.noTrial) {
      const key = `trial:${day(now)}:${ctx.clientIp}`;
      // Count the call before running it. KV refuses a second write to a key within a second, so a
      // refused write is tried once more after that; if the count still can't be saved, no free call.
      // (KV has no atomic increment: separate requests that read the count at the same moment race;
      // the write limit means only one of their writes lands, and the others re-read or give up.)
      let used = trialLimit;
      for (let attempt = 0; attempt < 2; attempt++) {
        const n = Number((await env.LEDGER.get(key)) ?? 0);
        if (!(n < trialLimit)) break;
        if (await tryWrite("trial", () => env.LEDGER.put(key, String(n + 1), { expirationTtl: 2 * 24 * 3600 }))) {
          used = n;
          break;
        }
        if (attempt === 0) await new Promise((r) => setTimeout(r, 1100));
      }
      if (used < trialLimit) {
        const r = await safeExec(tool, exec);
        meter(env, { tool, outcome: r.isError ? "error" : "trial", usd: 0, payer: ctx.clientIp, code: errCode(r) });
        return { ...r, _meta: { ...(r._meta ?? {}), "trial/remaining-today": trialLimit - used - 1 } };
      }
    }
    meter(env, { tool, outcome: "payment_required", usd: 0, payer: ctx.clientIp });
    return paymentError(ctx, "Payment required to access this resource");
  }

  // ---- Validate payload shape and bind it to this request -------------------------
  const payment = parsePaymentPayload(rawPayment);
  if (!payment) return paymentError(ctx, "invalid_payment_payload");
  const requirements = matchRequirements(env, tool, payment);
  const pre = precheck(payment, requirements, Math.floor(now / 1000));
  if (pre) return paymentError(ctx, pre);

  const payer = payment.payload.authorization.from.toLowerCase();
  const ledgerKey = `pay:${payment.accepted.network}:${payer}:${payment.payload.authorization.nonce.toLowerCase()}`;
  const argsHash = await sha256Hex(`${tool}|${stableStringify(ctx.args ?? {})}`);

  // ---- Idempotency / replay ------------------------------------------------------
  const existing = await env.LEDGER.get<LedgerEntry>(ledgerKey, "json");
  if (existing) {
    if (existing.tool !== tool || existing.argsHash !== argsHash) {
      meter(env, { tool, outcome: "replay_rejected", usd: 0, payer });
      return paymentError(ctx, "payment_already_used");
    }
    if (existing.status === "settled" && existing.result) {
      meter(env, { tool, outcome: "idempotent_replay", usd: 0, payer });
      return existing.result; // same payment, same request: return the original answer, no new charge
    }
    if (existing.status === "pending" && now - existing.createdAt < PENDING_STALE_MS) {
      return plainError("This payment is already being processed. Retry the same call in a few seconds.", "payment_in_progress");
    }
  }

  // ---- Spending limit (protects agents from runaway loops) -----------------------
  const capUsd = Number(env.PAYER_DAILY_SPEND_CAP_USD || 0);
  const spendKey = `spend:${day(now)}:${payer}`;
  const spentMicros = Number((await env.LEDGER.get(spendKey)) ?? 0);
  const priceMicros = Number(requirements.amount);
  if (capUsd > 0 && spentMicros + priceMicros > capUsd * 1e6) {
    return plainError(`Daily spend cap of $${capUsd} reached for ${payer}. Resets at 00:00 UTC.`, "spend_cap_reached");
  }

  const facilitator = ctx.facilitator ?? facilitatorFromEnv(env);

  // ---- Verify BEFORE doing any work ----------------------------------------------
  let verify;
  try {
    verify = await facilitator.verify(payment, requirements);
  } catch (e) {
    console.error(JSON.stringify({ evt: "facilitator_verify_error", tool, err: String(e) }));
    return plainError("Payment facilitator unavailable. You have not been charged; retry later.", "facilitator_unavailable");
  }
  if (!verify.isValid) {
    meter(env, { tool, outcome: "payment_invalid", usd: 0, payer, code: /^[a-z_]{1,60}$/.test(verify.invalidReason ?? "") ? verify.invalidReason : "unknown" });
    return paymentError(ctx, verify.invalidReason ?? "payment_invalid");
  }

  const pending: LedgerEntry = { status: "pending", tool, argsHash, createdAt: now, payer };
  // A refused write here means another request wrote this payment's entry a moment ago (a duplicate).
  if (!(await tryWrite("pay_pending", () => env.LEDGER.put(ledgerKey, JSON.stringify(pending), { expirationTtl: LEDGER_TTL_PENDING })))) {
    return plainError("This payment is already being processed. Retry the same call in a few seconds.", "payment_in_progress");
  }
  // Removes our pending entry, but never a settled one a simultaneous duplicate of this payment stored.
  const dropPending = async () => {
    const cur = await env.LEDGER.get<LedgerEntry>(ledgerKey, "json").catch(() => null);
    if (cur?.status === "settled") return;
    await tryWrite("pay_delete", () => env.LEDGER.delete(ledgerKey));
  };

  // ---- Execute ---------------------------------------------------------------------
  const result = await safeExec(tool, exec);
  if (result.isError) {
    // Never settle for a failed call: the signed authorization simply expires unused.
    await dropPending();
    meter(env, { tool, outcome: "error", usd: 0, payer, code: errCode(result) });
    return result;
  }

  // ---- Settle ----------------------------------------------------------------------
  let settle;
  try {
    settle = await facilitator.settle(payment, requirements);
  } catch (e) {
    console.error(JSON.stringify({ evt: "facilitator_settle_error", tool, err: String(e) }));
    settle = { success: false, errorReason: "facilitator_unavailable", transaction: "", network: requirements.network };
  }
  if (!settle.success) {
    await dropPending();
    meter(env, { tool, outcome: "settle_failed", usd: 0, payer });
    return paymentError(ctx, `Settlement failed: ${settle.errorReason ?? "unknown"}`);
  }

  const paid: CallToolResult = {
    ...result,
    _meta: {
      ...(result._meta ?? {}),
      [META_PAYMENT_RESPONSE]: {
        success: true,
        transaction: settle.transaction,
        network: settle.network,
        payer: settle.payer ?? payer,
      },
    },
  };
  // The money has moved: from here on nothing may stop the buyer getting the result.
  const settledEntry = JSON.stringify({ ...pending, status: "settled", result: paid, transaction: settle.transaction } satisfies LedgerEntry);
  const storeSettled = () => env.LEDGER.put(ledgerKey, settledEntry, { expirationTtl: LEDGER_TTL_SETTLED });
  // The pending write was moments ago; if KV refuses the overwrite, wait out its one-write-per-second limit once.
  if (!(await tryWrite("pay_settled", storeSettled))) {
    await new Promise((r) => setTimeout(r, 1100));
    await tryWrite("pay_settled_retry", storeSettled);
  }
  await tryWrite("spend", () => env.LEDGER.put(spendKey, String(spentMicros + priceMicros), { expirationTtl: 2 * 24 * 3600 }));
  meter(env, { tool, outcome: "paid", usd: price.usd, payer, tx: settle.transaction });
  return paid;
}
