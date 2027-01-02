/**
 * The tools on the public pages, each usable at once and each opening with a made-up example:
 *  - the cheque: one name against the sanctions lists, on the MCP endpoint's free daily calls;
 *  - a list of names, and the company brief, both paid from prepaid credit kept in this browser
 *    (localStorage "cpk") and only when the visitor presses the button that names the price;
 *  - the bank account (IBAN) and warning-sign checks, which run in the page and send nothing.
 * All three checks of one payment can be printed or downloaded as a dated record, because people who
 * check a supplier need to show what was checked, against which lists, and when.
 * Results are written with textContent only.
 */
import { BATCH_MAX_NAMES } from "./data/screening";
import { PRICES } from "./pricing";
import { listWords } from "./look";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Length of an IBAN in each country that uses one (SWIFT IBAN registry, release 102). */
export const IBAN_LENGTH: Record<string, number> = { AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BI: 27, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24, DE: 22, DJ: 27, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FK: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27, GT: 28, HN: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20, LV: 21, LY: 25, MC: 27, MD: 24, ME: 22, MK: 19, MN: 20, MR: 27, MT: 31, MU: 30, NI: 28, NL: 18, NO: 15, OM: 23, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, RU: 33, SA: 24, SC: 31, SD: 18, SE: 24, SI: 19, SK: 24, SM: 27, SO: 23, ST: 25, SV: 28, TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20, YE: 30 };
/** Common places to buy from that have no IBAN of their own. */
const NO_IBAN = ["AF", "AM", "AR", "AU", "BD", "BO", "CL", "CO", "ET", "GH", "KH", "MA", "MM", "NP", "PE", "RW", "UG", "UY", "UZ", "ZM", "CA", "CN", "HK", "ID", "IN", "JP", "KE", "KR", "LK", "MX", "MY", "NG", "NZ", "PH", "SG", "TH", "TW", "TZ", "US", "VN", "ZA"];
const PLACE: Record<string, string> = { XK: "Kosovo", TR: "Türkiye", PS: "Palestine", HK: "Hong Kong", VG: "British Virgin Islands", ST: "São Tomé and Príncipe" };

/** The country picker, in alphabetical order, with the names written by the platform. */
function countries(picked: string): string {
  const dn = new Intl.DisplayNames(["en"], { type: "region" });
  const all = [...Object.keys(IBAN_LENGTH), ...NO_IBAN].map((c): [string, string] => [c, PLACE[c] ?? dn.of(c) ?? c]);
  return all.sort((a, b) => a[1].localeCompare(b[1], "en")).map(([c, n]) => `<option value="${c}"${c === picked ? " selected" : ""}>${esc(n)}</option>`).join("") + `<option value="">Another country</option>`;
}

