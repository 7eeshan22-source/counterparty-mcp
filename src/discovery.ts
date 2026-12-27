/**
 * Agent-discovery documents, generated from PRICES so pricing can never drift between
 * code, llms.txt, and registry metadata. Served at /llms.txt, /llms-full.txt, /pricing.json,
 * /.well-known/mcp/server.json. `npm run gen:docs` also writes them to ./public for registries.
 */
import { EXTRA_USDC, acceptedRequirements } from "./payments/x402";
import type { Env } from "./env";
import { PRICES, type ToolName } from "./pricing";
import { SERVER_INFO } from "./mcp";
import { TOPUP_AMOUNTS_USD } from "./payments/credits";

const TOOL_DOCS: Record<ToolName, { summary: string; args: string; example: string }> = {
  resolve_company: {
    summary: "Find SEC-registered companies by name, ticker or CIK. Returns CIK, ticker, name, match score.",
    args: '{"query": "Apple", "limit": 5}',
    example: "Which SEC registrant is ticker PLTR?",
  },
  screen_sanctions: {
    summary: "Fuzzy-screen a person/organization name and aliases against the U.S. OFAC SDN list. Returns scored potential matches, sanctions programs and Treasury source links.",
    args: '{"name": "Acme Trading LLC", "type": "entity", "threshold": 0.88}',
    example: "Is 'Rosneft' on the OFAC SDN list?",
  },
  sec_filings: {
    summary: "Company profile plus recent EDGAR filings with 8-K items decoded and red flags marked (bankruptcy, auditor change, restatement, delisting notice, cyber incident, change in control).",
    args: '{"cik": "320193", "forms": ["8-K"], "limit": 20}',
    example: "Has this supplier filed any red-flag 8-Ks in the past year?",
  },
  financial_snapshot: {
    summary: "Latest annual revenue, net income, assets, liabilities, equity, cash, debt, operating cash flow from XBRL, plus current ratio, leverage, net margin.",
    args: '{"cik": "320193"}',
    example: "Summarize the latest annual financials for CIK 320193.",
  },
  lei_lookup: {
    summary: "GLEIF LEI record by LEI code or legal name: registration status (lapsed?), jurisdiction, legal address, direct and ultimate parent. Works for non-US entities.",
    args: '{"name": "Siemens AG"}',
    example: "Who is the ultimate parent of LEI 5493001KJTIIGC8Y1R12?",
  },
  counterparty_brief: {
    summary: "One-call due-diligence brief: resolve + SEC profile + red-flag 8-Ks + filing timeliness + financial ratios + OFAC screening of current and former names + LEI status, with risk flags and evidence links.",
    args: '{"query": "Tesla"}',
    example: "Run a counterparty check on our new vendor Acme Corp before we sign.",
  },
};

const fmt = (usd: number) => (usd === 0 ? "free" : `$${usd.toFixed(2)}`);

export function pricingJson(baseUrl: string, network: string, extras: string[] = []) {
  return {
    currency: "USD",
    settlement: {
      protocol: "x402",
      version: 2,
      scheme: "exact",
      asset: "USDC",
      network,
      also_accepted: extras.map((n) => ({ network: n, asset: EXTRA_USDC[n]?.asset })),
    },
    free_trial: "A few trial calls per day per client on basic tools (no wallet needed).",
    tools: Object.fromEntries(Object.entries(PRICES).map(([k, v]) => [k, { usd: v.usd, tier: v.tier }])),
    volume: "For >100k calls/month or invoiced billing, contact the operator (see README).",
    endpoint: `${baseUrl}/mcp`,
  };
}

