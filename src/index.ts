import { secureResponse } from "./security";
import { extraNetworks } from "./payments/x402";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Env } from "./env";
import { buildServer, httpChallenge, type RequestCtx } from "./mcp";
import { PRICES, type ToolName } from "./pricing";
import { meter } from "./metering";
import { checkHtml } from "./checkPage";
import { GUIDES, checklistCsv, guideHtml } from "./guides";
import { robotsTxt, sitemapXml, landingHtml, llmsFullTxt, llmsTxt, pricingJson, registryServerJson, x402Manifest } from "./discovery";
import { ICON_PNG_BASE64 } from "./icon";
import { FONTS } from "./fonts";
import { SHARE_PNG_BASE64 } from "./share";
import { sha256Hex } from "./payments/paywall";
import { LISTS_KV_KEY, refreshSdnIndex } from "./data/ofac";
import { completeTopup, handleBalance, handleTopup, readApiKey, topupResultHtml } from "./payments/credits";
import { paypalEnabled } from "./payments/paypal";
import { flushStats } from "./metering";

const MAX_BODY_BYTES = 64 * 1024;

const json = (data: unknown, status = 200, extra: HeadersInit = {}) =>
  new Response(JSON.stringify(data, null, 2), { status, headers: { "content-type": "application/json", ...extra } });

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, mcp-protocol-version, mcp-session-id, accept, payment-signature, x-payment, authorization, x-api-key",
  "access-control-expose-headers": "mcp-session-id, payment-required, payment-response, credit-balance-usd",
};

export async function handleMcp(request: Request, env: Env, rc: RequestCtx): Promise<Response> {
  if (request.method !== "POST") {
    // Stateless server: no server-initiated SSE stream, no sessions to delete.
    return json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null }, 405, { allow: "POST", ...CORS });
  }
  const len = Number(request.headers.get("content-length") ?? 0);
  if (len > MAX_BODY_BYTES) return json({ jsonrpc: "2.0", error: { code: -32600, message: "Request too large" }, id: null }, 413, CORS);

  // Fresh server + transport per request: fully stateless, safe on any isolate.
  const server = buildServer(env, rc);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  const res = await transport.handleRequest(request);
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}

const b64 = (o: unknown) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))));
const unb64 = (s: string) => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.trim()), (c) => c.charCodeAt(0))));

/** Query-string values are strings; coerce the few non-string tool arguments. */
function queryArgs(u: URL): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of u.searchParams) {
    if (k === "limit" || k === "threshold") out[k] = Number(v);
    else if (k === "forms" || k === "previous_hit_ids") out[k] = v.split(",").map((x) => x.trim()).filter(Boolean);
    else if (k === "names") continue;
    else out[k] = v;
  }
  // Batch names: repeat ?names=...&names=..., or separate them with | (company names often contain commas).
  const names = u.searchParams.getAll("names");
  if (names.length) out.names = (names.length === 1 ? names[0]!.split(/[|\n]/) : names).map((x) => x.trim()).filter(Boolean);
  return out;
}

const HTTP_STATUS: Record<string, number> = {
  unknown_api_key: 401, insufficient_credit: 402,
  invalid_arguments: 400, not_found: 404, upstream_unavailable: 502, payment_in_progress: 409,
  spend_cap_reached: 429, facilitator_unavailable: 503, tool_failed: 502, server_misconfigured: 500,
};

/**
 * Plain-HTTP x402 route: GET /x402/<tool>?arg=... (or POST a JSON body). Standard x402 clients get
 * 402 + PAYMENT-REQUIRED, retry with PAYMENT-SIGNATURE (v1 clients: X-PAYMENT), and receive the JSON
 * result + PAYMENT-RESPONSE. It runs the same MCP tool through the same paywall (verify, run, settle).
 */
