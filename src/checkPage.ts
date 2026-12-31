/**
 * /check: a page where a person (not an agent) can check a company in the browser.
 * A free sanctions screen runs on the MCP endpoint's daily trial; the full due-diligence brief is
 * paid from prepaid card/PayPal credit kept in this browser (localStorage "cpk"), through the
 * same /x402/counterparty_brief route agents use, and only when the person presses its button.
 * Every completed screen can be printed or downloaded as a dated record, because people who screen
 * companies need to show what was checked, against which lists, and when.
 * Results are written with textContent only.
 */
import { PRICES } from "./pricing";
import { pageMeta } from "./discovery";
import { band, listWords, LOOK_CSS } from "./look";
import { guideLinks } from "./guides";
import { BATCH_MAX_NAMES } from "./data/screening";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const CHECK_JS = `(function(){
  var f=document.getElementById("checkform"),q=document.getElementById("q"),out=document.getElementById("out"),go=document.getElementById("go");
  var credits=f.getAttribute("data-credits")==="1",price=f.getAttribute("data-price");
  function key(){try{return localStorage.getItem("cpk")}catch(e){return null}}
  function el(t,txt,cls){var e=document.createElement(t);if(txt!==undefined)e.textContent=txt;if(cls)e.className=cls;return e}
  function link(href,txt){if(!/^https:\\/\\//.test(href||""))return el("span",txt);var a=el("a",txt);a.href=href;a.rel="noopener noreferrer";a.target="_blank";return a}
  // The answer in one line, in traffic-light colours, with words as well as colour.
  function verdict(c,kind,big,small){var v=el("div",undefined,"ver "+kind);v.setAttribute("role","status");v.appendChild(el("b",big));v.appendChild(el("span",small));c.appendChild(v)}
  function card(title){var c=el("section",undefined,"res");c.appendChild(el("h3",title));out.appendChild(c);return c}
  function rpc(name,args){
    return fetch("/mcp",{method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream","mcp-protocol-version":"2025-06-18"},
      body:JSON.stringify({jsonrpc:"2.0",id:Date.now(),method:"tools/call",params:{name:name,arguments:args}})}).then(function(r){return r.json()});
  }
  function parse(res){var r=res&&res.result;if(!r)return{error:"failed"};if(r.structuredContent&&r.structuredContent.x402Version)return{paywall:true};
    try{return JSON.parse(r.content[0].text)}catch(e){return{error:"failed"}}}
  function showHits(c,hits){
    var ul=el("ul");hits.forEach(function(h){var li=el("li");li.appendChild(el("b",h.primary_name||h.matched_name));
      li.appendChild(el("span"," (match "+Math.round((h.score||0)*100)+"%, "+(h.programs||[]).join(", ")+") "));li.appendChild(el("span",(h.list||"OFAC list")+": "));li.appendChild(link(h.source_url,"official record"));ul.appendChild(li)});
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
      var s=d.summary||{};verdict(c,s.likely_match?"stop":s.review?"look":"clear",s.likely_match?s.likely_match+" likely match"+(s.likely_match>1?"es":""):s.review?s.review+" to look at":"No matches found",(s.likely_match||0)+" likely, "+(s.review||0)+" to look at, "+(s.clear||0)+" with no match.");
      var t=el("table"),out=[["Name checked","Result","Closest listed name","Match","Programs","List","Official record"]];
      (d.results||[]).forEach(function(r){var h=(r.top_hits||[])[0]||{};var tr=el("tr");tr.appendChild(el("th",r.name));
        var td=el("td");td.appendChild(el("b",r.not_checked?"Not checked":WORDS[r.decision]||r.decision));if(r.not_checked)td.appendChild(el("span",": "+r.not_checked));if(h.primary_name){td.appendChild(el("span",": "+h.primary_name+" ("+Math.round((h.score||0)*100)+"%) "));td.appendChild(link(h.source_url,h.list||"official record"))}
        tr.appendChild(td);t.appendChild(tr);
        out.push([r.name,r.not_checked?"Not checked":WORDS[r.decision]||r.decision,h.primary_name||"",h.primary_name?Math.round((h.score||0)*100)+"%":"",(h.programs||[]).join("; "),h.list||"",h.source_url||""])});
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
    p.appendChild(el("p","Made at "+location.host+"/check from official public lists. Informational screening, not legal advice. A possible match must be confirmed against the official record."));
  }
  function upsell(c){
    var p=el("p");p.appendChild(el("span","If it files with the US SEC, the full brief ($"+price+") adds red-flag filings, late filings, financial ratios, LEI status and parents, with evidence links. "));
    if(credits){p.appendChild(link(location.origin+"/#buy","Buy $5 of credit by card or PayPal"));p.appendChild(el("span"," (about "+Math.floor(5/Number(price))+" briefs), then come back here."))}
    else p.appendChild(el("span","Pay per call in USDC from any x402 wallet."));
    c.appendChild(p);
  }
  function brief(name){
    var k=key(),c=card("Is it listed on a US stock market?");
    if(!k){upsell(c);return}
    // Paid from the visitor's credit, so it never starts by itself: they press the button first.
    var about=el("p","For companies that file with the US SEC: red-flag filings, late filings, financial ratios, LEI status and parents, with evidence links. If there is no such company, it costs nothing.");c.appendChild(about);
    var b=el("button","Run the brief for $"+price);b.type="button";c.appendChild(b);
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
    var c=card("Sanctions check: "+name),offer=true;c.appendChild(el("p","Checking every list..."));
    // "type" is sent even though it is the default: the bare example call is kept for payment directories and never free.
    rpc("screen_sanctions",{name:name,type:"any"}).then(parse).then(function(d){
      c.lastChild.remove();
      if(d.paywall){offer=false;more(c,name)}else offer=result(c,name,d);
    }).catch(function(){offer=false;c.lastChild.textContent="The check didn't go through. Look at your connection and press Check free again."}).then(function(){go.disabled=false;if(offer)brief(name)});
  });
  // Shows one finished check. False when nothing was checked, so nothing more should be sold for that name.
  function result(c,name,d){
    if(d.error==="invalid_arguments"&&d.message){verdict(c,"look","Not checked",d.message);return false}
    if(d.error){c.appendChild(el("p","The check could not run right now. Try again in a minute."));return false}
    if(d.potential_match){var strong=d.decision==="likely_match";verdict(c,strong?"stop":"look",strong?"Stop. Likely match":"Look closer. Possible match","Don't pay or sign until you have compared the details with the official record.");showHits(c,d.hits||[]);record(c,name,d)}
    else{verdict(c,"clear","No match found","“"+name+"” is not on the lists below. Keep the record, and check the owners too.");record(c,name,d)}
    return true;
  }
  // The free checks are used up: carry on from credit, on a press, with the price on the button.
  function more(c,name){
    var k=key(),one=f.getAttribute("data-one");
    c.appendChild(el("p","You've used today's free checks. Come back tomorrow, or carry on now for $"+one+" a check."));
    if(!k){if(credits)c.appendChild(link(location.origin+"/#buy","Buy $5 of credit by card or PayPal"));
      c.appendChild(el("p",credits?"That is "+Math.floor(5/Number(one)+1e-9)+" checks. One payment, no subscription.":"Pay per check in USDC from any x402 wallet."));return}
    var b=el("button","Check "+(name.length>40?name.slice(0,39)+"…":name)+" for $"+one);b.type="button";c.appendChild(b);
    b.onclick=function(){b.disabled=true;
      fetch("/x402/screen_sanctions?name="+encodeURIComponent(name),{headers:{authorization:"Bearer "+k}}).then(function(r){return r.json().then(function(d){return{s:r.status,d:d}})}).then(function(x){
        var d=x.d||{};
        if(d.error==="insufficient_credit"||d.error==="unknown_api_key"){b.remove();c.appendChild(el("p",d.message||"There is no credit left on this key. You have not been charged."));c.appendChild(link(location.origin+"/#buy","Add credit"));return}
        if(x.s!==200&&d.error!=="invalid_arguments"){b.disabled=false;c.appendChild(el("p","The check could not run. You have not been charged. Try again in a minute."));return}
        c.textContent="";c.appendChild(el("h3","Sanctions check: "+name));result(c,name,d);
      }).catch(function(){b.disabled=false;c.appendChild(el("p","Network error. Your balance on the home page shows whether this check was charged."))})};
  }
  [].forEach.call(document.querySelectorAll("[data-try]"),function(b){b.onclick=function(){q.value=b.getAttribute("data-try");go.click()}});
  // A name typed on a guide page arrives in the address: fill it in and run the free check.
  var given=(new URLSearchParams(location.search).get("name")||"").trim().slice(0,200);
  if(given.length>1){q.value=given;history.replaceState(null,"",location.pathname);go.click()}
})();`;