export function llmsTxt(baseUrl: string, network: string, extras: string[] = [], opts: { credits?: boolean } = {}): string {
  const rows = (Object.keys(PRICES) as ToolName[])
    .map((t) => `- [${t}](${baseUrl}/llms-full.txt#${t}): ${fmt(PRICES[t].usd)}. ${TOOL_DOCS[t].summary}`)
    .join("\n");
  return `# Counterparty MCP

> Pay-per-call counterparty due-diligence tools for AI agents: OFAC SDN sanctions screening, SEC EDGAR filings with red-flag 8-K detection, XBRL annual financials, GLEIF LEI records, and a one-call counterparty brief. No account or API key: paid tools settle per call in USDC via x402.

- MCP endpoint (Streamable HTTP, stateless): ${baseUrl}/mcp
- Payment: x402 v2 MCP transport, scheme "exact", USDC on ${[network, ...extras].join(" or ")} (the PaymentRequired accepts[] lists one option per network; pay on any one). Unpaid calls to paid tools return isError=true with a PaymentRequired object; retry with params._meta["x402/payment"].
- Idempotent: retrying the same tool + arguments with the same signed payment returns the original result and does not charge again.
${opts.credits ? creditLine(baseUrl) : ""}- You are only charged when the tool succeeds. Upstream errors return isError without settlement.
- Data sources: U.S. Treasury OFAC SDN list, SEC EDGAR APIs, GLEIF LEI API (all public, official).
- Not legal advice; potential matches must be confirmed against the cited source.

## Tools

${rows}

## Docs

- [Full tool reference with schemas and examples](${baseUrl}/llms-full.txt)
- [Machine-readable pricing](${baseUrl}/pricing.json)
- [MCP registry metadata](${baseUrl}/.well-known/mcp/server.json)
`;
}

export function llmsFullTxt(baseUrl: string, network: string, extras: string[] = []): string {
  const sections = (Object.keys(PRICES) as ToolName[])
    .map(
      (t) => `## ${t}

Price: ${fmt(PRICES[t].usd)} per successful call${PRICES[t].trialEligible ? " (trial-eligible)" : ""}.

${TOOL_DOCS[t].summary}

Example arguments:

\`\`\`json
${TOOL_DOCS[t].args}
\`\`\`

Example prompt: "${TOOL_DOCS[t].example}"
`,
    )
    .join("\n");
  return `${llmsTxt(baseUrl, network, extras)}
## Connecting

Any MCP client that supports Streamable HTTP:

\`\`\`json
{ "mcpServers": { "counterparty": { "url": "${baseUrl}/mcp" } } }
\`\`\`

Using Claude Desktop, Claude Code, Cursor or another assistant without a wallet? Add Coinbase Payments MCP (\`npx @coinbase/payments-mcp\`) or Coinbase Wallet MCP (\`https://wallet-mcp.coinbase.com\`) next to this server, fund it with a few dollars of USDC on Base, and the assistant can pay per call.

For your own agent code, use an x402-capable MCP client (for example the x402 MCP client wrappers in the \`@x402/mcp\` package, Cloudflare Agents' \`withX402Client\`, or an MCP gateway that supports x402) with a wallet holding USDC on ${network}.

## Payment flow

1. Call a paid tool without payment. Response: \`isError: true\`, \`structuredContent\` = x402 PaymentRequired (\`x402Version: 2\`, \`accepts[0]\` has \`amount\` in USDC atomic units (6 decimals), \`payTo\`, \`asset\`, \`network\`, \`maxTimeoutSeconds\`).
2. Sign an EIP-3009 transferWithAuthorization for exactly that amount to \`payTo\` (validBefore no more than ~3 minutes ahead).
3. Retry the identical call with \`params._meta["x402/payment"]\` = PaymentPayload.
4. Server verifies with the facilitator, runs the tool, settles, and returns the result with \`_meta["x402/payment-response"]\` (transaction hash).

Error codes in PaymentRequired.error: amount_mismatch, payto_mismatch, network_mismatch, authorization_expired, authorization_window_too_long, payment_already_used, invalid_payment_payload, Settlement failed: <reason>.
Other tool errors (JSON in content[0].text): spend_cap_reached, payment_in_progress, facilitator_unavailable, upstream_unavailable, not_found.

## Plain HTTP (no MCP needed)

Every paid tool is also a standard x402 HTTP endpoint, so any x402 client (x402-fetch, x402-axios, agent wallets) can buy it directly: \`GET ${baseUrl}/x402/<tool>?<arg>=<value>\` (or POST a JSON body), e.g. \`${baseUrl}/x402/screen_sanctions?name=Rosneft\`. Unpaid requests get HTTP 402 with a base64 \`PAYMENT-REQUIRED\` header; retry with \`PAYMENT-SIGNATURE\` (v1: \`X-PAYMENT\`) and receive the JSON result plus \`PAYMENT-RESPONSE\`. Same prices; charged only if the call succeeds. List: ${baseUrl}/x402

## Limits

- 60 requests/minute per client IP.
- Default per-payer spend cap: configurable by the operator (default $25/day) to protect agents from runaway loops.

${sections}`;
}

