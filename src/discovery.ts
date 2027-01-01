/**
 * Agent-discovery documents, generated from PRICES so pricing can never drift between
 * code, llms.txt, and registry metadata. Served at /llms.txt, /llms-full.txt, /pricing.json,
 * /.well-known/mcp/server.json. `npm run gen:docs` also writes them to ./public for registries.
 */
import { EXTRA_USDC, acceptedRequirements } from "./payments/x402";
import type { Env } from "./env";
import { BATCH_MAX_NAMES } from "./data/screening";
import { foot, GUIDES, GUIDES_UPDATED } from "./guides";
import { listWords, LOOK_CSS, nav } from "./look";
import { chequeHtml, fileHtml, askHtml, ibanHtml, listHtml, mailHtml, signsHtml, toolsEnd } from "./payCheck";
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

function buyHtml(): string {
  const amounts = TOPUP_AMOUNTS_USD.map(
    (a) => `<label><input type="radio" name="amount" value="${a}"${a === 10 ? " checked" : ""}><span>$${a}</span></label>`,
  ).join("");
  return `<div class="buy" id="buy"><div><h3>Buy credit once. Use it when you need it.</h3>
<p>Each check that works takes its listed price from your credit. One that fails is free. One payment, no subscription.</p>
<p class="small">A question before or after you buy? <a href="mailto:7eeshan.22@gmail.com?subject=Counterparty%20MCP">7eeshan.22@gmail.com</a></p></div>
<form id="buyform">
<fieldset class="amounts"><legend class="sr">Amount</legend>${amounts}</fieldset>
<div class="acts"><button type="submit" class="btn" value="card">Pay with card</button><button type="submit" class="btn line" value="paypal">Pay with PayPal</button></div>
<p class="small">Card checkout runs on PayPal's secure page. You don't need a PayPal account.</p>
<details class="key"><summary>Add credit to a key you already have</summary><p><input id="buykey" name="key" autocomplete="off" spellcheck="false" placeholder="cpk_..." aria-label="Your access key"></p></details>
<p class="msg" id="buymsg" role="status"></p>
</form></div>`;
}

/** What only the home page needs: the developer part, on the dark band. */
const DEV_CSS = `
.dev{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:34px 60px;margin-top:38px}.dev h3{margin-bottom:12px}.dev p{margin-top:10px}.dev .wide{grid-column:1/-1}
.try form{display:flex;gap:12px;flex-wrap:wrap}.try label{flex-basis:100%;font-weight:600}.try .acts{width:100%}
.out{margin-top:16px;min-height:1.6em}.out table{width:100%;border-collapse:collapse;font-size:16px;margin-top:10px}.out td,.out th{text-align:left;padding:8px 10px 8px 0;border-bottom:1px solid #6d4c7f;vertical-align:top}
.verdict{display:inline-block;font-weight:750;padding:5px 13px;border-radius:4px;background:#fff}.verdict.clear{color:var(--clear)}.verdict.review{color:var(--look)}.verdict.likely_match{color:var(--stop)}
.tabs [role=tablist]{display:flex;gap:4px 22px;flex-wrap:wrap}.tabs [role=tab]{font:650 17px/1.2 var(--text);min-height:46px;padding:0;border:0;border-bottom:4px solid transparent;background:transparent;color:#dccbe6;cursor:pointer}.tabs [role=tab]:hover{color:#fff}.tabs [role=tab][aria-selected=true]{color:#fff;border-color:var(--saf)}
.tabs [role=tabpanel]{position:relative;margin-top:14px}.tabs [role=tabpanel] h3{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
pre,code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:15px}pre{background:#1a0724;color:#f3e9f8;padding:18px 20px;border-radius:5px;overflow:auto;margin:0;line-height:1.6}
.copy{font:650 15.5px/1.2 var(--text);position:absolute;top:9px;right:9px;min-height:44px;padding:6px 16px;background:var(--saf);color:var(--ink);border:0;border-radius:4px;cursor:pointer}
.tools li{display:grid;grid-template-columns:minmax(0,230px) minmax(0,1fr) auto;gap:4px 28px;padding:15px 0;border-top:1px solid #6d4c7f}.tools code{font-weight:700;font-size:16px}.tools p{margin:0;color:#dccbe6;font-size:16.5px}.price{font-weight:750;font-variant-numeric:tabular-nums}
@media (max-width:980px){.dev{grid-template-columns:minmax(0,1fr)}}@media (max-width:680px){.copy{position:static;margin-top:10px}.tools li{grid-template-columns:minmax(0,1fr) auto}.tools p{grid-column:1/-1;grid-row:2}}`;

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