const TOOLS_JS = String.raw`(function(){
  var $=function(id){return document.getElementById(id)};
  function el(t,txt,cls){var e=document.createElement(t);if(txt!==undefined&&txt!==null)e.textContent=txt;if(cls)e.className=cls;return e}
  function link(href,txt,cls){if(!/^https:\/\//.test(href||""))return el("span",txt);var a=el("a",txt,cls);a.href=href;a.rel="noopener noreferrer";if(href.indexOf(location.origin)!==0)a.target="_blank";return a}
  function btn(txt,cls,fn){var b=el("button",txt,"btn "+cls);b.type="button";b.onclick=fn;return b}
  function key(){try{return localStorage.getItem("cpk")}catch(e){return null}}
  function when(iso){var d=iso?new Date(iso):new Date();return isNaN(d)?String(iso):d.toISOString().slice(0,16).replace("T"," ")+" UTC"}
  // The answer in one line, in traffic-light colours, with words as well as colour.
  function verdict(c,kind,big,small){var v=el("div",undefined,"ver "+kind);v.setAttribute("role","status");v.appendChild(el("b",big));if(small)v.appendChild(el("span",small));c.appendChild(v)}
  function lists(d){var l=d.lists_screened;if(Array.isArray(l))return l.map(function(x){return typeof x==="string"?x:(x.name||x.list||x.id||"")}).filter(Boolean).join(", ")||"OFAC lists";
    return typeof l==="string"?l:"OFAC lists"}
  function slug(s){return s.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,40)||"name"}
  function saveCsv(rows,file){
    var cell=function(v){v=String(v);if("=+-@".indexOf(v.charAt(0))>=0)v="'"+v;return '"'+v.split('"').join('""')+'"'};
    var csv="\uFEFF"+rows.map(function(x){return x.map(cell).join(",")}).join("\r\n");
    var l=document.createElement("a");l.href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
    l.download=file;l.hidden=true;document.body.appendChild(l);l.click();setTimeout(function(){URL.revokeObjectURL(l.href)},1000)}
  function fillPrint(title,parts){
    var p=$("printrec");p.textContent="";p.appendChild(el("h1",title));
    parts.forEach(function(part){if(part[0])p.appendChild(el("h2",part[0]));var t=el("table");part[1].forEach(function(x){var tr=el("tr");tr.appendChild(el("th",x[0]));tr.appendChild(el("td",x[1]));t.appendChild(tr)});p.appendChild(t)});
    p.appendChild(el("p","Checked by: ______________________    Signature: ______________________"));
    p.appendChild(el("p","Made at "+location.host+". Informational checks from official public lists, not legal advice. A possible match must be confirmed against the official record."));
  }

  /* One payment, three checks. Kept only while this page is open. */
  var pay={};
  function keep(part,say,rows){pay[part]=say?{say:say,rows:rows}:null;var b=$("file-"+part);if(b)b.textContent=say||"Not checked yet";
    var any=$("file-print");if(any){var n=["name","bank","signs"].filter(function(k){return pay[k]}).length;any.disabled=!n;any.textContent=n?"Print the record":"Nothing to print yet"}}
  if($("file-print"))$("file-print").onclick=function(){
    var title={name:"1. The name",bank:"2. The bank account",signs:"3. Warning signs"};
    fillPrint("Payment check record",["name","bank","signs"].map(function(k){return[title[k],pay[k]?pay[k].rows:[["Result","Not checked"]]]}).concat([["",[["Record made",when()]]]]));window.print()};

  /* The cheque */
  var f=$("checkform");
  if(f){(function(){
    var q=$("q"),out=$("out"),go=$("go"),stamp=$("stamp");
    var credits=f.getAttribute("data-credits")==="1",price=f.getAttribute("data-price"),one=f.getAttribute("data-one");
    $("c-date").textContent=new Date().toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"});
    var boxes=[].slice.call(document.querySelectorAll("#c-lists li"));
    function code(l){l=String(l||"");return/^UN\b/.test(l)?"UN":/^UK\b/.test(l)?"UK":/^EU\b/.test(l)?"EU":"US"}
    function mark(d){boxes.forEach(function(b){b.className=""});if(!d||!d.lists_screened)return;var seen={},hit={};d.lists_screened.forEach(function(l){seen[code(l.list||l.name||l)]=1});(d.hits||[]).forEach(function(h){hit[code(h.list)]=1});
      boxes.forEach(function(b){var k=b.getAttribute("data-l");b.className=hit[k]?(d.decision==="likely_match"?"hit":"hit maybe"):seen[k]?"ok":""})}
    function press(kind,word){stamp.hidden=!word;if(!word)return;stamp.textContent=word;stamp.className="stamp "+kind;void stamp.offsetWidth;stamp.className="stamp press "+kind}
    function card(title){var c=el("section",undefined,"stub");if(title)c.appendChild(el("h3",title));out.appendChild(c);return c}
    function rpc(name,args){
      return fetch("/mcp",{method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream","mcp-protocol-version":"2025-06-18"},
        body:JSON.stringify({jsonrpc:"2.0",id:Date.now(),method:"tools/call",params:{name:name,arguments:args}})}).then(function(r){return r.json()});
    }
    function parse(res){var r=res&&res.result;if(!r)return{error:"failed"};if(r.structuredContent&&r.structuredContent.x402Version)return{paywall:true};
      try{return JSON.parse(r.content[0].text)}catch(e){return{error:"failed"}}}
    function bare(w){return w.normalize("NFKD").toUpperCase().replace(/[^A-Z0-9]/g,"")}
    // Your words over the listed words. The words in both are filled in.
    function compare(c,name,h){
      var box=el("div",undefined,"hit-one"),x=h.explanation||{},listed=h.matched_name||h.primary_name||"",same={};
      var split=function(s){return String(s).split(/[\s,]+/).filter(function(w){return bare(w)})};
      var mine={};split(name).forEach(function(w){mine[bare(w)]=1});split(listed).forEach(function(w){if(mine[bare(w)])same[bare(w)]=1});
      var dl=el("dl",undefined,"cmp"),row=function(t,s){dl.appendChild(el("dt",t));var d=el("dd");split(s).slice(0,14).forEach(function(w){d.appendChild(el("i",w,same[bare(w)]?"same":""))});dl.appendChild(d)};
      row("You wrote",name);row("On the list",listed);box.appendChild(dl);
      box.appendChild(el("p",Math.round((h.score||0)*100)+"% alike. "+(x.summary||""),"why"));
      if(h.primary_name&&h.primary_name!==listed)box.appendChild(el("p","Another name for "+h.primary_name+".","why"));
      var src=el("p",(h.list||"OFAC list")+((h.programs||[]).length?", "+h.programs.join(", "):"")+". ","why");if(h.source_url)src.appendChild(link(h.source_url,"Open the official record"));box.appendChild(src);c.appendChild(box);
    }
    function steps(c,list){var o=el("ol",undefined,"nexts");list.forEach(function(s){var li=el("li");s.forEach?s.forEach(function(x){li.appendChild(typeof x==="string"?el("span",x):x)}):li.textContent=s;o.appendChild(li)});c.appendChild(o)}
    function here(path,txt){return link(location.origin+path,txt)}
    // The dated record: name checked, result, lists and their load time, time of the check, and every hit.
    function rowsOf(name,d){
      var at=new Date().toISOString(),hits=d.hits||[];
      var rows=[["Name checked",name],["Result",d.potential_match?"POTENTIAL MATCH: "+hits.length+" to review":"No potential match"],["Checked against",lists(d)],
        ["Entries on the lists",String(d.list_size||"not stated")],["Lists loaded",d.list_loaded_at?when(d.list_loaded_at):"not stated"],["Time of check",when(at)]];
      hits.forEach(function(h,i){rows.push(["Hit "+(i+1),(h.primary_name||h.matched_name)+" ("+Math.round((h.score||0)*100)+"% match; "+((h.programs||[]).join(", ")||"no program stated")+") "+(h.source_url||"")])});
      return rows}
    function record(c,name,rows){
      var box=el("div",undefined,"rec"),t=el("table");
      rows.slice(2,6).forEach(function(x){var tr=el("tr");tr.appendChild(el("th",x[0]));tr.appendChild(el("td",x[1]));t.appendChild(tr)});
      box.appendChild(t);var a=el("div",undefined,"acts");
      a.appendChild(btn("Print or save as PDF","line sm",function(){fillPrint("Sanctions screening record",[["",rows]]);window.print()}));
      a.appendChild(btn("Download record (CSV)","line sm",function(){saveCsv(rows,"sanctions-check-"+slug(name)+"-"+new Date().toISOString().slice(0,10)+".csv")}));
      box.appendChild(a);c.appendChild(box);
    }
    function buyLink(txt){return link(location.origin+"/#buy",txt,"btn gold sm")}
    function upsell(c){
      c.appendChild(el("p","If it files with the US SEC, the full brief ($"+price+") adds red-flag filings, late filings, financial ratios, LEI status and parents, with evidence links."));
      if(credits){var a=el("p");a.appendChild(buyLink("Buy $5 of credit"));c.appendChild(a);c.appendChild(el("p","That is about "+Math.floor(5/Number(price))+" briefs, by card or PayPal. Come back here after you pay.","small"))}
      else c.appendChild(el("p","Pay per call in USDC from any x402 wallet."));
    }
    function brief(name){
      var k=key(),c=card("Is it listed on a US stock market?");
      if(!k){upsell(c);return}
      // Paid from the visitor's credit, so it never starts by itself: they press the button first.
      var about=el("p","For companies that file with the US SEC: red-flag filings, late filings, financial ratios, LEI status and parents, with evidence links. If there is no such company, it costs nothing.");c.appendChild(about);
      var p=el("p"),b=btn("Run the brief for $"+price,"gold sm",function(){about.hidden=p.hidden=true;runBrief(name,k,c)});p.appendChild(b);c.appendChild(p);
    }
    function runBrief(name,k,c){
      c.appendChild(el("p","Running... ($"+price+" from your credit)"));
      fetch("/x402/counterparty_brief?query="+encodeURIComponent(name),{headers:{authorization:"Bearer "+k}}).then(function(r){return r.json().then(function(d){return{s:r.status,d:d}})}).then(function(x){
        c.lastChild.remove();var d=x.d||{};
        if(x.s===404){c.appendChild(el("p","No SEC-registered company matched that name, so there is no full brief for it. You have not been charged."));return}
        if(x.s!==200){c.appendChild(el("p",d.message||"The brief could not run. You have not been charged."));if(d.error==="insufficient_credit"||d.error==="unknown_api_key")upsell(c);return}
        var lvl=String(d.risk_level||"low").toLowerCase();verdict(c,lvl==="high"?"stop":lvl==="low"?"clear":"look",lvl.charAt(0).toUpperCase()+lvl.slice(1)+" risk",d.resolved?"Matched: "+(d.resolved.name||d.resolved.title||"")+(d.resolved.ticker?" ("+d.resolved.ticker+")":"")+(d.resolved.cik?", CIK "+d.resolved.cik:""):"");
        var fl=d.risk_flags||[];if(!fl.length)c.appendChild(el("p","No risk flags found in the sources checked."));
        else steps(c.appendChild(el("div",undefined,"rec")),fl.map(function(x){return[String(x.flag).replace(/_/g," ")+" ("+(x.severity||"")+"). ",link(x.evidence,"Evidence")]}));
        var det=el("details");det.appendChild(el("summary","Full result (JSON)"));det.appendChild(el("pre",JSON.stringify(d,null,2)));c.appendChild(det);
      }).catch(function(){c.lastChild.textContent="Network error. You have not been charged."});
    }
    // Shows one finished check. False when nothing was checked, so nothing more should be sold for that name.
    function result(c,name,d,example){
      if(d.error==="invalid_arguments"&&d.message){press("look","Not checked");verdict(c,"look","Not checked",d.message);return false}
      if(d.error){c.appendChild(el("p","The check could not run right now. Try again in a minute."));return false}
      mark(d);var strong=d.decision==="likely_match",hits=d.hits||[],rows=rowsOf(name,d),split=el("div",undefined,"split"),left=el("div"),right=el("div");
      if(d.potential_match){press(strong?"stop":"look",strong?"Stop":"Look closer");
        verdict(c,strong?"stop":"look",strong?"Stop. Likely match":"Look closer. Possible match","Don't pay or sign until you have compared the details with the official record.");
        hits.slice(0,5).forEach(function(h){compare(left,name,h)});
        steps(right,["Hold the payment and the contract.","Compare the full name, the country and a number, such as the registration number.",["If two of them agree, treat it as real. ",here("/sanctions-match-what-to-do","What to do then")]])}
      else{press("clear","Clear");verdict(c,"clear","No match found","“"+name+"” is not on the lists below.");
        left.appendChild(el("p","The name is clear. A company can still belong to someone who is listed, and a real invoice can carry a thief's bank details."));
        steps(right,["Check the owners and the person who signs, too.",$("bank")?["Then ",(function(){var a=el("a","check the bank account");a.href="#bank";return a})(),"."]:["Then ",here("/iban-checker","check the bank account"),"."]])}
      split.appendChild(left);split.appendChild(right);c.appendChild(split);
      if(!example){record(c,name,rows);keep("name",strong?"Stop. Likely match":d.potential_match?"Look closer":"No match found",rows);remember(name,strong?"stop":d.potential_match?"look":"clear")}
      return true;
    }
    // The free checks are used up: carry on from credit, on a press, with the price on the button.
    function more(c,name){
      var k=key();press();
      c.appendChild(el("p","You've used today's free checks. Come back tomorrow, or carry on now for $"+one+" a check."));
      if(!k){if(credits){var p=el("p");p.appendChild(buyLink("Buy $5 of credit by card or PayPal"));c.appendChild(p)}
        c.appendChild(el("p",credits?"That is "+Math.floor(5/Number(one)+1e-9)+" checks. One payment, no subscription.":"Pay per check in USDC from any x402 wallet."));return}
      var w=el("p"),b=btn("Check "+(name.length>40?name.slice(0,39)+"…":name)+" for $"+one,"gold",function(){b.disabled=true;
        fetch("/x402/screen_sanctions?name="+encodeURIComponent(name),{headers:{authorization:"Bearer "+k}}).then(function(r){return r.json().then(function(d){return{s:r.status,d:d}})}).then(function(x){
          var d=x.d||{};
          if(d.error==="insufficient_credit"||d.error==="unknown_api_key"){b.remove();c.appendChild(el("p",d.message||"There is no credit left on this key. You have not been charged."));c.appendChild(buyLink("Add credit"));return}
          if(x.s!==200&&d.error!=="invalid_arguments"){b.disabled=false;c.appendChild(el("p","The check could not run. You have not been charged. Try again in a minute."));return}
          c.textContent="";c.appendChild(el("h3",name));result(c,name,d);
        }).catch(function(){b.disabled=false;c.appendChild(el("p","Network error. Your balance on the home page shows whether this check was charged."))})});w.appendChild(b);c.appendChild(w);
    }
    // The server can only compare Latin letters, so a name in another script is never sent, counted or sold.
    function latin(s){s=s.normalize("NFKD");var a=(s.match(/[\p{L}\p{N}]/gu)||[]).length,l=(s.match(/[A-Za-z0-9]/g)||[]).length;return l>1&&l*2>=a}
    function blank(){out.textContent="";press();mark()}
    function run(name){
      blank();egs();
      if(!latin(name)){press("look","Not checked");verdict(card(),"look","Write it in English letters","The lists are searched in Latin letters, so nothing was checked and no free check was used. Take the spelling from the contract or trade licence, and try the other spellings too.");return}
      go.disabled=true;go.textContent="Checking…";var c=card(name),offer=true;c.appendChild(el("p","Checking every list..."));
      // "type" is sent even though it is the default: the bare example call is kept for payment directories and never free.
      rpc("screen_sanctions",{name:name,type:"any"}).then(parse).then(function(d){
        c.lastChild.remove();
        if(d.paywall){offer=false;more(c,name)}else offer=result(c,name,d);
      }).catch(function(){offer=false;c.lastChild.textContent="The check didn't go through. Look at your connection and press Check free again."}).then(function(){go.disabled=false;go.textContent="Check free";if(offer)brief(name)});
    }
    // Made-up examples, so the page shows an answer before anyone types. They call nothing.
    var L=boxes.map(function(b){return{list:b.getAttribute("data-l")}});
    var EG={stop:["Vostok Example Trading",{decision:"likely_match",potential_match:true,lists_screened:L,hits:[{matched_name:"VOSTOK EXAMPLE TRADING LLC",score:1,list:"OFAC SDN",programs:["a made-up programme"],explanation:{summary:"The same name once LLC is left out."}}]}],
      look:["Nimbus Shipping",{decision:"review",potential_match:true,lists_screened:L,hits:[{matched_name:"NIMBUS & SONS SHIPPING COMPANY",score:.89,list:"OFAC SDN",programs:["a made-up programme"],explanation:{summary:"Two words are shared, and the listed name has more. It may be another company."}}]}],
      clear:["Quiet Street Bakery",{decision:"clear",potential_match:false,lists_screened:L,hits:[]}]};
    var shown="",ebs=[].slice.call(document.querySelectorAll("[data-eg]"));
    function egs(k){shown=k||"";ebs.forEach(function(b){b.setAttribute("aria-pressed",b.getAttribute("data-eg")===shown?"true":"false")})}
    function example(k){blank();q.value=EG[k][0];egs(k);var c=card();c.appendChild(el("span","Example with a made-up company","tag"));c.appendChild(el("p"));result(c,EG[k][0],EG[k][1],true)}
    ebs.forEach(function(b){b.onclick=function(){example(b.getAttribute("data-eg"))}});
    q.addEventListener("focus",function(){if(shown){q.value="";blank();egs()}});
    // The last names checked here, in this browser only.
    function past(){try{return JSON.parse(localStorage.getItem("checked")||"[]").filter(function(x){return x&&x.n}).slice(0,5)}catch(e){return[]}}
    function remember(n,k){var l=past().filter(function(x){return x.n!==n});l.unshift({n:n,k:k});try{localStorage.setItem("checked",JSON.stringify(l.slice(0,5)))}catch(e){}paint()}
    function paint(){var r=$("recent"),l=past();r.hidden=!l.length;r.textContent="";if(!l.length)return;r.appendChild(el("span","Checked here before:"));
      l.forEach(function(x){var b=el("button",x.n.length>28?x.n.slice(0,27)+"…":x.n,"plain");b.type="button";b.onclick=function(){q.focus();q.value=x.n};r.appendChild(b)});
      var z=el("button","Forget these","plain");z.type="button";z.onclick=function(){try{localStorage.removeItem("checked")}catch(e){}paint()};r.appendChild(z)}
    paint();
    f.addEventListener("submit",function(e){e.preventDefault();var name=q.value.trim();if(shown&&EG[shown][0]===name){example(shown);return}if(name.length<2)return;run(name)});
    // A name typed on a guide page arrives in the address: fill it in and run the free check.
    var given=(new URLSearchParams(location.search).get("name")||"").trim().slice(0,200);
    if(given.length>1){q.value=given;history.replaceState(null,"",location.pathname);run(given)}else example("stop");
  })()}

  /* A list of names in one go. Paid from the visitor's credit, on their press, with the price on the button. */
  var lf=$("listform");
  if(lf){(function(){
    var WORDS={clear:"No match",review:"Look closer",likely_match:"Likely match"},KIND={clear:"clear",review:"look",likely_match:"stop"};
    var ta=$("names"),lc=$("count"),lb=$("listgo"),lo=$("listout"),credits=lf.getAttribute("data-credits")==="1";
    var MAX=Number(lf.getAttribute("data-max")),lp=lf.getAttribute("data-price");
    function names(){var seen={};return ta.value.split(/[\r\n;]+/).map(function(x){return x.trim()}).filter(function(x){var k=x.toUpperCase();if(x.length<2||seen[k])return false;seen[k]=1;return true})}
    function counted(){var n=names().length;lc.textContent=!n?"Up to "+MAX+" names":n>MAX?n+" names. The limit is "+MAX+" at a time, so take out "+(n-MAX)+".":n+" of "+MAX+" names";lb.disabled=!n||n>MAX}
    // Kept for this tab, so the list is still there after a trip to the payment page.
    try{ta.value=sessionStorage.getItem("names")||""}catch(e){}
    ta.addEventListener("input",function(){try{sessionStorage.setItem("names",ta.value)}catch(e){}counted()});counted();
    function table(rows){var t=el("table",undefined,"tbl"),h=el("thead"),r=el("tr");["Name","Answer"].forEach(function(x){var th=el("th",x);th.scope="col";r.appendChild(th)});h.appendChild(r);t.appendChild(h);var b=el("tbody");
      rows.forEach(function(x){var tr=el("tr");tr.appendChild(el("td",x[0]));var td=el("td");td.appendChild(el("b",x[1],"mk "+x[2]));if(x[3]){var s=el("span",x[3]+" ");if(x[4])s.appendChild(link(x[4],"Official record"));td.appendChild(s)}tr.appendChild(td);b.appendChild(tr)});t.appendChild(b);return t}
    lo.appendChild(el("span","Example answer with made-up names","tag"));
    lo.appendChild(table([["Vostok Example Trading","Likely match","stop","The same name as a listed company"],["Nimbus Shipping","Look closer","look","89% like NIMBUS & SONS SHIPPING COMPANY"],["Acme Tiles LLC","No match","clear"],["Quiet Street Bakery","No match","clear"]]));
    lf.addEventListener("submit",function(e){
      e.preventDefault();var list=names();if(!list.length||list.length>MAX)return;
      lo.textContent="";var c=lo,k=key();
      if(!k){c.appendChild(el("p","This check costs $"+lp+" for up to "+MAX+" names, from prepaid credit. There is no subscription."));
        if(credits){var p=el("p");p.appendChild(link(location.origin+"/#buy","Buy $5 of credit by card or PayPal","btn gold sm"));c.appendChild(p)}
        c.appendChild(el("p","Your names stay in the box, so come back here after you pay. One name at a time is free above."));return}
      lb.disabled=true;var w=el("p","Checking "+list.length+" names... ($"+lp+" from your credit)");c.appendChild(w);
      fetch("/x402/screen_sanctions_batch",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+k},body:JSON.stringify({names:list})}).then(function(r){return r.json().then(function(d){return{s:r.status,d:d}})}).then(function(x){
        w.hidden=true;var d=x.d||{};
        if(x.s!==200){c.appendChild(el("p",d.message||"The list could not be checked. You have not been charged."));if(d.error==="insufficient_credit"||d.error==="unknown_api_key")c.appendChild(link(location.origin+"/#buy","Add credit","btn gold sm"));return}
        var s=d.summary||{};verdict(c,s.likely_match?"stop":s.review?"look":"clear",s.likely_match?s.likely_match+" likely match"+(s.likely_match>1?"es":""):s.review?s.review+" to look at":"No matches found",(s.likely_match||0)+" likely, "+(s.review||0)+" to look at, "+(s.clear||0)+" with no match.");
        var out=[["Name checked","Result","Closest listed name","Match","Programs","List","Official record"]],rows=[];
        (d.results||[]).forEach(function(r){var h=(r.top_hits||[])[0]||{},pc=h.primary_name?Math.round((h.score||0)*100)+"%":"",word=r.not_checked?"Not checked":WORDS[r.decision]||r.decision;
          rows.push([r.name,word,KIND[r.decision]||"look",r.not_checked||(h.primary_name?pc+" like "+h.primary_name+", "+(h.list||"official list")+".":""),h.source_url]);
          out.push([r.name,word,h.primary_name||"",pc,(h.programs||[]).join("; "),h.list||"",h.source_url||""])});
        c.appendChild(table(rows));
        var info=[["Checked against",lists(d)],["Lists loaded",d.list_loaded_at?when(d.list_loaded_at):"not stated"],["Time of check",when(d.screened_at)]];
        info.forEach(function(i){out.push(i)});c.appendChild(el("p",info.map(function(i){return i[0]+": "+i[1]}).join(". ")+".","small"));
        var a=el("div",undefined,"acts");a.appendChild(btn("Download the record (CSV)","line sm",function(){saveCsv(out,"sanctions-list-check-"+new Date().toISOString().slice(0,10)+".csv")}));
        a.appendChild(btn("Print or save as PDF","line sm",function(){fillPrint("Sanctions screening record",[["",out.slice(1).map(function(r){return[r[0],r.slice(1).filter(Boolean).join(", ")]})]]);window.print()}));c.appendChild(a);
      }).catch(function(){w.textContent="Network error. If credit was taken, your balance on the home page shows it."}).then(counted);
    });
  })()}

  /* The bank account. Runs here, and nothing typed is sent. */
  var ib=$("iban");
  if(ib){(function(){
    var LEN=JSON.parse(ib.getAttribute("data-len")),cc=$("iban-cc"),parts=$("iban-parts"),say=$("iban-say"),eg=true;
    function place(c){var o=[].filter.call(cc.options,function(x){return x.value===c})[0];var n=o?o.textContent:c;return/^(United|Netherlands|Philippines|Falkland|British|Faroe|Dominican)/.test(n)?"the "+n:n}
    function mod97(s){s=s.slice(4)+s.slice(0,4);var r=0;for(var i=0;i<s.length;i++){var c=s.charCodeAt(i),v=c>64?String(c-55):s.charAt(i);for(var j=0;j<v.length;j++)r=(r*10+Number(v.charAt(j)))%97}return r}
    // Two neighbours written the wrong way round is the usual slip. Says which pair, if exactly one swap makes it right.
    function swap(s){var found=[];for(var i=4;i<s.length-1;i++){if(s.charAt(i)===s.charAt(i+1))continue;var t=s.slice(0,i)+s.charAt(i+1)+s.charAt(i)+s.slice(i+2);if(mod97(t)===1)found.push(s.charAt(i)+s.charAt(i+1))}return found.length===1?found[0]:""}
    function check(){
      var s=ib.value.toUpperCase().replace(/^IBAN/,"").replace(/[^A-Z0-9]/g,""),c=s.slice(0,2),at=cc.value,kind="look",big="",small="",bad=false;
      parts.textContent="";say.textContent="";
      if(!s){say.appendChild(el("p","Write the account number exactly as it is on the invoice."));keep("bank");return}
      var need=LEN[c];
      if(!/^[A-Z]{2}/.test(s)){big="This isn't an IBAN";small="An IBAN starts with two letters for the country. "+(!at?"Many countries don't use them. Confirm the account number and the SWIFT code by phone.":LEN[at]?place(at)+" uses IBANs of "+LEN[at]+" characters, so ask for it.":"Check the account number and the SWIFT code with the supplier by phone.")}
      else if(!need){kind="stop";bad=true;big="No country uses IBANs that start with "+c;small="Look at the first two letters again."}
      else if(s.length!==need){kind=s.length>need?"stop":"look";bad=s.length>need;big=s.length<need?(need-s.length)+" character"+(need-s.length>1?"s":"")+" missing":(s.length-need)+" too many";small=(c===at?"An IBAN in "+place(c):"An IBAN that starts with "+c)+" has "+need+" characters. This has "+s.length+"."}
      else if(mod97(s)!==1){kind="stop";bad=true;var w=swap(s);big="There is a mistake in this number";small="The check digits don't fit, so at least one character is wrong. "+(w?"Look at “"+w+"”: the two may be the wrong way round.":"Compare it with the invoice, character by character.")}
      else if(!at){big="The bank is in "+place(c);small="The number is written correctly. Is that where your supplier is? If not, ask why, by phone, before you pay."}
      else if(c!==at){big="The account is in another country";small="The number is written correctly, but the bank is in "+place(c)+" and your supplier is in "+place(at)+". Ask why, by phone, before you pay."}
      else{kind="clear";big="Written correctly, and in the right country";small="This shows the number is real in form. It can't show whose account it is, so call the supplier on a number you already had and have them read it out."}
      var add=function(t,v,x){if(!v)return;var d=el("div",v,x?"bad":"");d.insertBefore(el("span",t),d.firstChild);parts.appendChild(d)};
      if(need){add(place(c).replace(/^the /,""),c,c!==at);add("Check digits",s.slice(2,4),bad&&s.length===need);add("Bank and account",s.slice(4).replace(/(.{4})/g,"$1 ").trim())}
      if(eg)say.appendChild(el("span","Example with a published test number","tag"));
      verdict(say,kind,big,small);
      if(eg)keep("bank");else keep("bank",big,[["Account number",s.replace(/(.{4})/g,"$1 ").trim()],["Supplier's country",place(at)],["Result",big+". "+small],["Time of check",when()]]);
    }
    ib.addEventListener("focus",function(){if(eg){eg=false;ib.value="";check()}});
    ib.addEventListener("input",check);cc.addEventListener("change",check);
    ib.addEventListener("blur",function(){var s=ib.value.toUpperCase().replace(/[^A-Z0-9]/g,"");if(/^[A-Z]{2}[0-9]/.test(s))ib.value=s.replace(/(.{4})/g,"$1 ").trim()});
    check();
  })()}

  /* Warning signs in a message about a payment. */
  var sg=$("signs");
  if(sg){(function(){
    var all=[].slice.call(sg.querySelectorAll("input")),say=$("signs-say");
    function check(){
      var on=all.filter(function(x){return x.checked}),pts=on.reduce(function(a,x){return a+Number(x.value)},0),kind,big,small;
      say.textContent="";
      if(!on.length){kind="";big="Nothing ticked yet";small="Tick what you see in your own message."}
      else if(pts>=3){kind="stop";big="Don't pay yet. Call first";small="Call the supplier on a number you had before this message, not one in it. Have them read the account number to you. A real supplier won't mind."}
      else{kind="look";big="Ask before you pay";small="This can be innocent. One call to a number you already had settles it."}
      verdict(say,kind,big,small);
      keep("signs",on.length?big:"",[["Signs seen",on.map(function(x){return x.parentNode.textContent.trim()}).join("; ")||"None"],["Result",big+". "+small],["Time of check",when()]]);
    }
    all.forEach(function(x){x.addEventListener("change",check)});check();
    var cp=$("askcopy");if(cp){if(!(navigator.clipboard&&navigator.clipboard.writeText))cp.hidden=true;cp.onclick=function(){navigator.clipboard.writeText($("asktext").textContent).then(function(){cp.textContent="Copied";setTimeout(function(){cp.textContent="Copy the message"},1800)})}}
  })()}
})();`;

