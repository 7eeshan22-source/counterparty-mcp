/**
 * x402 v2 over MCP: types, payment-requirement construction, local pre-checks,
 * and a minimal facilitator client (/verify, /settle).
 *
 * Spec: https://github.com/coinbase/x402/blob/main/specs/transports-v2/mcp.md
 *       https://github.com/x402-foundation/x402/blob/main/specs/x402-specification-v2.md (section 7)
 *
 * This server only RECEIVES payments. It never holds a private key; signing is done
 * by the buyer's wallet and on-chain submission by the facilitator.
 */
import type { Env } from "../env";
import { PRICES, toAtomic, type ToolName } from "../pricing";
import { cdpAuthHeaders } from "./cdp-auth";

export const X402_VERSION = 2;
export const META_PAYMENT = "x402/payment";
export const META_PAYMENT_RESPONSE = "x402/payment-response";
export const MAX_TIMEOUT_SECONDS = 120;

export interface ResourceInfo {
  url: string;
  description: string;
  mimeType: string;
  serviceName?: string;
  tags?: string[];
  iconUrl?: string;
}

export interface PaymentRequirements {
  scheme: "exact";
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: { name: string; version: string };
}

export interface PaymentRequired {
  x402Version: number;
  error: string;
  resource: ResourceInfo;
  accepts: PaymentRequirements[];
  extensions?: Record<string, unknown>;
}

export interface ExactEvmAuthorization {
  from: string;
  to: string;
  value: string;
  validAfter: string;
  validBefore: string;
  nonce: string;
}

export interface PaymentPayload {
  x402Version: number;
  resource?: ResourceInfo;
  accepted: PaymentRequirements;
  payload: { signature: string; authorization: ExactEvmAuthorization };
  extensions?: Record<string, unknown>;
}

export interface VerifyResponse {
  isValid: boolean;
  invalidReason?: string;
  payer?: string;
}

export interface SettleResponse {
  success: boolean;
  errorReason?: string;
  payer?: string;
  transaction: string;
  network: string;
}

export const SERVICE_NAME = "Counterparty MCP";
export const SERVICE_TAGS = ["sanctions", "ofac", "kyb", "due-diligence", "sec", "lei", "compliance"];

/** For MCP the resource is the server endpoint; the tool is identified by extensions.bazaar.info.input.toolName. */
export function resourceFor(env: Env, description: string, path = "/mcp"): ResourceInfo {
  const base = (env.PUBLIC_BASE_URL || "").replace(/\/$/, "");
  return { url: `${base}${path}`, description, mimeType: "application/json", serviceName: SERVICE_NAME, tags: SERVICE_TAGS, iconUrl: `${base}/icon.png` };
}

export function requirementsFor(env: Env, tool: ToolName): PaymentRequirements {
  return {
    scheme: "exact",
    network: env.X402_NETWORK,
    amount: toAtomic(PRICES[tool].usd),
    asset: env.X402_ASSET,
    payTo: env.X402_PAY_TO,
    maxTimeoutSeconds: MAX_TIMEOUT_SECONDS,
    extra: { name: env.X402_ASSET_NAME, version: env.X402_ASSET_VERSION },
  };
}

/**
 * Extra USDC networks the server also accepts, on top of X402_NETWORK. Same receiving
 * address on every EVM chain. Addresses and EIP-712 domains match the x402 reference
 * defaults (typescript/packages/mechanisms/evm/src/defaultAssets.ts), all settled by the CDP facilitator.
 */
