/**
 * Agent-discovery documents, generated from PRICES so pricing can never drift between
 * code, llms.txt, and registry metadata. Served at /llms.txt, /llms-full.txt, /pricing.json,
 * /.well-known/mcp/server.json. `npm run gen:docs` also writes them to ./public for registries.
 */
import { EXTRA_USDC, acceptedRequirements } from "./payments/x402";
import type { Env } from "./env";
import { GUIDES, GUIDES_UPDATED, guideLinks } from "./guides";
import { listWords } from "./look";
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
    summary: "Fuzzy-screen a person/organization name and aliases against the U.S. OFAC SDN and Consolidated (non-SDN) lists, plus the UN Security Council, UK and EU sanctions lists when they are loaded (lists_screened names the lists each result covered). Returns a clear / review / likely_match decision with a recommended action, and scored matches, each explained in plain words, with programs and official source links. Pass previous_hit_ids to re-screen and get a change summary.",
    args: '{"name": "Acme Trading LLC", "type": "entity", "threshold": 0.88}',
    example: "Is 'Rosneft' on the OFAC SDN list?",
  },
  screen_sanctions_batch: {
    summary: "Screen up to 25 names (a supplier, customer or payee list) against the OFAC SDN and non-SDN lists, plus the UN, UK and EU lists when they are loaded, in one call: overall decision, counts, and per-name decisions with explained top matches, attention-needing names first.",
    args: '{"names": ["Rosneft", "Acme Trading LLC", "Globex Corporation"], "type": "entity"}',
    example: "Screen these 20 new suppliers for sanctions before we pay them.",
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
    summary: "One-call due-diligence brief: resolve + SEC profile + red-flag 8-Ks + filing timeliness + financial ratios + OFAC screening of current and former names + LEI status, with risk flags and evidence links. format \"report\" adds a Markdown report ready to paste into a doc or print to PDF.",
    args: '{"query": "Tesla", "format": "report"}',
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

> Pay-per-call counterparty due-diligence tools for AI agents: OFAC SDN and non-SDN sanctions screening (one name or a list of up to 25, with an explained clear / review / likely_match decision), SEC EDGAR filings with red-flag 8-K detection, XBRL annual financials, GLEIF LEI records, and a one-call counterparty brief (JSON or a ready-to-share Markdown report). No account or API key: paid tools settle per call in USDC via x402.

- MCP endpoint (Streamable HTTP, stateless): ${baseUrl}/mcp
- Payment: x402 v2 MCP transport, scheme "exact", USDC on ${[network, ...extras].join(" or ")} (the PaymentRequired accepts[] lists one option per network; pay on any one). Unpaid calls to paid tools return isError=true with a PaymentRequired object; retry with params._meta["x402/payment"].
- Idempotent: retrying the same tool + arguments with the same signed payment returns the original result and does not charge again.
${opts.credits ? creditLine(baseUrl) : ""}- You are only charged when the tool succeeds. Upstream errors return isError without settlement.
- Data sources: U.S. Treasury OFAC SDN and Consolidated (non-SDN) lists, UN Security Council, UK and EU sanctions lists when loaded (each result names the lists it covered), SEC EDGAR APIs, GLEIF LEI API (all public, official).
- Not legal advice; potential matches must be confirmed against the cited source.

## Tools

${rows}

## Docs

- [Full tool reference with schemas and examples](${baseUrl}/llms-full.txt)
- [Machine-readable pricing](${baseUrl}/pricing.json)
- [MCP registry metadata](${baseUrl}/.well-known/mcp/server.json)
`;
}

/** Copy-paste setup for the common clients (also shown on the landing page). */
export function setupSnippets(baseUrl: string) {
  const mcp = `${baseUrl}/mcp`;
  const rpc = (name: string, args: Record<string, unknown>) => JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  return [
    { id: "claude-code", label: "Claude Code", lang: "bash", code: `claude mcp add --transport http counterparty ${mcp}` },
    {
      id: "claude-desktop",
      label: "Claude Desktop",
      lang: "text",
      code: `Settings > Connectors > Add custom connector\nName: Counterparty\nURL:  ${mcp}`,
    },
    { id: "cursor", label: "Cursor", lang: "json", code: `// .cursor/mcp.json\n${JSON.stringify({ mcpServers: { counterparty: { url: mcp } } }, null, 2)}` },
    {
      id: "curl",
      label: "curl",
      lang: "bash",
      code: `# Free: find a company\ncurl -s ${mcp} \\\n  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \\\n  -d '${rpc("resolve_company", { query: "Tesla" })}'\n\n# Paid over plain HTTP x402: an unpaid GET returns 402 + PAYMENT-REQUIRED\ncurl -i '${baseUrl}/x402/screen_sanctions?name=Rosneft'`,
    },
    {
      id: "python",
      label: "Python",
      lang: "python",
      code: `import requests\n\nr = requests.post(\n    "${mcp}",\n    headers={"accept": "application/json, text/event-stream"},\n    # With prepaid credit, add: "authorization": "Bearer cpk_..."\n    json=${rpc("screen_sanctions_batch", { names: ["Rosneft", "Acme Trading LLC"] })},\n)\nprint(r.json()["result"]["content"][0]["text"])`,
    },
  ];
}