export interface ToolOpts { credits?: boolean; lists?: readonly string[] }

/** The cheque, the examples and the place for the answer. */
export function chequeHtml(o: ToolOpts): string {
  const w = listWords(o.lists);
  return `<form id="checkform" class="cheque" data-credits="${o.credits ? "1" : "0"}" data-price="${PRICES.counterparty_brief.usd.toFixed(2)}" data-one="${PRICES.screen_sanctions.usd.toFixed(2)}">
<div class="c-head"><b>Who gets the money?</b><span class="c-date"><span>Date</span><span id="c-date"></span></span></div>
<div class="c-pay"><label for="q">Pay to</label><input id="q" name="q" required minlength="2" maxlength="200" autocomplete="off" spellcheck="false" placeholder="Company or person"><button id="go" class="btn" type="submit">Check free</button></div>
<ul class="c-lists" id="c-lists" aria-label="Sanctions lists checked">${w.names.map((n) => `<li data-l="${n}">${n} list</li>`).join("")}</ul>
<div class="stamp" id="stamp" aria-hidden="true" hidden></div>
</form>
<div id="out" aria-live="polite"></div>
<p class="eg"><span>See an example:</span><button type="button" class="plain" data-eg="stop">Likely match</button><button type="button" class="plain" data-eg="look">Look closer</button><button type="button" class="plain" data-eg="clear">Clear</button></p>
<p class="eg recent" id="recent" hidden></p>`;
}