export async function handleHttpX402(request: Request, env: Env, rc: RequestCtx, tool: string): Promise<Response> {
  const hdr = { ...CORS, "cache-control": "no-store" };
  if (!(tool in PRICES) || PRICES[tool as ToolName].usd === 0) return json({ error: "not_found", message: "Unknown paid tool. See /x402" }, 404, hdr);
  const t = tool as ToolName;
  if (!/^0x[0-9a-fA-F]{40}$/.test(env.X402_PAY_TO ?? "")) return json({ error: "server_misconfigured", message: "Server payment address is not configured." }, 500, hdr);
  const challenge = (error: string) => {
    const pr = httpChallenge(env, t, error);
    return json(pr, 402, { ...hdr, "payment-required": b64(pr) });
  };

  const sig = request.headers.get("payment-signature") ?? request.headers.get("x-payment");
  if (!sig && !rc.apiKey) {
    if (!rc.probe) meter(env, { tool: t, outcome: "payment_required", usd: 0, payer: rc.clientIp, code: "http" });
    return challenge("Payment required to access this resource");
  }
  let payment: unknown;
  if (sig) {
    try {
      payment = unb64(sig);
    } catch {
      return challenge("invalid_payment_payload");
    }
  }

  let args: Record<string, unknown>;
  if (request.method === "POST") {
    try {
      args = (await request.json()) as Record<string, unknown>;
    } catch {
      return json({ error: "invalid_arguments", message: "Body must be JSON. You have not been charged." }, 400, hdr);
    }
  } else args = queryArgs(new URL(request.url));

  const rpc = new Request("https://internal/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: t, arguments: args, ...(sig ? { _meta: { "x402/payment": payment } } : {}) } }),
  });
  const out = (await (await handleMcp(rpc, env, { ...rc, http: true })).json()) as any;
  const r = out?.result;
  if (!r) return json({ error: "invalid_arguments", message: `${out?.error?.message ?? "Bad request"}. You have not been charged.` }, 400, hdr);
  if (r.structuredContent?.x402Version) return json(r.structuredContent, 402, { ...hdr, "payment-required": b64(r.structuredContent) });
  let body: any;
  try {
    body = JSON.parse(r.content?.[0]?.text ?? "null");
  } catch {
    body = { error: "invalid_arguments", message: String(r.content?.[0]?.text ?? "") };
  }
  if (r.isError) return json(body, HTTP_STATUS[body?.error] ?? 400, hdr);
  const settle = r._meta?.["x402/payment-response"];
  const credit = r._meta?.["credit/balance-usd"];
  return json(body, 200, {
    ...hdr,
    ...(settle ? { "payment-response": b64(settle) } : {}),
    ...(typeof credit === "number" ? { "credit-balance-usd": credit.toFixed(2) } : {}),
  });
}