export function checkHtml(baseUrl: string, opts: { credits?: boolean; lists?: readonly string[] } = {}): string {
  const w = listWords(opts.lists);
  const title = `Free sanctions check: ${w.short} list${w.short === "US" ? "" : "s"}, no sign-up`;
  const desc = `Check a supplier, client or person against the ${w.short} sanctions lists, free and with no sign-up. See the reason for each match and keep a dated record.`;
  const example = (n: string) => `<button type="button" data-try="${n}">${n}</button>`;
  const price = PRICES.counterparty_brief.usd.toFixed(2);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${desc}">
${pageMeta(baseUrl, "/check", title, desc)}
<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "WebApplication", name: "Free sanctions check", url: `${baseUrl}/check`, applicationCategory: "BusinessApplication", operatingSystem: "Any", description: desc, offers: { "@type": "Offer", price: "0", priceCurrency: "USD" } })}</script>
<link rel="icon" href="/icon.png">
<style>${LOOK_CSS}
main{padding:28px 0 60px}h2{font-size:clamp(24px,3.4vw,32px);line-height:1.15;letter-spacing:-.02em;margin:52px 0 6px}
.res{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:18px 22px 18px;margin-top:18px;overflow-wrap:anywhere}.res h3{font-size:18px;margin:0 0 10px}
.ver{color:#fff;border-radius:14px;padding:18px 22px;margin:4px 0 14px}.ver b{display:block;font-size:clamp(26px,4.4vw,38px);line-height:1.1;letter-spacing:-.02em;font-weight:820}.ver span{display:block;margin-top:6px;font-size:16px}
.ver.clear{background:var(--ok)}.ver.look{background:var(--warn)}.ver.stop{background:var(--bad)}
.lvl{font-weight:750}
pre{font:13px ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;word-break:break-word;max-height:360px;overflow:auto}
small{color:var(--muted)}main .go{margin:4px 10px 4px 0}
.res button:not(.ghost){font:inherit;font-weight:780;background:var(--go);color:var(--go-ink);border:0;border-radius:11px;padding:12px 22px;min-height:48px;cursor:pointer}
button.ghost{font:inherit;font-weight:650;background:transparent;color:var(--accent);border:2px solid var(--accent);border-radius:11px;padding:9px 16px;min-height:44px;cursor:pointer;margin:0 10px 8px 0}
.rec{border-top:1px solid var(--line);margin-top:12px;padding-top:6px}
.rec table,#printrec table{border-collapse:collapse;width:100%}.rec th,.rec td{text-align:left;padding:6px 12px 6px 0;font-size:15.5px;vertical-align:top}.rec th{color:var(--muted);font-weight:550;width:38%}
.acts{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:10px 0 4px}.acts .ghost{margin:0}
textarea{width:100%;font:inherit;padding:14px 16px;border-radius:14px;border:2px solid var(--line);background:var(--bg);color:var(--fg)}textarea:focus{outline:none;border-color:var(--accent)}
.pts{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:0;padding:0;margin:26px 0 0;list-style:none;border-top:3px solid var(--fg)}.pts li{padding:14px 20px 0 0;color:var(--muted)}.pts b{display:block;color:var(--fg);font-size:18px}
#printrec{display:none}
@media print{body{background:#fff;color:#000}main>*:not(#printrec){display:none}#printrec{display:block}#printrec th,#printrec td{text-align:left;border-bottom:1px solid #999;padding:8px 12px 8px 0;vertical-align:top;word-break:break-word}#printrec th{width:30%}}
</style></head><body>
${band("Is this company under sanctions?", `Type a name. In seconds you see whether it is on the ${w.long} lists, why it matched, and a dated record to keep.`, `<form id="checkform" class="ask" data-credits="${opts.credits ? "1" : "0"}" data-price="${esc(price)}" data-one="${PRICES.screen_sanctions.usd.toFixed(2)}">
<input id="q" name="q" required minlength="2" maxlength="200" autocomplete="off" placeholder="Company or person" aria-label="Company or person name">
<button id="go" class="go" type="submit">Check free</button>
</form>
<p class="under">No sign-up. A few free checks a day. Try ${example("Rosneft")} or ${example("Apple Inc")}</p>`)}
<main class="in">
<div id="out" aria-live="polite"></div>
<ul class="pts"><li><b>Official lists</b>${w.long}. Every match links to the official source.</li><li><b>Proof you checked</b>Print or download a record with the lists, when they were loaded and the time of your check.</li><li><b>Pay only for more</b>A few checks a day are free. After that it is $${PRICES.screen_sanctions.usd.toFixed(2)} a check, with no subscription.</li></ul>
<h2 id="list">Check a list of suppliers</h2>
<p>Paste up to ${BATCH_MAX_NAMES} names, one on each line. You get one record for all of them, with the names that need a look at the top.</p>
<form id="listform" data-max="${BATCH_MAX_NAMES}" data-price="${PRICES.screen_sanctions_batch.usd.toFixed(2)}">
<textarea id="names" rows="5" aria-label="Names, one on each line" placeholder="Acme Trading LLC&#10;Globex Corporation"></textarea>
<div class="acts"><button id="listgo" class="go" type="submit">Check the list for $${PRICES.screen_sanctions_batch.usd.toFixed(2)}</button><span id="count" aria-live="polite"></span></div>
</form>
<div id="listout" aria-live="polite"></div>
<p>Help: ${guideLinks()}</p>
<section id="printrec"></section>
<p><small>Informational screening from official public data (sanctions lists named in each record, SEC EDGAR, GLEIF), not legal advice. A few free checks a day per visitor. Paid checks and briefs come from prepaid credit stored in this browser; one that fails costs nothing. Agents and developers: see <a href="/">the API and MCP docs</a>.</small></p>
<script>${CHECK_JS}</script>
</main></body></html>`;
}