function setupText(baseUrl: string): string {
  return setupSnippets(baseUrl)
    .map((s) => `${s.label}:\n\n\`\`\`${s.lang}\n${s.code}\n\`\`\``)
    .join("\n\n");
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

${setupText(baseUrl)}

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

function buyHtml(baseUrl: string): string {
  const amounts = TOPUP_AMOUNTS_USD.map(
    (a) => `<label><input type="radio" name="amount" value="${a}"${a === 10 ? " checked" : ""}><span>$${a}</span></label>`,
  ).join("");
  return `<h3 id="buy">No crypto wallet? Pay with a card or PayPal</h3>
<form class="buy" id="buyform">
<p>Buy prepaid credit and get an access key. Each successful call takes its listed price from the credit, the same prices as above. Failed calls are free.</p>
<fieldset class="amounts"><legend class="sr">Amount</legend>${amounts}</fieldset>
<div class="pay"><button type="submit" class="card" value="card">Pay with card</button><button type="submit" class="pp" value="paypal">Pay with PayPal</button></div>
<p><small>Card checkout runs on PayPal's secure page; you don't need a PayPal account. One payment, no subscription. A question before or after you buy? <a href="mailto:7eeshan.22@gmail.com?subject=Counterparty%20MCP">7eeshan.22@gmail.com</a></small></p>
<details class="key"><summary>Add credit to a key you already have</summary><p><input id="buykey" name="key" autocomplete="off" spellcheck="false" placeholder="cpk_..." aria-label="Your access key"></p></details>
<p class="msg" id="buymsg" role="status"></p>
</form>
<p>Then connect with your key as a header:</p>
<pre>${esc(JSON.stringify({ mcpServers: { counterparty: { type: "http", url: `${baseUrl}/mcp`, headers: { Authorization: "Bearer cpk_..." } } } }, null, 2))}</pre>`;
}


const PAGE_CSS = `
:root{color-scheme:light dark;--fg:#0f1b33;--muted:#53607a;--bg:#ffffff;--card:#f3f6fb;--line:#dfe5ef;--accent:#1a4fd6;--accent-fg:#fff;--ok:#0d7a43;--warn:#9a5b00;--bad:#b42318;--hero:linear-gradient(135deg,#0c1f4a 0%,#1a4fd6 60%,#2f7cf6 100%)}
@media (prefers-color-scheme:dark){:root{--fg:#e9eef7;--muted:#a3aec2;--bg:#0b1220;--card:#131d31;--line:#24314b;--accent:#8fb4ff;--accent-fg:#0b1220;--ok:#5fd39a;--warn:#f3b95f;--bad:#ff8a80;--hero:linear-gradient(135deg,#0a1630 0%,#15306e 60%,#1f4fb0 100%)}}
*{box-sizing:border-box}
body{font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--fg);background:var(--bg);margin:0}
a{color:var(--accent)}a:hover{text-decoration-thickness:2px}
:focus-visible{outline:3px solid var(--accent);outline-offset:2px;border-radius:4px}
.skip{position:absolute;left:-9999px;top:8px;background:var(--bg);padding:8px 12px;border-radius:6px;z-index:10}.skip:focus{left:8px}
.wrap{max-width:1040px;margin:0 auto;padding:0 20px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
nav.top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 0;flex-wrap:wrap}
nav.top .brand{display:flex;align-items:center;gap:10px;font-weight:700;color:#fff;text-decoration:none}
nav.top img{width:32px;height:32px;border-radius:8px}
nav.top ul{display:flex;gap:4px;list-style:none;margin:0;padding:0;flex-wrap:wrap}
nav.top ul a{color:#dbe6ff;text-decoration:none;padding:8px 10px;border-radius:6px;display:inline-block}nav.top ul a:hover{background:rgba(255,255,255,.12)}
.hero{background:radial-gradient(900px 480px at 88% -10%,#3a5bff 0,transparent 62%),linear-gradient(160deg,#0a1130 0,#14238a 100%);color:#fff;padding-bottom:56px}
.hero .ask{display:flex;background:#fff;border-radius:16px;padding:8px;max-width:720px;margin:0 0 18px;box-shadow:0 22px 50px -18px rgba(0,0,0,.6)}.hero .ask input{flex:1 1 200px;min-width:0;border:0;background:transparent;color:#0f1833;font:600 19px/1.3 system-ui,-apple-system,"Segoe UI",sans-serif;padding:14px 16px}.hero .ask input::placeholder{color:#5f6b84;font-weight:450}.hero .ask input:focus{outline:none}.hero .ask:focus-within{outline:4px solid #ffd60a;outline-offset:2px}
@media (max-width:560px){.hero .ask{flex-direction:column;gap:6px}.hero .ask input{flex:none;width:100%}}
.hero h1{font-size:clamp(38px,7.4vw,76px);line-height:1;margin:34px 0 16px;max-width:900px;letter-spacing:-.036em;font-weight:830;text-wrap:balance}
.hero p.lead{font-size:clamp(17px,2.2vw,20px);color:#dbe6ff;max-width:700px;margin:0 0 26px}
.hero .top2{display:grid;grid-template-columns:minmax(0,1fr);gap:34px;align-items:center}
@media (min-width:940px){.hero .top2{grid-template-columns:minmax(0,1.35fr) minmax(0,.8fr);gap:52px}.hero .top2 h1{font-size:clamp(48px,5.6vw,68px)}}
.slip{margin:0;background:#fff;color:#0f1833;border-radius:6px;box-shadow:0 30px 60px -22px rgba(0,0,0,.7);padding:20px 22px 0;font-size:16px;overflow:hidden}
.slip dl{display:grid;grid-template-columns:auto 1fr;gap:0;margin:0}.slip dt,.slip dd{margin:0;padding:9px 0;border-bottom:1.5px dashed #c6cfe4}.slip dt{color:#51607c;padding-right:18px}.slip dd{font-weight:650;text-align:right;font-variant-numeric:tabular-nums}
.slip .no{background:#b3151b;color:#fff;margin:18px -22px 0;padding:16px 22px 12px}.slip .no b{display:block;font-size:29px;line-height:1.1;letter-spacing:-.02em;font-weight:820}.slip .no span{display:block;margin-top:6px;font-size:15px}
.slip figcaption{background:#b3151b;color:#ffe3e4;font-size:13.5px;margin:0 -22px;padding:0 22px 14px}
.cost{width:100%;border-collapse:collapse;margin:6px 0 20px}.cost th,.cost td{text-align:left;vertical-align:top;padding:14px 16px 14px 0;border-bottom:1px solid var(--line)}.cost th{font-weight:700;width:30%}.cost td:last-child{font-weight:750;text-align:right;padding-right:0;width:24%}.cost tr:first-child>*{border-top:3px solid var(--fg)}
@media (max-width:560px){.cost th{width:auto}.cost td:nth-child(2){display:none}.cost td:last-child{width:auto}}
.cta{display:flex;gap:12px;flex-wrap:wrap}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:10px 20px;border-radius:10px;font:inherit;font-weight:600;text-decoration:none;cursor:pointer;border:2px solid transparent}
.btn.primary{background:#ffd60a;color:#141000;font-weight:780;font-size:18px;padding:12px 26px}.btn.primary:hover{background:#ffe352}.btn.ghost{border-color:rgba(255,255,255,.6);color:#fff;background:transparent}.btn.line{border-color:var(--accent);color:var(--accent)}
.badges{display:flex;flex-wrap:wrap;gap:8px;margin:28px 0 0;padding:0;list-style:none}
.badges li{background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.22);padding:6px 12px;border-radius:999px;font-size:14px}
main section{padding:44px 0 8px}
h2{font-size:clamp(22px,3vw,28px);margin:0 0 8px;letter-spacing:-.01em}
.sub{color:var(--muted);margin:0 0 22px;max-width:720px}
.grid{display:grid;gap:16px;grid-template-columns:repeat(auto-fill,minmax(270px,1fr))}
.tool{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px 20px}
.tool h3{margin:0 0 6px;font-size:17px;display:flex;justify-content:space-between;gap:10px;align-items:baseline;flex-wrap:wrap}
.tool h3 code{font-size:15px}.tool p{margin:0;color:var(--muted);font-size:15px}
.price{font-variant-numeric:tabular-nums;font-weight:700;font-size:14px;padding:2px 10px;border-radius:999px;background:var(--bg);border:1px solid var(--line);white-space:nowrap}
.tag{display:inline-block;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);margin-top:10px}
.steps{counter-reset:s;list-style:none;padding:0;display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(240px,1fr))}
.steps li{counter-increment:s;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px 20px 18px 62px;position:relative}
.steps li::before{content:counter(s);position:absolute;left:18px;top:16px;width:30px;height:30px;border-radius:50%;background:var(--accent);color:var(--accent-fg);display:grid;place-items:center;font-weight:700}
.try{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px}
.try form{display:flex;gap:10px;flex-wrap:wrap}
.try label{flex-basis:100%;font-weight:600}
.try input{flex:1 1 260px;min-height:44px;font:inherit;padding:8px 12px;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--fg)}
.try button,.buy button,.copy{font:inherit;font-weight:600;min-height:44px;padding:8px 16px;border-radius:10px;cursor:pointer;border:2px solid var(--accent)}
.try button{background:var(--accent);color:var(--accent-fg)}.try button.alt{background:transparent;color:var(--accent)}
.try button:disabled{opacity:.6;cursor:wait}
.out{margin-top:16px;min-height:1.6em}
.out table{width:100%;border-collapse:collapse;font-size:15px;margin-top:8px}.out td,.out th{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:top}
.verdict{display:inline-block;font-weight:700;padding:4px 12px;border-radius:999px;border:2px solid currentColor}
.verdict.clear{color:var(--ok)}.verdict.review{color:var(--warn)}.verdict.likely_match{color:var(--bad)}
.tabs [role=tablist]{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:-1px}
.tabs [role=tab]{font:inherit;min-height:44px;padding:8px 14px;border:1px solid var(--line);border-bottom:0;border-radius:10px 10px 0 0;background:transparent;color:var(--fg);cursor:pointer}
.tabs [role=tab][aria-selected=true]{background:var(--card);font-weight:700}
.tabs [role=tabpanel]{background:var(--card);border:1px solid var(--line);border-radius:0 12px 12px 12px;padding:14px;position:relative}
.tabs [role=tabpanel] h3{margin:0 0 8px;font-size:15px}
pre,code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:14px}
pre{background:var(--bg);border:1px solid var(--line);padding:14px;border-radius:10px;overflow:auto;margin:0}
.copy{position:absolute;top:14px;right:14px;min-height:36px;padding:4px 12px;background:var(--bg);color:var(--accent);font-size:14px}
footer{border-top:1px solid var(--line);margin-top:48px;padding:24px 0 40px;color:var(--muted);font-size:14px}
small{color:var(--muted)}
@media (prefers-reduced-motion:no-preference){.btn,.tool{transition:transform .15s ease}.tool:hover{transform:translateY(-2px)}}
@media (max-width:560px){.copy{position:static;margin-top:8px}}`;

const BUY_CSS = `
.buy{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px 20px;margin-top:12px}
.buy .amounts{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 14px;border:0;padding:0}
.buy .amounts label{display:inline-flex}.buy .amounts input{position:absolute;opacity:0;pointer-events:none}
.buy .amounts span{min-height:44px;display:inline-flex;align-items:center;padding:8px 16px;border-radius:999px;border:1px solid var(--muted);cursor:pointer;font-variant-numeric:tabular-nums}
.buy .amounts input:checked+span{background:var(--accent);border-color:var(--accent);color:var(--accent-fg)}
.buy .amounts input:focus-visible+span{outline:3px solid var(--accent);outline-offset:2px}
.buy .pay{display:flex;flex-wrap:wrap;gap:10px}
.buy button.card{background:#ffd60a;border-color:#ffd60a;color:#141000;font-size:17px;padding:10px 24px}.buy button.pp{background:transparent;color:var(--accent)}
.buy button:disabled{opacity:.6;cursor:wait}
.buy .key{margin-top:12px;font-size:14px}.buy .key input{font:inherit;font-family:ui-monospace,Menlo,Consolas,monospace;width:100%;max-width:420px;padding:8px;border-radius:8px;border:1px solid var(--muted);background:var(--bg);color:var(--fg)}
.buy .msg{min-height:1.4em;margin:10px 0 0;font-size:14px}`;

/**
 * Try-it box, setup tabs and copy buttons. Results are built with createElement/textContent only,
 * so nothing a data source returns is ever parsed as HTML. Calls only this server's /mcp.
 */
const PAGE_JS = `
(function(){
  var form=document.getElementById("tryform");
  if(form){
    var input=document.getElementById("tryq"),out=document.getElementById("tryout");
    var el=function(t,txt,cls){var e=document.createElement(t);if(txt!=null)e.textContent=txt;if(cls)e.className=cls;return e};
    var table=function(heads,rows){var t=el("table"),h=el("tr");heads.forEach(function(x){h.appendChild(el("th",x))});var th=el("thead");th.appendChild(h);t.appendChild(th);var b=el("tbody");rows.forEach(function(r){var tr=el("tr");r.forEach(function(c){var td=el("td");if(c&&c.nodeType)td.appendChild(c);else td.textContent=c==null?"":String(c);tr.appendChild(td)});b.appendChild(tr)});t.appendChild(b);return t};
    var link=function(u,txt){var a=el("a",txt);if(/^https:\\/\\//.test(u||""))a.href=u;a.rel="noopener";return a};
    var show=function(nodes){out.replaceChildren.apply(out,nodes)};
    var render=function(tool,d,r){
      if(r&&r.structuredContent&&r.structuredContent.x402Version){var p=el("p","No free call is left today from this network. To keep going, connect a wallet or buy prepaid credit (see Pricing), or use the free company search.");return show([p])}
      if(r&&r.isError){return show([el("p",(d&&d.message)||"That didn't work. You have not been charged; try again.")])}
      if(tool==="resolve_company"){
        var c=(d&&d.candidates)||[];
        if(!c.length)return show([el("p","No SEC-registered company found. Try a ticker (e.g. TSLA) or the legal name.")]);
        return show([el("p",c.length+" SEC registrant"+(c.length>1?"s":"")+" found. Use the CIK with the paid tools for filings, financials and a full brief."),table(["Company","Ticker","CIK","Match"],c.map(function(x){return[x.name,x.ticker||"",x.cik,Math.round((x.score||x.match_score||0)*100)+"%"]}))]);
      }
      var label={clear:"Clear: no potential match",review:"Review: possible match",likely_match:"Likely match: do not proceed"}[d.decision]||d.decision;
      var nodes=[el("p",null),el("p",d.recommended_action||"")];nodes[0].appendChild(el("span",label,"verdict "+d.decision));
      if((d.hits||[]).length)nodes.push(table(["Listed name","List","Score","Why"],d.hits.slice(0,5).map(function(h){return[link(h.source_url,h.matched_name),h.list||"OFAC SDN",Math.round(h.score*100)+"%",(h.explanation&&h.explanation.summary)||""]})));
      var lists=(d.lists_screened||[]).map(function(l){return l.list+" ("+l.entries+")"}).join(", ");
      nodes.push(el("p","Screened "+(lists||"OFAC")+" at "+(d.screened_at||"")+(r&&r._meta&&r._meta["trial/remaining-today"]!=null?". Free trial calls left today: "+r._meta["trial/remaining-today"]:"")+".","small"));
      show(nodes);
    };
    form.addEventListener("submit",function(ev){
      ev.preventDefault();
      var btn=ev.submitter||form.querySelector("button"),tool=btn.getAttribute("data-tool")||"resolve_company",q=input.value.trim();
      if(q.length<2){show([el("p","Type at least two characters.")]);input.focus();return}
      var args=tool==="resolve_company"?{query:q,limit:5}:{name:q,type:"any"};
      var all=form.querySelectorAll("button");all.forEach(function(b){b.disabled=true});
      show([el("p","Checking\\u2026")]);
      fetch("/mcp",{method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:tool,arguments:args}})})
        .then(function(res){return res.json()})
        .then(function(j){var r=j&&j.result,d=null;try{d=JSON.parse(r.content[0].text)}catch(e){}if(!r)throw new Error((j&&j.error&&j.error.message)||"failed");render(tool,d,r)})
        .catch(function(){show([el("p","The check could not run just now. Try again in a minute.")])})
        .finally(function(){all.forEach(function(b){b.disabled=false})});
    });
  }
  var tabs=[].slice.call(document.querySelectorAll("[role=tab]"));
  var select=function(t,focus){tabs.forEach(function(x){var on=x===t;x.setAttribute("aria-selected",on?"true":"false");x.tabIndex=on?0:-1;document.getElementById(x.getAttribute("aria-controls")).hidden=!on});if(focus)t.focus()};
  tabs.forEach(function(t,i){
    t.addEventListener("click",function(){select(t)});
    t.addEventListener("keydown",function(e){var k=e.key,n=k==="ArrowRight"?i+1:k==="ArrowLeft"?i-1:k==="Home"?0:k==="End"?tabs.length-1:null;if(n===null)return;e.preventDefault();select(tabs[(n+tabs.length)%tabs.length],true)});
  });
  if(tabs.length)select(tabs[0]);
  document.querySelectorAll("button.copy").forEach(function(b){
    b.hidden=!(navigator.clipboard&&navigator.clipboard.writeText);
    b.addEventListener("click",function(){var pre=document.getElementById(b.getAttribute("data-copy"));navigator.clipboard.writeText(pre.textContent).then(function(){b.textContent="Copied";setTimeout(function(){b.textContent="Copy"},1600)})});
  });
})();`;

/** Human-readable landing page for developers, buyers and directory reviewers. */
export function landingHtml(baseUrl: string, network: string, extras: string[] = [], opts: { credits?: boolean; trialPerDay?: number; lists?: readonly string[] } = {}): string {
  const w = listWords(opts.lists);
  const primary = network === "eip155:8453" ? "Base" : network === "eip155:84532" ? "Base Sepolia (testnet)" : network;
  const chain = [primary, ...extras.map((n) => EXTRA_USDC[n]?.label ?? n)].join(", ");
  const trial = opts.trialPerDay ?? 0;
  const tools = (Object.keys(PRICES) as ToolName[]).sort((a, b) => PRICES[a].usd - PRICES[b].usd);
  const cards = tools
    .map((t) => {
      const p = PRICES[t];
      const tag = p.usd === 0 ? "Free, always" : p.trialEligible && trial > 0 ? "Free trial calls daily" : p.tier === "premium" ? "Premium" : "Basic";
      return `<li class="tool"><h3><code>${t}</code><span class="price">${p.usd === 0 ? "Free" : "$" + p.usd.toFixed(2)}</span></h3><p>${esc(TOOL_DOCS[t].summary)}</p><span class="tag">${tag}</span></li>`;
    })
    .join("\n");
  const snippets = setupSnippets(baseUrl);
  const tabs = snippets.map((s, i) => `<button type="button" role="tab" id="tab-${s.id}" aria-controls="panel-${s.id}" aria-selected="${i === 0}">${esc(s.label)}</button>`).join("");
  const panels = snippets
    .map((s) => `<div role="tabpanel" id="panel-${s.id}" aria-labelledby="tab-${s.id}" tabindex="0"><h3>${esc(s.label)}</h3><pre id="code-${s.id}"><code>${esc(s.code)}</code></pre><button type="button" class="copy" data-copy="code-${s.id}" hidden>Copy</button></div>`)
    .join("\n");
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sanctions and company checks for people and AI agents | Counterparty MCP</title>
<meta name="description" content="Check a company or person against the ${w.short} sanctions lists before you pay. See why each name matched and keep a dated record. Free, no sign-up.">
${pageMeta(baseUrl, "/", "Know who you're about to pay: free sanctions check", "Sanctions lists with a reason for every match, whole supplier lists, SEC red flags, financials and LEI ownership. Free to try.")}
<meta name="theme-color" content="#0c1f4a">
<link rel="icon" href="/icon.png">
<style>${PAGE_CSS}${opts.credits ? BUY_CSS : ""}</style></head><body>
<a class="skip" href="#main">Skip to content</a>
<header class="hero"><div class="wrap">
<nav class="top" aria-label="Main"><a class="brand" href="/"><img src="/icon.png" alt="" width="32" height="32">Counterparty MCP</a>
<ul><li><a href="/check">Check a name</a></li><li><a href="#tools">Tools</a></li><li><a href="#connect">Connect</a></li><li><a href="#cost">Prices</a></li><li><a href="/llms-full.txt">Docs</a></li></ul></nav>
<div class="top2"><div>
<h1>Know who you're about to pay.</h1>
<p class="lead">Type a company or a person. In seconds you see whether they are on the ${w.short} sanctions lists, why the name matched, and a dated record to keep.</p>
<form class="ask" action="/check" method="get"><input name="name" required minlength="2" maxlength="200" placeholder="Company or person" aria-label="Company or person name to check"><button class="btn primary" type="submit">Check free</button></form>
<div class="cta"><a class="btn ghost" href="/check#list">Check a whole list</a><a class="btn ghost" href="#cost">See prices</a></div>
</div>
<figure class="slip"><dl><dt>Pay to</dt><dd>Vostok Example Trading</dd><dt>For</dt><dd>40 pallets of tiles</dd><dt>Amount</dt><dd>USD 48,200.00</dd></dl>
<div class="no"><b>Stop. Likely match</b><span>This supplier is on a sanctions list.</span></div>
<figcaption>An example with a made-up company.</figcaption></figure>
</div>
<ul class="badges" aria-label="Highlights"><li>${w.short} sanctions lists</li><li>Free to start, no sign-up</li><li>Pay per check, no subscription</li><li>Works in Claude, Cursor and any MCP client</li></ul>
</div></header>
<main id="main" class="wrap">
<section id="cost" aria-labelledby="cost-h">
<h2 id="cost-h">What a check costs</h2>
<table class="cost">
<tr><th scope="row">One name</th><td>The answer, the reason for each match, and a record to print or download.</td><td>${trial > 0 ? `${trial} free a day, then ` : ""}$${PRICES.screen_sanctions.usd.toFixed(2)}</td></tr>
<tr><th scope="row">A list of up to 25</th><td>Paste your suppliers. The names that need a look come first.</td><td>$${PRICES.screen_sanctions_batch.usd.toFixed(2)}</td></tr>
<tr><th scope="row">A brief on a US-listed company</th><td>Red-flag filings, late filings, financial ratios, and who owns whom.</td><td>$${PRICES.counterparty_brief.usd.toFixed(2)}</td></tr>
</table>
<div class="cta"><a class="btn primary" href="/check">Check a name free</a>${opts.credits ? `<a class="btn line" href="#buy">Buy $5 of credit</a>` : ""}</div>
</section>
<section id="try" aria-labelledby="try-h">
<h2 id="try-h">For AI agents and developers: try a call</h2>
<p class="sub">Search SEC registrants for free${trial > 0 ? `, or run a real sanctions screen with one of your ${trial} free trial calls today` : ""}. No wallet, key or signup.</p>
<div class="try"><form id="tryform">
<label for="tryq">Company or person name</label>
<input id="tryq" name="q" required minlength="2" maxlength="200" autocomplete="off" placeholder="e.g. Rosneft Oil, Tesla, Acme Trading LLC">
<button type="submit" data-tool="resolve_company">Find company (free)</button>${trial > 0 ? `
<button type="submit" class="alt" data-tool="screen_sanctions">Screen for sanctions (free trial)</button>` : ""}
</form>
<div class="out" id="tryout" aria-live="polite"></div></div>
</section>
<section aria-labelledby="how-h">
<h2 id="how-h">How it works</h2>
<ol class="steps">
<li><strong>Connect</strong><br>Add one URL to Claude, Cursor or your agent. Nothing to install.</li>
<li><strong>Ask</strong><br><em>"Screen these 20 suppliers for sanctions and give me a brief on Acme."</em></li>
<li><strong>Decide</strong><br>Get clear / review / likely match, the reason for every hit and links to the official record.</li>
</ol>
</section>
<section id="tools" aria-labelledby="tools-h">
<h2 id="tools-h">Tools and prices</h2>
<p class="sub">You pay only when a call succeeds, and retrying with the same payment never charges twice.</p>
<ul class="grid" style="list-style:none;padding:0;margin:0">
${cards}
</ul>
</section>
<section id="connect" aria-labelledby="connect-h">
<h2 id="connect-h">Connect</h2>
<p class="sub">Endpoint: <code>${esc(baseUrl)}/mcp</code> (Streamable HTTP, stateless). Paid tools follow the x402 MCP transport; every paid tool is also a plain HTTP x402 endpoint at <code>/x402/&lt;tool&gt;</code>.</p>
<div class="tabs"><div role="tablist" aria-label="Setup instructions">${tabs}</div>
${panels}
</div>
</section>
<section id="pay" aria-labelledby="pay-h">
<h2 id="pay-h">How to pay</h2>
<ol class="steps">
<li><strong>Free first</strong><br><code>resolve_company</code> is always free${trial > 0 ? `, and basic tools include ${trial} free calls a day` : ""}.</li>
<li><strong>Crypto wallet</strong><br>Add <a href="https://github.com/coinbase/payments-mcp">Coinbase Payments MCP</a> or <a href="https://docs.cdp.coinbase.com/ai-agents/coinbase-for-agents/wallet-mcp">Coinbase Wallet MCP</a> with a few dollars of USDC on ${esc(chain)}. Your assistant pays cents per call.</li>
${opts.credits ? `<li><strong>Card or PayPal</strong><br>Buy prepaid credit below and add the access key to your connection.</li>` : ""}
</ol>
${opts.credits ? buyHtml(baseUrl) : ""}
</section>
<section aria-labelledby="dev-h">
<h2 id="dev-h">Files for agents and developers</h2>
<ul>
<li><a href="/llms.txt">llms.txt</a> and <a href="/llms-full.txt">llms-full.txt</a>: tool docs for agents</li>
<li><a href="/pricing.json">pricing.json</a> and <a href="/.well-known/x402">/.well-known/x402</a>: machine-readable prices</li>
<li><a href="/.well-known/mcp/server.json">server.json</a>: listed in the official MCP Registry as <code>io.github.7eeeshan/counterparty-mcp</code></li>
<li><a href="https://glama.ai/mcp/connectors/io.github.7eeeshan/counterparty-mcp">Glama connector listing</a>: health checks and tool scores</li>
</ul>
</section>
</main>
<footer><div class="wrap">
<p>Data: ${w.long} sanctions lists, SEC EDGAR, GLEIF. Results are informational screening, not legal advice; confirm potential matches against the cited source. Guides: ${guideLinks()}. Rate limit: 60 requests a minute per client.</p>
</div></footer>
<script>${PAGE_JS}</script>
${opts.credits ? `<script>${BUY_JS}</script>` : ""}
</body></html>`;
}

/** Search engines: the two pages people can use, and nothing that takes calls or payments. */
export function robotsTxt(base: string): string {
  return `User-agent: *\nAllow: /\nDisallow: /mcp\nDisallow: /x402\nDisallow: /v1/\n\nSitemap: ${base}/sitemap.xml\n`;
}

export function sitemapXml(base: string): string {
  const urls = ["/", "/check", ...Object.keys(GUIDES)].map((p) => `<url><loc>${base}${p}</loc>${p in GUIDES ? `<lastmod>${GUIDES_UPDATED}</lastmod>` : ""}</url>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>\n`;
}

/** Canonical address and link-preview tags, shared by the public pages. */
export function pageMeta(base: string, path: string, title: string, description: string): string {
  return `<link rel="canonical" href="${base}${path}"><meta property="og:type" content="website"><meta property="og:site_name" content="Counterparty MCP"><meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:url" content="${base}${path}"><meta property="og:image" content="${base}/share.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">`;
}