export { CreditLedger } from "./payments/creditLedger";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return secureResponse(await route(request, env, ctx));
  },

  /** Cron (wrangler.jsonc "triggers"): refresh the OFAC SDN index in KV every 6 hours. */
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    return scheduledJob(env, ctx);
  },
} satisfies ExportedHandler<Env>;

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const base = env.PUBLIC_BASE_URL?.replace(/\/$/, "") || url.origin;
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
    // Hash IPs: used only for rate limit / trial keys, never stored raw.
    const clientId = (await sha256Hex(`ip:${ip}`)).slice(0, 24);

    if (env.RL_IP) {
      const { success } = await env.RL_IP.limit({ key: clientId });
      if (!success) return json({ error: "rate_limited", retry_after_seconds: 60 }, 429, { "retry-after": "60", ...CORS });
    }

    try {
      switch (url.pathname) {
        case "/mcp":
        {
          const res = await handleMcp(request, env, { clientIp: clientId, probe: isProbe(request), apiKey: readApiKey(request) });
          ctx?.waitUntil?.(flushStats(env));
          return res;
        }
        case "/x402":
          return json(
            {
              x402Version: 2,
              about: "Plain-HTTP x402 endpoints. GET with query params (or POST JSON). Unpaid requests get 402 + PAYMENT-REQUIRED; retry with PAYMENT-SIGNATURE. Charged only if the call succeeds.",
              endpoints: (Object.keys(PRICES) as ToolName[])
                .filter((k) => PRICES[k].usd > 0)
                .map((k) => ({ tool: k, url: `${base}/x402/${k}`, price_usd: PRICES[k].usd, network: env.X402_NETWORK, also_accepted: extraNetworks(env) })),
            },
            200,
            CORS,
          );
        case "/robots.txt":
          return new Response(robotsTxt(base), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
        case "/sitemap.xml":
          return new Response(sitemapXml(base), { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=3600" } });
        case "/llms.txt":
          return new Response(llmsTxt(base, env.X402_NETWORK, extraNetworks(env), { credits: paypalEnabled(env) }), { headers: { "content-type": "text/plain; charset=utf-8", ...CORS } });
        case "/llms-full.txt":
          return new Response(llmsFullTxt(base, env.X402_NETWORK, extraNetworks(env)), { headers: { "content-type": "text/plain; charset=utf-8", ...CORS } });
        case "/pricing.json":
          return json(pricingJson(base, env.X402_NETWORK, extraNetworks(env)), 200, CORS);
        case "/.well-known/x402":
        case "/.well-known/x402.json":
          return json(x402Manifest(base, env), 200, { ...CORS, "cache-control": "public, max-age=3600" });
        case "/.well-known/mcp/server.json":
          return json(registryServerJson(base), 200, CORS);
        case "/health":
          return json({ ok: true, network: env.X402_NETWORK, payTo_configured: /^0x[0-9a-fA-F]{40}$/.test(env.X402_PAY_TO ?? "") });
        case "/":
          // Browsers get the landing page; agents and tools that don't ask for HTML get llms.txt.
          if ((request.headers.get("accept") ?? "").includes("text/html")) {
            return new Response(landingHtml(base, env.X402_NETWORK, extraNetworks(env), { credits: paypalEnabled(env), trialPerDay: Number(env.FREE_TRIAL_CALLS_PER_DAY || 0), lists: await loadedLists(env) }), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" } });
          }
          return Response.redirect(`${base}/llms.txt`, 302);
        case `/${INDEXNOW_KEY}.txt`:
          return new Response(INDEXNOW_KEY, { headers: { "content-type": "text/plain; charset=utf-8" } });
        case "/check":
          return new Response(checkHtml(base, { credits: paypalEnabled(env), lists: await loadedLists(env) }), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" } });
        case "/files/supplier-checklist.csv":
          return new Response(checklistCsv(), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="supplier-due-diligence-checklist.csv"', "cache-control": "public, max-age=3600" } });
        case "/v1/topup":
          // Card / PayPal prepaid credit. Money only comes in: these routes create and capture orders.
          if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, { allow: "POST", ...CORS });
          if (Number(request.headers.get("content-length") ?? 0) > 4096) return json({ error: "request_too_large" }, 413, CORS);
          return handleTopup(request, env, base, fetch, CORS);
        case "/v1/paypal/return": {
          const outcome = await completeTopup(env, url.searchParams.get("token") ?? "", fetch);
          ctx?.waitUntil?.(flushStats(env));
          return new Response(topupResultHtml(base, outcome), {
            status: outcome.kind === "not_found" ? 404 : 200,
            headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" },
          });
        }
        case "/v1/balance":
          return handleBalance(request, env, CORS);
        case "/share.png":
          return new Response(Uint8Array.from(atob(SHARE_PNG_BASE64), (c) => c.charCodeAt(0)), {
            headers: { "content-type": "image/png", "cache-control": "public, max-age=86400", ...CORS },
          });
        case "/icon.png":
          return new Response(Uint8Array.from(atob(ICON_PNG_BASE64), (c) => c.charCodeAt(0)), {
            headers: { "content-type": "image/png", "cache-control": "public, max-age=86400", ...CORS },
          });
        default:
          if (Object.hasOwn(FONTS, url.pathname)) {
            return new Response(Uint8Array.from(atob(FONTS[url.pathname]!), (c) => c.charCodeAt(0)), { headers: { "content-type": "font/woff2", "cache-control": "public, max-age=31536000, immutable" } });
          }
          if (Object.hasOwn(GUIDES, url.pathname) && (request.method === "GET" || request.method === "HEAD")) {
            return new Response(guideHtml(base, url.pathname, await loadedLists(env)), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" } });
          }
          if (url.pathname.startsWith("/x402/") && (request.method === "GET" || request.method === "POST")) {
            const res = await handleHttpX402(request, env, { clientIp: clientId, probe: isProbe(request), apiKey: readApiKey(request) }, url.pathname.slice(6));
            ctx?.waitUntil?.(flushStats(env));
            return res;
          }
          return json({ error: "not_found" }, 404);
      }
    } catch (e) {
      console.error(JSON.stringify({ evt: "unhandled", path: url.pathname, err: String(e) }));
      return json({ error: "internal_error" }, 500, CORS);
    }
}

/** Shows Bing and the other IndexNow search engines that this site sent the list of new pages (scripts/ops/indexnow.mjs). Public by design. */
export const INDEXNOW_KEY = "6f0d3b7c41e84a5f9c2a7d10b8e35c64";

/** The lists in the stored index, for the pages' wording. Unknown or unreadable means only the US lists are named. */
async function loadedLists(env: Env): Promise<string[]> {
  const v = await env.LEDGER.get<unknown>(LISTS_KV_KEY, "json").catch(() => null);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

async function scheduledJob(env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      refreshSdnIndex(env.LEDGER)
        .then((n) => console.log(JSON.stringify({ evt: "ofac_refresh", entries: n })))
        .catch((e) => console.error(JSON.stringify({ evt: "ofac_refresh_failed", err: String(e) }))),
    );
}

/** Our health checks send this header so their calls don't count as customer usage. Analytics only. */
function isProbe(request: Request): boolean {
  return request.headers.get("x-counterparty-probe") === "ops";
}