/**
 * x402 capability manifest at /.well-known/x402 (also /.well-known/x402.json), following the
 * x402 DNS discovery draft (draft-hawkins-x402-dns-discovery): kind "resource-server" plus the
 * paid plain-HTTP routes. Every listed URL answers an unpaid GET with 402 + PAYMENT-REQUIRED and
 * never uses the free trial, so crawlers see the real price. Extra fields are ignored by the draft.
 */
export function x402Manifest(baseUrl: string, env: Env) {
  const trial = Number(env.FREE_TRIAL_CALLS_PER_DAY || 0);
  const paid = (Object.keys(PRICES) as ToolName[]).filter((t) => PRICES[t].usd > 0);
  return {
    x402Version: 2,
    kind: "resource-server",
    name: "Counterparty MCP",
    description: "Counterparty due diligence for AI agents: OFAC sanctions screening, SEC filings, financials and LEI ownership, paid per call in USDC.",
    resources: paid.map((t) => ({
      url: `${baseUrl}/x402/${t}`,
      method: "GET",
      description: TOOL_DOCS[t].summary,
      price_usd: PRICES[t].usd,
      accepts: acceptedRequirements(env, t),
    })),
    mcp: { url: `${baseUrl}/mcp`, transport: "streamable-http", payment: "x402 via _meta[\"x402/payment\"]" },
    free_trial: trial > 0
      ? `MCP endpoint only: ${trial} free calls per day per client on basic tools (${paid.filter((t) => PRICES[t].trialEligible).join(", ")}). resolve_company is always free. The /x402/* URLs above never use the trial.`
      : "No free trial. resolve_company on the MCP endpoint is always free.",
    attestation: { type: "none" },
    docs: `${baseUrl}/llms-full.txt`,
    pricing: `${baseUrl}/pricing.json`,
  };
}