const SIGNS: [number, string][] = [
  [3, "The bank details are new, or have changed"],
  [3, "The sender's address is a letter or two off"],
  [3, "The account is in another country, or another name"],
  [2, "It says to hurry, or to keep it quiet"],
  [2, "It says they can't take a call"],
  [1, "It came from a free address, like Gmail"],
  [1, "The amount or order number doesn't fit"],
];

export function ibanHtml(): string {
  return `<div class="card" id="bank"><h3>The bank account</h3><p>Is the number right, and is the bank where the supplier is?</p>
<div class="f"><label for="iban-cc">The supplier is in</label><select id="iban-cc">${countries("OM")}</select></div>
<div class="f ib"><label for="iban">Account number on the invoice (IBAN)</label><input id="iban" autocomplete="off" spellcheck="false" maxlength="60" value="GB29 NWBK 6016 1331 9268 19" data-len="${esc(JSON.stringify(IBAN_LENGTH))}"></div>
<div class="ib-parts" id="iban-parts"></div><div class="say" id="iban-say" aria-live="polite"></div>
<p class="small">Checked on this page. The number isn't sent anywhere.</p></div>`;
}

export function signsHtml(): string {
  return `<div class="card" id="signs-card"><h3>The message</h3><p>Tick what you see in the email or chat that asked for the money.</p>
<ul class="signs" id="signs" style="margin-top:14px">${SIGNS.map(([v, t]) => `<li><label><input type="checkbox" value="${v}"><span>${esc(t)}</span></label></li>`).join("")}</ul>
<div class="say" id="signs-say" aria-live="polite"></div></div>`;
}

