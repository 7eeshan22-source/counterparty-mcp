/**
 * /check: a page where a person (not an agent) can check a company in the browser.
 * A free OFAC screen runs on the MCP endpoint's daily trial; the full due-diligence brief is
 * paid from prepaid card/PayPal credit kept in this browser (localStorage "cpk"), through the
 * same /x402/counterparty_brief route agents use. Results are written with textContent only.
 */
import { PRICES } from "./pricing";
import { pageMeta } from "./discovery";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const CHECK_JS = `(function(){
  var f=document.getElementById("checkform"),q=document.getElementById("q"),out=document.getElementById("out"),go=document.getElementById("go");
  var credits=f.getAttribute("data-credits")==="1",price=f.getAttribute("data-price");
  function key(){try{return localStorage.getItem("cpk")}catch(e){return null}}
  function el(t,txt,cls){var e=document.createElement(t);if(txt!==undefined)e.textContent=txt;if(cls)e.className=cls;return e}
  function link(href,txt){if(!/^https:\\/\\//.test(href||""))return el("span",txt);var a=el("a",txt);a.href=href;a.rel="noopener noreferrer";a.target="_blank";return a}
  function card(title){var c=el("section",undefined,"res");c.appendChild(el("h3",title));out.appendChild(c);return c}
  function rpc(name,args){
    return fetch("/mcp",{method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream","mcp-protocol-version":"2025-06-18"},
      body:JSON.stringify({jsonrpc:"2.0",id:Date.now(),method:"tools/call",params:{name:name,arguments:args}})}).then(function(r){return r.json()});
  }
  function parse(res){var r=res&&res.result;if(!r)return{error:"failed"};if(r.structuredContent&&r.structuredContent.x402Version)return{paywall:true};
    try{return JSON.parse(r.content[0].text)}catch(e){return{error:"failed"}}}
  function showHits(c,hits){
    var ul=el("ul");hits.forEach(function(h){var li=el("li");li.appendChild(el("b",h.primary_name||h.matched_name));
      li.appendChild(el("span"," (match "+Math.round((h.score||0)*100)+"%, "+(h.programs||[]).join(", ")+") "));li.appendChild(link(h.source_url,"Treasury record"));ul.appendChild(li)});
    c.appendChild(ul);
  }
  function upsell(c){
    var p=el("p");p.appendChild(el("span","The full brief ($"+price+") adds SEC red-flag filings, late filings, financial ratios, LEI status and parents, with evidence links. "));
    if(credits){p.appendChild(link(location.origin+"/#buy","Buy $5 of credit by card or PayPal"));p.appendChild(el("span"," (about "+Math.floor(5/Number(price))+" briefs), then come back here."))}
    else p.appendChild(el("span","Pay per call in USDC from any x402 wallet."));
    c.appendChild(p);
  }
  function brief(name){
    var k=key(),c=card("Full due-diligence brief");
    if(!k){upsell(c);return}
    c.appendChild(el("p","Running... ($"+price+" from your credit)"));
    fetch("/x402/counterparty_brief?query="+encodeURIComponent(name),{headers:{authorization:"Bearer "+k}}).then(function(r){return r.json().then(function(d){return{s:r.status,d:d}})}).then(function(x){
      c.lastChild.remove();var d=x.d||{};
      if(x.s===404){c.appendChild(el("p","No SEC-registered company matched that name, so there is no full brief for it. You have not been charged."));return}
      if(x.s!==200){c.appendChild(el("p",d.message||"The brief could not run. You have not been charged."));if(d.error==="insufficient_credit"||d.error==="unknown_api_key")upsell(c);return}
      var lvl=d.risk_level||"low";c.appendChild(el("p","Risk level: "+lvl.toUpperCase(),"lvl "+lvl));
      if(d.resolved)c.appendChild(el("p","Matched: "+(d.resolved.name||d.resolved.title||"")+(d.resolved.ticker?" ("+d.resolved.ticker+")":"")+(d.resolved.cik?", CIK "+d.resolved.cik:"")));
      var fl=d.risk_flags||[];if(!fl.length)c.appendChild(el("p","No risk flags found in the sources checked."));
      else{var ul=el("ul");fl.forEach(function(x){var li=el("li");li.appendChild(el("b",(x.severity||"").toUpperCase()+" "));li.appendChild(el("span",String(x.flag).replace(/_/g," ")+" "));li.appendChild(link(x.evidence,"evidence"));ul.appendChild(li)});c.appendChild(ul)}
      var det=el("details");det.appendChild(el("summary","Full result (JSON)"));det.appendChild(el("pre",JSON.stringify(d,null,2)));c.appendChild(det);
    }).catch(function(){c.lastChild.textContent="Network error. You have not been charged."});
  }
  f.addEventListener("submit",function(e){
    e.preventDefault();var name=q.value.trim();if(name.length<2)return;
    out.textContent="";go.disabled=true;
    var c=card("Free OFAC sanctions screen");c.appendChild(el("p","Checking..."));
    rpc("screen_sanctions",{name:name}).then(parse).then(function(d){
      c.lastChild.remove();
      if(d.paywall){c.appendChild(el("p","You've used today's free screens. The full brief below includes a sanctions screen."))}
      else if(d.error){c.appendChild(el("p","The screen could not run right now. Try again in a minute."))}
      else if(d.potential_match){c.appendChild(el("p","Potential match on the U.S. OFAC SDN list. Confirm against the Treasury record before acting.","lvl high"));showHits(c,d.hits||[])}
      else c.appendChild(el("p","No potential match on the U.S. OFAC SDN list ("+(d.list_size||"all")+" entries checked).","lvl low"));
    }).catch(function(){c.lastChild.textContent="Network error."}).then(function(){go.disabled=false;brief(name)});
  });
})();`;