export const EXTRA_USDC: Record<string, { asset: string; name: string; version: string; label: string }> = {
  "eip155:137": { asset: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", name: "USD Coin", version: "2", label: "Polygon" },
  "eip155:42161": { asset: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", name: "USD Coin", version: "2", label: "Arbitrum" },
};

/** Networks enabled via X402_EXTRA_NETWORKS (comma-separated CAIP-2 ids); unknown ids are ignored. */
export function extraNetworks(env: Env): string[] {
  return (env.X402_EXTRA_NETWORKS ?? "")
    .split(",")
    .map((n) => n.trim())
    .filter((n) => n && n !== env.X402_NETWORK && EXTRA_USDC[n]);
}

/** Every payment option for a tool: the primary network first, then the extras. */
export function acceptedRequirements(env: Env, tool: ToolName): PaymentRequirements[] {
  const primary = requirementsFor(env, tool);
  return [
    primary,
    ...extraNetworks(env).map((n) => ({
      ...primary,
      network: n,
      asset: EXTRA_USDC[n]!.asset,
      extra: { name: EXTRA_USDC[n]!.name, version: EXTRA_USDC[n]!.version },
    })),
  ];
}

/** The requirement for the network the payer chose; the primary one if none match (precheck then rejects it). */
export function matchRequirements(env: Env, tool: ToolName, payment: PaymentPayload): PaymentRequirements {
  const all = acceptedRequirements(env, tool);
  return all.find((r) => r.network === payment.accepted?.network) ?? all[0]!;
}

/** Human names of all accepted networks, primary first. */
export function networkLabels(env: Env): string[] {
  const n = env.X402_NETWORK;
  const primary = n === "eip155:8453" ? "Base" : n === "eip155:84532" ? "Base Sepolia" : n;
  return [primary, ...extraNetworks(env).map((x) => EXTRA_USDC[x]!.label)];
}

export function paymentRequired(env: Env, tool: ToolName, description: string, error: string, bazaar?: unknown, path?: string): PaymentRequired {
  return {
    x402Version: X402_VERSION,
    error,
    resource: resourceFor(env, description, path),
    accepts: acceptedRequirements(env, tool),
    ...(bazaar ? { extensions: { bazaar } } : {}),
  };
}

const HEX_ADDR = /^0x[0-9a-fA-F]{40}$/;
const HEX_NONCE = /^0x[0-9a-fA-F]{64}$/;
const HEX_SIG = /^0x[0-9a-fA-F]+$/;

/** Parse and shape-check an untrusted `_meta["x402/payment"]` value. */
export function parsePaymentPayload(raw: unknown): PaymentPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, any>;
  const auth = p?.payload?.authorization;
  if (p.x402Version !== X402_VERSION) return null;
  if (!p.accepted || typeof p.accepted !== "object") return null;
  for (const k of ["scheme", "network", "amount", "asset", "payTo"]) if (typeof p.accepted[k] !== "string") return null;
  if (typeof p?.payload?.signature !== "string" || !HEX_SIG.test(p.payload.signature)) return null;
  if (!auth || !HEX_ADDR.test(auth.from) || !HEX_ADDR.test(auth.to) || !HEX_NONCE.test(auth.nonce)) return null;
  for (const k of ["value", "validAfter", "validBefore"]) {
    if (typeof auth[k] !== "string" || !/^\d+$/.test(auth[k])) return null;
  }
  return p as PaymentPayload;
}

/**
 * Cheap local checks BEFORE calling the facilitator. These bind the payment to
 * THIS tool's price and THIS server's wallet, so a payment signed for a cheaper
 * tool (or someone else's server) can't be replayed here.
 */
export function precheck(payment: PaymentPayload, expected: PaymentRequirements, nowSec: number): string | null {
  const a = payment.accepted;
  const auth = payment.payload.authorization;
  if (a.scheme !== expected.scheme) return "scheme_mismatch";
  if (a.network !== expected.network) return "network_mismatch";
  if (a.asset.toLowerCase() !== expected.asset.toLowerCase()) return "asset_mismatch";
  if (a.payTo.toLowerCase() !== expected.payTo.toLowerCase()) return "payto_mismatch";
  if (a.amount !== expected.amount) return "amount_mismatch";
  if (auth.to.toLowerCase() !== expected.payTo.toLowerCase()) return "authorization_recipient_mismatch";
  if (BigInt(auth.value) !== BigInt(expected.amount)) return "authorization_value_mismatch";
  if (BigInt(auth.validBefore) <= BigInt(nowSec + 5)) return "authorization_expired";
  if (BigInt(auth.validAfter) > BigInt(nowSec + 5)) return "authorization_not_yet_valid";
  // Reject long-lived authorizations: limits the window in which a leaked payload is usable.
  if (BigInt(auth.validBefore) - BigInt(nowSec) > BigInt(expected.maxTimeoutSeconds + 60)) return "authorization_window_too_long";
  return null;
}

export type HeaderFactory = (method: string, url: string) => Promise<Record<string, string>>;

export class FacilitatorClient {
  constructor(
    private baseUrl: string,
    /** Static Authorization value, or a per-request header factory (e.g. CDP JWT). */
    private auth?: string | HeaderFactory,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  private async post<T>(path: string, body: unknown): Promise<T> {
    const url = `${this.baseUrl.replace(/\/$/, "")}${path}`;
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (typeof this.auth === "string" && this.auth) headers["authorization"] = this.auth;
    else if (typeof this.auth === "function") Object.assign(headers, await this.auth("POST", url));
    // Call fetch unbound: Workers throws "Illegal invocation" when fetch runs with `this` set to another object.
    const doFetch = this.fetchImpl;
    const res = await doFetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`facilitator ${path} returned non-JSON (HTTP ${res.status})`);
    }
    // Facilitators return 4xx with a JSON body for invalid payments; pass that through.
    return json as T;
  }

  verify(paymentPayload: PaymentPayload, paymentRequirements: PaymentRequirements) {
    return this.post<VerifyResponse>("/verify", { x402Version: X402_VERSION, paymentPayload, paymentRequirements });
  }

  settle(paymentPayload: PaymentPayload, paymentRequirements: PaymentRequirements) {
    return this.post<SettleResponse>("/settle", { x402Version: X402_VERSION, paymentPayload, paymentRequirements });
  }
}

/** Pick facilitator auth from env: CDP key pair (per-request JWT) > static header > none. */
export function facilitatorFromEnv(env: Env): FacilitatorClient {
  if (env.CDP_API_KEY_ID && env.CDP_API_KEY_SECRET) {
    return new FacilitatorClient(env.X402_FACILITATOR_URL, cdpAuthHeaders(env.CDP_API_KEY_ID, env.CDP_API_KEY_SECRET));
  }
  return new FacilitatorClient(env.X402_FACILITATOR_URL, env.X402_FACILITATOR_AUTH);
}