/** A made-up email of the kind that costs companies money, with the giveaways marked. */
export function mailHtml(): string {
  return `<figure class="mail"><dl><dt>From</dt><dd>accounts@vostok-exarnple.test<sup>1</sup></dd><dt>Subject</dt><dd>Urgent: invoice 2207</dd></dl>
<p>Dear customer,</p><p>Please note that <mark>our bank account has changed</mark><sup>2</sup>. Use the new details below for this invoice and all future ones.</p>
<p>The goods are on hold, so <mark>we need the payment today</mark><sup>3</sup>. Our office lines are down this week, so <mark>please reply by email only</mark><sup>4</sup>.</p>
<figcaption class="small" style="margin-top:16px">Made up, to show what to look for. In the address, “rn” stands in for “m”.</figcaption></figure>`;
}

export function askHtml(): string {
  return `<div class="card"><h3>What to write back</h3><p>It is safe to send, and a real supplier can answer it.</p>
<blockquote id="asktext" style="margin-top:16px;padding:16px 20px;background:var(--lil);border-radius:4px">Thank you for the new bank details. Before we change them, we confirm every account by phone. We will call you today on the number we have on file. Please tell us who can take the call.</blockquote>
<p style="margin-top:16px"><button type="button" class="btn sm" id="askcopy">Copy the message</button></p></div>`;
}