export function checkHtml(baseUrl: string, opts: { credits?: boolean } = {}): string {
  const price = PRICES.counterparty_brief.usd.toFixed(2);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Free OFAC sanctions check for a company or person · Counterparty MCP</title>
<meta name="description" content="Free OFAC sanctions screen for any company or person, plus a full due-diligence brief (SEC red flags, financials, LEI) for $${price}.">
${pageMeta(baseUrl, "/check", "Free OFAC sanctions check for a company or person", "Type a name and see whether it is on the U.S. sanctions lists, with the reason for each match.")}
<link rel="icon" href="/icon.png">
<style>
:root{color-scheme:light dark;--fg:#14213d;--muted:#5c677d;--bg:#fff;--card:#f4f6fa;--accent:#0f2b5c;--hi:#b42318;--lo:#067647;--mid:#b54708}
@media (prefers-color-scheme:dark){:root{--fg:#e8ecf3;--muted:#9aa5b8;--bg:#0d1420;--card:#162033;--accent:#8fb4ff;--hi:#f97066;--lo:#47cd89;--mid:#fdb022}}
body{font:16px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--fg);background:var(--bg);margin:0}
main{max-width:760px;margin:0 auto;padding:40px 20px 60px}h1{font-size:28px;margin:0 0 6px}p.lead{color:var(--muted);font-size:18px;margin-top:0}
form{display:flex;gap:10px;flex-wrap:wrap;margin:22px 0}
input{flex:1 1 280px;font:inherit;padding:10px 12px;border-radius:8px;border:1px solid var(--muted);background:var(--bg);color:var(--fg)}
button{font:inherit;font-weight:600;padding:10px 20px;border-radius:8px;border:1px solid var(--accent);background:var(--accent);color:var(--bg);cursor:pointer}button:disabled{opacity:.6;cursor:wait}
.res{background:var(--card);border-radius:12px;padding:6px 20px 14px;margin-top:14px}.res h3{font-size:17px}
.lvl{font-weight:700}.lvl.high{color:var(--hi)}.lvl.elevated{color:var(--mid)}.lvl.low{color:var(--lo)}
pre{font:13px ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;word-break:break-word;max-height:360px;overflow:auto}
a{color:var(--accent)}small{color:var(--muted)}
</style></head><body><main>
<p><a href="/">← Counterparty MCP</a></p>
<h1>Check a company before you deal with it</h1>
<p class="lead">Free sanctions screen against the U.S. OFAC SDN list. For $${price}, a full brief: SEC red-flag filings, late filings, financial ratios, LEI status and parent companies, each with an evidence link.</p>
<form id="checkform" data-credits="${opts.credits ? "1" : "0"}" data-price="${esc(price)}">
<input id="q" name="q" required minlength="2" maxlength="200" autocomplete="off" placeholder="Company or person, e.g. Rosneft, Apple, AAPL" aria-label="Company or person name">
<button id="go" type="submit">Check</button>
</form>
<div id="out" aria-live="polite"></div>
<p><small>Informational screening from official public data (U.S. Treasury OFAC, SEC EDGAR, GLEIF), not legal advice. A few free screens a day per visitor. Paid briefs come from prepaid credit stored in this browser; a brief that fails costs nothing. Agents and developers: see <a href="/">the API and MCP docs</a>.</small></p>
<script>${CHECK_JS}</script>
</main></body></html>`;
}