/** The home page: three checks anyone can use at once, then prices, then what developers and agents need. */
export function landingHtml(baseUrl: string, network: string, extras: string[] = [], opts: { credits?: boolean; trialPerDay?: number; lists?: readonly string[] } = {}): string {
  const w = listWords(opts.lists);
  const primary = network === "eip155:8453" ? "Base" : network === "eip155:84532" ? "Base Sepolia (testnet)" : network;
  const chain = [primary, ...extras.map((n) => EXTRA_USDC[n]?.label ?? n)].join(", ");
  const trial = opts.trialPerDay ?? 0;
  const usd = (t: ToolName) => `$${PRICES[t].usd.toFixed(2)}`;
  const tools = (Object.keys(PRICES) as ToolName[]).sort((a, b) => PRICES[a].usd - PRICES[b].usd);
  const rows = tools
    .map((t) => `<li><code>${t}</code><p>${esc(TOOL_DOCS[t].summary)}${PRICES[t].usd > 0 && PRICES[t].trialEligible && trial > 0 ? " Free trial calls daily." : ""}</p><span class="price">${PRICES[t].usd === 0 ? "Free" : usd(t)}</span></li>`)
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
<meta name="theme-color" content="#f6bb2f">
<link rel="icon" href="/icon.png"><link rel="preload" href="/fonts/besley.woff2" as="font" type="font/woff2" crossorigin>
<style>${LOOK_CSS}${DEV_CSS}</style></head><body>
<a class="skip" href="#main">Skip to content</a>
<header class="saf hero"><div class="in">${nav()}
<div class="top"><h1>Know who you’re about to pay.</h1>
<p>Write the name. The answer is stamped across the cheque: on a sanctions list, worth a closer look, or clear. ${trial > 0 ? `${trial} free checks a day, no sign-up.` : "No sign-up."}</p></div>
<div id="main" style="padding-bottom:64px">${chequeHtml(opts)}</div>
</div></header>
<main>
<section class="sec lil" aria-labelledby="two-h"><div class="in">
<h2 id="two-h">A clean name isn't enough. Check the invoice</h2>
<p class="sub">A real supplier's name can sit above a thief's bank details. Check both here, free, as often as you like.</p>
<div class="two at">${ibanHtml()}${signsHtml()}</div>
${fileHtml()}
</div></section>
<section class="sec" aria-labelledby="mail-h"><div class="in">
<h2 id="mail-h">Four giveaways in one short email</h2>
<p class="sub">A changed bank account often arrives like this.</p>
<div class="two at">${mailHtml()}${askHtml()}</div>
</div></section>
<section class="sec lil" id="list" aria-labelledby="list-h"><div class="in">
<h2 id="list-h">Check every supplier in one go</h2>
<p class="sub">Paste up to ${BATCH_MAX_NAMES} names. The ones that need a look come first, and one record covers them all.</p>
${listHtml(opts)}
</div></section>
<section class="sec" id="cost" aria-labelledby="cost-h"><div class="in">
<h2 id="cost-h">Small change, and only when you need more</h2>
<p class="sub">No subscription and nothing to cancel.</p>
<div class="notes">
<div class="note"><span class="huge">${usd("screen_sanctions")}</span><h3>One name</h3><p>The answer, the reason for each match, and a record to keep.</p>${trial > 0 ? `<p class="free">Your first ${trial} each day are free</p>` : ""}</div>
<div class="note"><span class="huge">${usd("screen_sanctions_batch")}</span><h3>A list of up to ${BATCH_MAX_NAMES}</h3><p>Paste your suppliers and get one record for all of them.</p><p class="free">Less than a cent a name</p></div>
<div class="note"><span class="huge">${usd("counterparty_brief")}</span><h3>A brief on a US-listed company</h3><p>Red-flag filings, late filings, financial ratios, and who owns whom.</p><p class="free">Free if there is no such company</p></div>
</div>
${opts.credits ? buyHtml() : ""}
</div></section>
<section class="sec lil" aria-labelledby="guides-h"><div class="in">
<h2 id="guides-h">When you want to read up first</h2>
<ul class="guides" style="margin-top:30px">${Object.entries(GUIDES).map(([p, g]) => `<li><a href="${p}"><b>${esc(g.h1)}</b><span>${esc(g.card)}</span></a></li>`).join("")}</ul>
</div></section>
<section class="sec dark" id="developers" aria-labelledby="dev-h"><div class="in">
<h2 id="dev-h">For AI agents and developers</h2>
<p class="sub">Add one address to Claude, Cursor or your own agent, then ask: “Screen these 20 suppliers and give me a brief on Acme.” You pay only when a call succeeds, and a retry with the same payment never charges twice.</p>
<div class="dev">
<div class="wide" id="connect"><h3>Connect</h3><div class="tabs"><div role="tablist" aria-label="Setup instructions">${tabs}</div>
${panels}
</div><p><small>Address: <code>${esc(baseUrl)}/mcp</code> (Streamable HTTP, stateless). Paid tools follow the x402 MCP transport, and each is also a plain HTTP x402 endpoint at <code>/x402/&lt;tool&gt;</code>.</small></p></div>
<div class="try" id="try"><h3>Try a call</h3><form id="tryform">
<label for="tryq">Company or person name</label>
<input id="tryq" name="q" required minlength="2" maxlength="200" autocomplete="off" value="Tesla">
<div class="acts"><button type="submit" class="btn gold sm" data-tool="resolve_company">Find company (free)</button>${trial > 0 ? `
<button type="submit" class="btn line sm" data-tool="screen_sanctions">Screen for sanctions (free trial)</button>` : ""}</div>
</form>
<div class="out" id="tryout" aria-live="polite"></div></div>
<div id="pay"><h3>How an agent pays</h3>
<p><b>Free first.</b> <code>resolve_company</code> is always free${trial > 0 ? `, and basic tools include ${trial} free calls a day` : ""}.</p>
<p><b>Crypto wallet.</b> Add <a href="https://github.com/coinbase/payments-mcp">Coinbase Payments MCP</a> or <a href="https://docs.cdp.coinbase.com/ai-agents/coinbase-for-agents/wallet-mcp">Coinbase Wallet MCP</a> with a few dollars of USDC on ${esc(chain)}. Your assistant pays cents per call.</p>
${opts.credits ? `<p><b>Card or PayPal.</b> <a href="#buy">Buy credit</a>, then send your key as a header:</p>
<pre>${esc(JSON.stringify({ mcpServers: { counterparty: { type: "http", url: `${baseUrl}/mcp`, headers: { Authorization: "Bearer cpk_..." } } } }, null, 2))}</pre>` : ""}</div>
<div class="wide" id="tools"><h3>Tools and prices</h3><ul class="tools">
${rows}
</ul></div>
<div class="wide"><h3>Files</h3>
<p><a href="/llms.txt">llms.txt</a> and <a href="/llms-full.txt">llms-full.txt</a>: tool docs for agents. <a href="/pricing.json">pricing.json</a> and <a href="/.well-known/x402">/.well-known/x402</a>: machine-readable prices. <a href="/.well-known/mcp/server.json">server.json</a>: listed in the official MCP Registry as <code>io.github.7eeeshan/counterparty-mcp</code>. <a href="https://glama.ai/mcp/connectors/io.github.7eeeshan/counterparty-mcp">Glama connector listing</a>: health checks and tool scores. 60 requests a minute per client.</p></div>
</div>
</div></section>
</main>
${foot(w.long)}
${toolsEnd()}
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