export function registryServerJson(baseUrl: string) {
  // Shape follows the official MCP Registry server.json (remote server). Validate with `mcp-publisher validate` before publishing.
  return {
    $schema: "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
    name: "io.github.7eeeshan/counterparty-mcp",
    title: "Counterparty MCP",
    description: "Pay-per-call counterparty checks: OFAC sanctions, SEC red flags, financials, LEI. x402 USDC.",
    version: SERVER_INFO.version,
    websiteUrl: baseUrl,
    repository: { url: "https://github.com/7eeeshan/counterparty-mcp", source: "github" },
    remotes: [{ type: "streamable-http", url: `${baseUrl}/mcp` }],
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const BUY_CSS = `
.buy{background:var(--card);border-radius:12px;padding:18px 20px;margin-top:12px}
.buy .amounts{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 14px;border:0;padding:0}
.buy .amounts label{display:inline-flex}.buy .amounts input{position:absolute;opacity:0;pointer-events:none}
.buy .amounts span{padding:8px 14px;border-radius:999px;border:1px solid var(--muted);cursor:pointer;font-variant-numeric:tabular-nums}
.buy .amounts input:checked+span{background:var(--accent);border-color:var(--accent);color:var(--bg)}
.buy .amounts input:focus-visible+span{outline:2px solid var(--accent);outline-offset:2px}
.buy .pay{display:flex;flex-wrap:wrap;gap:10px}
.buy button{font:inherit;font-weight:600;padding:10px 18px;border-radius:8px;cursor:pointer;border:1px solid var(--accent)}
.buy button.card{background:var(--accent);color:var(--bg)}.buy button.pp{background:transparent;color:var(--accent)}
.buy button:disabled{opacity:.6;cursor:wait}
.buy .key{margin-top:12px;font-size:14px}.buy .key input{font:inherit;font-family:ui-monospace,Menlo,Consolas,monospace;width:100%;max-width:420px;padding:6px 8px;border-radius:6px;border:1px solid var(--muted);background:var(--bg);color:var(--fg)}
.buy .msg{min-height:1.4em;margin:10px 0 0;font-size:14px}`;

const BUY_JS = `
(function(){
  var f=document.getElementById("buyform");if(!f)return;
  var keyIn=document.getElementById("buykey"),msg=document.getElementById("buymsg");
  try{var k=localStorage.getItem("cpk");if(k&&!keyIn.value)keyIn.value=k}catch(e){}
  if(location.search.indexOf("topup=cancelled")>=0)msg.textContent="Checkout cancelled. Nothing was charged.";
  f.addEventListener("submit",function(ev){
    ev.preventDefault();
    var btn=ev.submitter||f.querySelector("button"),method=btn&&btn.value==="paypal"?"paypal":"card";
    var amt=Number((f.querySelector("input[name=amount]:checked")||{}).value||10),key=keyIn.value.trim();
    var all=f.querySelectorAll("button");all.forEach(function(b){b.disabled=true});
    msg.textContent="Opening a secure PayPal checkout\\u2026";
    fetch("/v1/topup",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({amount_usd:amt,method:method,key:key||undefined})})
      .then(function(r){return r.json()})
      .then(function(d){
        var u;try{u=new URL(d.approve_url)}catch(e){}
        if(!u||u.protocol!=="https:"||!/(^|\\.)paypal\\.com$/.test(u.hostname))throw new Error(d.message||"Checkout could not start.");
        if(d.key){try{localStorage.setItem("cpk",d.key)}catch(e){}}
        location.href=u.href;
      })
      .catch(function(e){msg.textContent=e.message||"Checkout could not start. Try again.";all.forEach(function(b){b.disabled=false})});
  });
})();`;

const creditLine = (baseUrl: string) =>
  `- No wallet: buy prepaid credit with a card or PayPal at ${baseUrl}/#buy, then send "Authorization: Bearer cpk_..." on /mcp or /x402/<tool>. Each successful call takes its listed price from the credit; failed calls are free. Check the balance with GET ${baseUrl}/v1/balance.\n`;

function buyHtml(): string {
  const amounts = TOPUP_AMOUNTS_USD.map(
    (a) => `<label><input type="radio" name="amount" value="${a}"${a === 10 ? " checked" : ""}><span>$${a}</span></label>`,
  ).join("");
  return `<h2 id="buy">No crypto wallet? Pay with a card or PayPal</h2>
<form class="buy" id="buyform">
<p>Buy prepaid credit and get an access key. Each successful call takes its listed price from the credit, the same prices as above. Failed calls are free.</p>
<fieldset class="amounts"><legend class="sr">Amount</legend>${amounts}</fieldset>
<div class="pay"><button type="submit" class="card" value="card">Pay with card</button><button type="submit" class="pp" value="paypal">Pay with PayPal</button></div>
<p><small>Card checkout runs on PayPal's secure page; you don't need a PayPal account.</small></p>
<details class="key"><summary>Add credit to a key you already have</summary><p><input id="buykey" name="key" autocomplete="off" spellcheck="false" placeholder="cpk_..." aria-label="Your access key"></p></details>
<p class="msg" id="buymsg" role="status"></p>
</form>
<p>Then connect with your key as a header:</p>
<pre>${esc(JSON.stringify({ mcpServers: { counterparty: { type: "http", url: "BASE/mcp", headers: { Authorization: "Bearer cpk_..." } } } }, null, 2))}</pre>`;
}


/** Human-readable landing page for directory reviewers and developers. */
export function landingHtml(baseUrl: string, network: string, extras: string[] = [], opts: { credits?: boolean } = {}): string {
  const primary = network === "eip155:8453" ? "Base" : network === "eip155:84532" ? "Base Sepolia (testnet)" : network;
  const chain = [primary, ...extras.map((n) => EXTRA_USDC[n]?.label ?? n)].join(", ");
  const rows = (Object.keys(PRICES) as ToolName[])
    .map((t) => `<tr><td><code>${t}</code></td><td>${PRICES[t].usd === 0 ? "Free" : "$" + PRICES[t].usd.toFixed(2)}</td><td>${esc(TOOL_DOCS[t].summary)}</td></tr>`)
    .join("\n");
  const config = esc(JSON.stringify({ mcpServers: { counterparty: { type: "http", url: `${baseUrl}/mcp` } } }, null, 2));
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Counterparty MCP: pay-per-call due diligence for AI agents</title>
<meta name="description" content="OFAC sanctions screening, SEC red-flag filings, financials and LEI checks for AI agents. Pay per call in USDC via x402.">
<link rel="icon" href="/icon.png">
<style>
:root{color-scheme:light dark;--fg:#14213d;--muted:#5c677d;--bg:#fff;--card:#f4f6fa;--accent:#0f2b5c}
@media (prefers-color-scheme:dark){:root{--fg:#e8ecf3;--muted:#9aa5b8;--bg:#0d1420;--card:#162033;--accent:#8fb4ff}}
body{font:16px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--fg);background:var(--bg);margin:0}
main{max-width:860px;margin:0 auto;padding:40px 20px 60px}
header{display:flex;gap:16px;align-items:center}header img{width:56px;height:56px;border-radius:12px}
h1{font-size:28px;margin:0}h2{font-size:19px;margin-top:36px}p.lead{color:var(--muted);font-size:18px}
table{width:100%;border-collapse:collapse;font-size:15px}td,th{text-align:left;padding:10px 8px;border-bottom:1px solid var(--card);vertical-align:top}
td:nth-child(2){white-space:nowrap;font-variant-numeric:tabular-nums}
pre,code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:14px}pre{background:var(--card);padding:14px;border-radius:8px;overflow:auto}
a{color:var(--accent)}ul{padding-left:20px}small{color:var(--muted)}
.cta{background:var(--card);border-radius:12px;padding:14px 18px}.cta a{text-decoration:none}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}${opts.credits ? BUY_CSS : ""}
</style></head><body><main>
<header><img src="/icon.png" alt=""><div><h1>Counterparty MCP</h1><small>Remote MCP server · Streamable HTTP · x402 payments on ${esc(chain)}</small></div></header>
<p class="lead">Before your agent pays, onboards or signs with a company, check it. Sanctions, SEC red flags, financials and LEI status from official public data, paid per call${opts.credits ? ": in USDC with no account, or from prepaid credit bought with a card or PayPal" : " in USDC. No account or API key"}.</p>
<p class="cta"><a href="/check"><b>Check a company in your browser →</b></a> Free sanctions screen, full brief for $${PRICES.counterparty_brief.usd.toFixed(2)}.</p>
<h2>Tools and prices</h2>
<table><thead><tr><th>Tool</th><th>Price</th><th>What it returns</th></tr></thead><tbody>
${rows}
</tbody></table>
<p><small>You're only charged when a call succeeds. Retrying with the same payment never charges twice. Basic tools include a few free trial calls a day.</small></p>
${opts.credits ? buyHtml().replace("BASE/mcp", esc(baseUrl) + "/mcp") : ""}
<h2>Connect</h2>
<p>Endpoint: <code>${esc(baseUrl)}/mcp</code></p>
<pre>${config}</pre>
<p>Paid tools follow the x402 MCP transport: an unpaid call returns a payment challenge, and an x402-capable client signs a USDC authorization and retries.</p>
<h2>Pay from Claude, Cursor or any assistant</h2>
<ol>
<li>Add the endpoint above to your assistant. <code>resolve_company</code> is free, and basic tools include a few free trial calls a day.</li>
<li>To pay for more, also add <a href="https://github.com/coinbase/payments-mcp">Coinbase Payments MCP</a> (<code>npx @coinbase/payments-mcp</code>) or <a href="https://docs.cdp.coinbase.com/ai-agents/coinbase-for-agents/wallet-mcp">Coinbase Wallet MCP</a>, and fund it with a few dollars of USDC on Base.</li>
<li>Ask your assistant, for example: <em>"Screen Rosneft for sanctions and give me a counterparty brief on AAPL."</em> It pays cents per call from that wallet.</li>
</ol>
<h2>For agents and developers</h2>
<ul>
<li><a href="/llms.txt">llms.txt</a> and <a href="/llms-full.txt">llms-full.txt</a>: tool docs for agents</li>
<li><a href="/pricing.json">pricing.json</a>: machine-readable prices</li>
<li><a href="/.well-known/mcp/server.json">server.json</a>: listed in the official MCP Registry as <code>io.github.7eeeshan/counterparty-mcp</code></li>
<li><a href="https://glama.ai/mcp/connectors/io.github.7eeeshan/counterparty-mcp">Glama connector listing</a>: health checks and tool scores</li>
</ul>
<h2>Data and limits</h2>
<p>Data comes from the U.S. Treasury OFAC SDN list, SEC EDGAR and GLEIF. Results are informational screening, not legal advice; confirm potential matches against the cited source. Rate limit: 60 requests a minute per client.</p>
${opts.credits ? `<script>${BUY_JS}</script>` : ""}
</main></body></html>`;
}