/** The three answers of one payment, side by side, with one record to print. */
export function fileHtml(): string {
  return `<div class="file" role="group" aria-label="Your payment record"><div><span>1. The name</span><b id="file-name">Not checked yet</b></div><div><span>2. The bank account</span><b id="file-bank">Not checked yet</b></div><div><span>3. The message</span><b id="file-signs">Not checked yet</b></div><div class="last"><button type="button" class="btn sm" id="file-print" disabled>Nothing to print yet</button></div></div>`;
}

export function listHtml(o: ToolOpts): string {
  return `<div class="two at names"><form id="listform" data-credits="${o.credits ? "1" : "0"}" data-max="${BATCH_MAX_NAMES}" data-price="${PRICES.screen_sanctions_batch.usd.toFixed(2)}">
<label for="names" style="display:block;font-weight:650;margin-bottom:8px">Your suppliers, one on each line</label>
<textarea id="names" rows="7" placeholder="Acme Trading LLC&#10;Globex Corporation"></textarea>
<div class="acts" style="margin-top:14px"><button id="listgo" class="btn" type="submit">Check the list for $${PRICES.screen_sanctions_batch.usd.toFixed(2)}</button><span id="count" aria-live="polite"></span></div>
</form><div id="listout" aria-live="polite"></div></div>`;
}

/** The record that is printed, and the script behind every tool on the page. */
export function toolsEnd(): string {
  return `<section id="printrec"></section>\n<script>${TOOLS_JS}</script>`;
}
