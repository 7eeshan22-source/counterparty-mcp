/**
 * /check: a page where a person (not an agent) can check a company in the browser.
 * A free OFAC screen runs on the MCP endpoint's daily trial; the full due-diligence brief is
 * paid from prepaid card/PayPal credit kept in this browser (localStorage "cpk"), through the
 * same /x402/counterparty_brief route agents use, and only when the person presses its button.
 * Every completed screen can be printed or downloaded as a dated record, because people who screen
 * companies need to show what was checked, against which lists, and when.
 * Results are written with textContent only.
 */
import { PRICES } from "./pricing";
import { pageMeta } from "./discovery";
import { guideLinks } from "./guides";
import { BATCH_MAX_NAMES } from "./data/screening";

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
  function lists(d){var l=d.lists_screened;if(Array.isArray(l))return l.map(function(x){return typeof x==="string"?x:(x.name||x.list||x.id||"")}).filter(Boolean).join(", ")||"OFAC lists";
    return typeof l==="string"?l:"OFAC lists"}
  function when(iso){var d=iso?new Date(iso):new Date();return isNaN(d)?String(iso):d.toISOString().slice(0,16).replace("T"," ")+" UTC"}
  // The dated record: name checked, result, lists and their load time, time of the check, and every hit.
  function record(c,name,d){
    var at=new Date().toISOString(),hits=d.hits||[];
    var rows=[["Name checked",name],["Result",d.potential_match?"POTENTIAL MATCH: "+hits.length+" to review":"No potential match"],["Checked against",lists(d)],
      ["Entries on the lists",String(d.list_size||"not stated")],["Lists loaded",d.list_loaded_at?when(d.list_loaded_at):"not stated"],["Time of check",when(at)]];
    hits.forEach(function(h,i){rows.push(["Hit "+(i+1),(h.primary_name||h.matched_name)+" ("+Math.round((h.score||0)*100)+"% match; "+((h.programs||[]).join(", ")||"no program stated")+") "+(h.source_url||"")])});
    var box=el("div",undefined,"rec"),t=el("table");
    rows.slice(2,6).forEach(function(x){var tr=el("tr");tr.appendChild(el("th",x[0]));tr.appendChild(el("td",x[1]));t.appendChild(tr)});
    box.appendChild(t);
    var a=el("p",undefined,"acts"),pr=el("button","Print or save as PDF"),dl=el("button","Download record (CSV)");
    pr.type=dl.type="button";pr.className=dl.className="ghost";
    pr.onclick=function(){fillPrint(rows);window.print()};
    dl.onclick=function(){saveCsv(rows,"sanctions-check-"+(name.toLowerCase().replace(/[^a-z0-9]+/g,"-").slice(0,40)||"name")+"-"+at.slice(0,10)+".csv")};
    a.appendChild(pr);a.appendChild(dl);box.appendChild(a);c.appendChild(box);
  }
  function saveCsv(rows,file){
    var cell=function(v){v=String(v);if("=+-@".indexOf(v.charAt(0))>=0)v="'"+v;return '"'+v.split('"').join('""')+'"'};
    var csv="\\uFEFF"+rows.map(function(x){return x.map(cell).join(",")}).join("\\r\\n");
    var l=document.createElement("a");l.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
    l.download=file;l.hidden=true;document.body.appendChild(l);l.click();setTimeout(function(){URL.revokeObjectURL(l.href)},1000)}
  // A list of names in one go. Paid from the visitor's credit, on their press, with the price on the button.
  var WORDS={clear:"No match",review:"Look closer",likely_match:"Likely match"};
  var lf=document.getElementById("listform"),ta=document.getElementById("names"),lc=document.getElementById("count"),lb=document.getElementById("listgo"),lo=document.getElementById("listout");
  var MAX=Number(lf.getAttribute("data-max")),lp=lf.getAttribute("data-price");
  function names(){var seen={};return ta.value.split(/[\\r\\n;]+/).map(function(x){return x.trim()}).filter(function(x){var k=x.toUpperCase();if(x.length<2||seen[k])return false;seen[k]=1;return true})}
  function counted(){var n=names().length;lc.textContent=n>MAX?n+" names. The limit is "+MAX+" at a time, so take out "+(n-MAX)+".":n+" of "+MAX+" names";lb.disabled=!n||n>MAX}
  // Kept for this tab, so the list is still there after a trip to the payment page.
  try{ta.value=sessionStorage.getItem("names")||""}catch(e){}
  ta.addEventListener("input",function(){try{sessionStorage.setItem("names",ta.value)}catch(e){}counted()});counted();
  lf.addEventListener("submit",function(e){
    e.preventDefault();var list=names();if(!list.length||list.length>MAX)return;
    lo.textContent="";var c=el("section",undefined,"res");c.appendChild(el("h3","Your list"));lo.appendChild(c);
    var k=key();
    if(!k){c.appendChild(el("p","This check costs $"+lp+" for up to "+MAX+" names, from prepaid credit. There is no subscription."));
      if(credits)c.appendChild(link(location.origin+"/#buy","Buy $5 of credit by card or PayPal"));
      c.appendChild(el("p","Your names stay in the box, so come back here after you pay. One name at a time is free above."));return}
    lb.disabled=true;var w=el("p","Checking "+list.length+" names... ($"+lp+" from your credit)");c.appendChild(w);
    fetch("/x402/screen_sanctions_batch",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+k},body:JSON.stringify({names:list})}).then(function(r){return r.json().then(function(d){return{s:r.status,d:d}})}).then(function(x){
      w.hidden=true;var d=x.d||{};
      if(x.s!==200){c.appendChild(el("p",d.message||"The list could not be checked. You have not been charged."));if(d.error==="insufficient_credit"||d.error==="unknown_api_key")c.appendChild(link(location.origin+"/#buy","Add credit"));return}
      var s=d.summary||{};c.appendChild(el("p",(s.likely_match||0)+" likely, "+(s.review||0)+" to look at, "+(s.clear||0)+" with no match.","lvl "+(s.likely_match?"high":s.review?"elevated":"low")));
      var t=el("table"),out=[["Name checked","Result","Closest listed name","Match","Programs","Treasury record"]];
      (d.results||[]).forEach(function(r){var h=(r.top_hits||[])[0]||{};var tr=el("tr");tr.appendChild(el("th",r.name));
        var td=el("td");td.appendChild(el("b",WORDS[r.decision]||r.decision));if(h.primary_name){td.appendChild(el("span",": "+h.primary_name+" ("+Math.round((h.score||0)*100)+"%) "));td.appendChild(link(h.source_url,"Treasury record"))}
        tr.appendChild(td);t.appendChild(tr);
        out.push([r.name,WORDS[r.decision]||r.decision,h.primary_name||"",h.primary_name?Math.round((h.score||0)*100)+"%":"",(h.programs||[]).join("; "),h.source_url||""])});
      var box=el("div",undefined,"rec");box.appendChild(t);c.appendChild(box);
      var info=[["Checked against",lists(d)],["Lists loaded",d.list_loaded_at?when(d.list_loaded_at):"not stated"],["Time of check",when(d.screened_at)]];
      info.forEach(function(i){out.push(i)});c.appendChild(el("p",info.map(function(i){return i[0]+": "+i[1]}).join(". ")+"."));
      var b=el("button","Download the record (CSV)");b.type="button";b.className="ghost";b.onclick=function(){saveCsv(out,"sanctions-list-check-"+new Date().toISOString().slice(0,10)+".csv")};c.appendChild(b);
      var p=el("button","Print or save as PDF");p.type="button";p.className="ghost";p.onclick=function(){fillPrint(out.slice(1).map(function(r){return[r[0],r.slice(1).filter(Boolean).join(" · ")]}));window.print()};c.appendChild(p);
    }).catch(function(){w.textContent="Network error. If credit was taken, your balance on the home page shows it."}).then(counted);
  });
  function fillPrint(rows){
    var p=document.getElementById("printrec");p.textContent="";p.appendChild(el("h1","Sanctions screening record"));
    var t=el("table");rows.forEach(function(x){var tr=el("tr");tr.appendChild(el("th",x[0]));tr.appendChild(el("td",x[1]));t.appendChild(tr)});p.appendChild(t);
    p.appendChild(el("p","Checked by: ______________________    Signature: ______________________"));
    p.appendChild(el("p","Made at "+location.host+"/check from U.S. Treasury OFAC data. Informational screening, not legal advice. A potential match must be confirmed against the Treasury record."));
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
    // Paid from the visitor's credit, so it never starts by itself: they press the button first.
    var about=el("p","SEC red-flag filings, late filings, financial ratios, LEI status and parents, with evidence links. If it can't run, it costs nothing.");c.appendChild(about);
    var b=el("button","Run the full brief for $"+price);b.type="button";c.appendChild(b);
    b.onclick=function(){about.hidden=b.hidden=true;runBrief(name,k,c)};
  }
  function runBrief(name,k,c){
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
      else if(d.potential_match){c.appendChild(el("p","Potential match on the U.S. OFAC SDN list. Confirm against the Treasury record before acting.","lvl high"));showHits(c,d.hits||[]);record(c,name,d)}
      else{c.appendChild(el("p","No potential match for “"+name+"” on the U.S. OFAC sanctions lists.","lvl low"));record(c,name,d)}
    }).catch(function(){c.lastChild.textContent="Network error."}).then(function(){go.disabled=false;brief(name)});
  });
  [].forEach.call(document.querySelectorAll("[data-try]"),function(b){b.onclick=function(){q.value=b.getAttribute("data-try");go.click()}});
  // A name typed on a guide page arrives in the address: fill it in and run the free check.
  var given=(new URLSearchParams(location.search).get("name")||"").trim().slice(0,200);
  if(given.length>1){q.value=given;history.replaceState(null,"",location.pathname);go.click()}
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
a{color:var(--accent)}small{color:var(--muted)}[hidden]{display:none!important}
button.ghost{background:transparent;color:var(--accent);font-weight:500;padding:7px 14px;font-size:15px}
.eg{margin:-10px 0 0;color:var(--muted)}.eg button{background:none;border:0;padding:4px 6px;color:var(--accent);font-weight:500;text-decoration:underline}
.rec{border-top:1px solid var(--muted);margin-top:12px;padding-top:6px}
.rec table,#printrec table{border-collapse:collapse;width:100%}.rec th,.rec td{text-align:left;padding:5px 12px 5px 0;font-size:15px;vertical-align:top}.rec th{color:var(--muted);font-weight:500;width:38%}
.acts{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:4px}
textarea{width:100%;box-sizing:border-box;font:inherit;padding:10px 12px;border-radius:8px;border:1px solid var(--muted);background:var(--bg);color:var(--fg)}
h2{font-size:21px;margin:38px 0 4px}#listform{display:block;margin:10px 0}#listform .acts{align-items:center;margin-top:8px}.res .ghost{margin-right:10px}
.pts{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;padding:0;margin:28px 0 0;list-style:none}.pts li{background:var(--card);border-radius:12px;padding:14px 16px}.pts b{display:block}
#printrec{display:none}
@media print{body{background:#fff;color:#000}main>*:not(#printrec){display:none}#printrec{display:block}#printrec th,#printrec td{text-align:left;border-bottom:1px solid #999;padding:8px 12px 8px 0;vertical-align:top;word-break:break-word}#printrec th{width:30%}}
</style></head><body><main>
<p><a href="/">← Counterparty MCP</a></p>
<h1>Check a company before you deal with it</h1>
<p class="lead">Free sanctions check against the U.S. Treasury's OFAC lists, with a dated record you can keep. No sign-up.</p>
<form id="checkform" data-credits="${opts.credits ? "1" : "0"}" data-price="${esc(price)}">
<input id="q" name="q" required minlength="2" maxlength="200" autocomplete="off" placeholder="Company or person, e.g. Rosneft, Apple, AAPL" aria-label="Company or person name">
<button id="go" type="submit">Check</button>
</form>
<p class="eg">Try: <button type="button" data-try="Rosneft">Rosneft</button><button type="button" data-try="Apple Inc">Apple Inc</button></p>
<div id="out" aria-live="polite"></div>
<ul class="pts"><li><b>Official data</b>U.S. Treasury OFAC lists, with a link to the Treasury record for every hit.</li><li><b>Proof you checked</b>Print or download a record with the lists, when they were loaded and the time of your check.</li><li><b>More when you need it</b>A full company brief for $${price}: SEC red flags, late filings, financials, LEI and parents.</li></ul>
<h2 id="list">Check a list of suppliers</h2>
<p>Paste up to ${BATCH_MAX_NAMES} names, one on each line. You get one record for all of them, with the names that need a look at the top.</p>
<form id="listform" data-max="${BATCH_MAX_NAMES}" data-price="${PRICES.screen_sanctions_batch.usd.toFixed(2)}">
<textarea id="names" rows="5" aria-label="Names, one on each line" placeholder="Acme Trading LLC&#10;Globex Corporation"></textarea>
<div class="acts"><button id="listgo" type="submit">Check the list for $${PRICES.screen_sanctions_batch.usd.toFixed(2)}</button><span id="count" aria-live="polite"></span></div>
</form>
<div id="listout" aria-live="polite"></div>
<p>Help: ${guideLinks()}</p>
<section id="printrec"></section>
<p><small>Informational screening from official public data (U.S. Treasury OFAC, SEC EDGAR, GLEIF), not legal advice. A few free screens a day per visitor. Paid briefs come from prepaid credit stored in this browser; a brief that fails costs nothing. Agents and developers: see <a href="/">the API and MCP docs</a>.</small></p>
<script>${CHECK_JS}</script>
</main></body></html>`;
}
