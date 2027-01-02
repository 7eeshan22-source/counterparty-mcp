/**
 * The shared look of the public pages. The idea is a cheque: you write who gets the money, and the answer
 * is stamped across it. Saffron and plum, a Clarendon for the big words, and the fine woven lines that
 * banknotes carry. Red, amber and green are kept for answers and used nowhere else.
 */
const svg = (s: string) => `url("data:image/svg+xml,${encodeURIComponent(s).replace(/'/g, "%27")}")`;

/** Woven lines, as on a banknote: the same wave drawn again and again, each a little flatter than the last. */
function weave(colour: string, width = 320, height = 120): string {
  const lines: string[] = [];
  for (let i = 0; i < 9; i++) {
    const a = 52 - i * 13;
    lines.push(`M0 60C${width / 8} ${60 - a} ${width / 8} ${60 - a} ${width / 4} 60S${(width * 3) / 8} ${60 + a} ${width / 2} 60S${(width * 5) / 8} ${60 - a} ${(width * 3) / 4} 60S${(width * 7) / 8} ${60 + a} ${width} 60`);
  }
  return svg(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><path d="${lines.join("")}" fill="none" stroke="${colour}" stroke-width="1"/></svg>`);
}

/** A rosette: one ellipse turned around its centre. */
function rosette(colour: string, turns = 20): string {
  const e = Array.from({ length: turns }, (_, i) => `<ellipse cx="100" cy="100" rx="96" ry="38" transform="rotate(${(180 / turns) * i} 100 100)"/>`).join("");
  return svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><g fill="none" stroke="${colour}" stroke-width=".8">${e}</g></svg>`);
}

const TICK = svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="M4 10.5l4 4 8-9" fill="none" stroke="#0b7045" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`);

export const LOOK_CSS = `
@font-face{font-family:Besley;src:url(/fonts/besley.woff2) format("woff2");font-weight:400 900;font-display:swap}
@font-face{font-family:Hanken;src:url(/fonts/hanken.woff2) format("woff2");font-weight:100 900;font-display:swap}
:root{color-scheme:light;--saf:#f6bb2f;--saf-2:#dd9f12;--saf-3:#fff0c7;--ink:#2b0f3a;--ink-2:#63506d;--plum:#2b0f3a;--plum-2:#43205a;--paper:#fff;--lil:#f6f1f9;--line:#d8cbe0;--stop:#c0161d;--look:#8f5200;--clear:#0b7045;--big:Besley,"Bookman Old Style",Rockwell,Georgia,serif;--text:Hanken,"Segoe UI",Helvetica,Arial,sans-serif}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:20px;-webkit-text-size-adjust:100%}
body{font:17.5px/1.55 var(--text);color:var(--ink);background:var(--paper);margin:0}
h1,h2,h3,p,dl,dd,ul,ol,figure,fieldset,blockquote{margin:0;padding:0}fieldset{border:0;min-width:0}ul,ol{list-style:none}
[hidden]{display:none!important}
a{color:inherit;text-underline-offset:4px;text-decoration-thickness:1.5px}a:hover{text-decoration-thickness:3px}
:focus-visible{outline:3px solid var(--plum);outline-offset:3px;border-radius:3px}.dark :focus-visible{outline-color:var(--saf)}
.skip{position:absolute;left:-9999px;top:8px;background:#fff;padding:12px 16px;z-index:10}.skip:focus{left:8px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.in{max-width:1160px;margin:0 auto;padding:0 28px}
h1,h2,.huge{font-family:var(--big);font-weight:800;letter-spacing:-.025em;line-height:1.04;text-wrap:balance}
h1{font-size:clamp(39px,6.1vw,78px)}h2{font-size:clamp(30px,4.1vw,50px)}h3{font-size:21px;line-height:1.25;font-weight:750}
.sub{font-size:19px;color:var(--ink-2);max-width:38em;margin-top:19px}.dark .sub{color:#dccbe6}
.sec{padding:92px 0}.sec.lil{background:var(--lil)}.sec>.in>h2+.sub{margin-bottom:38px}
.saf{background:${weave("rgba(140,90,0,.12)")} 0 0/320px 120px,var(--saf)}
.dark{background:${weave("rgba(246,187,47,.07)")} 0 0/320px 120px,var(--plum);color:#fff}
.nav{display:flex;align-items:center;gap:8px 26px;padding:18px 0;flex-wrap:wrap}.nav .b{display:inline-flex;align-items:center;gap:11px;font:800 21px/1 var(--big);letter-spacing:-.02em;text-decoration:none;margin-right:auto;min-height:44px}.nav img{display:block;border-radius:7px}
.nav a:not(.b){font-weight:650;text-decoration:none;min-height:44px;display:inline-flex;align-items:center}.nav a:not(.b):hover{text-decoration:underline;text-decoration-thickness:3px}
.btn{font:700 18px/1.2 var(--text);display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:54px;padding:12px 26px;border-radius:5px;border:2px solid var(--plum);background:var(--plum);color:#fff;text-decoration:none;cursor:pointer;text-align:center;transition:background-color .15s,color .15s}
.btn:hover{background:var(--plum-2);border-color:var(--plum-2)}.btn:disabled{opacity:.5;cursor:default}.btn.line{background:transparent;color:var(--ink)}.btn.line:hover{background:var(--plum);color:#fff}.btn.gold{background:var(--saf);border-color:var(--saf);color:var(--ink)}.btn.gold:hover{background:#ffd163;border-color:#ffd163}.btn.sm{min-height:46px;padding:9px 18px;font-size:16.5px}
.dark .btn.line{border-color:#a98fb8;color:#fff}.dark .btn.line:hover{background:#fff;color:var(--ink);border-color:#fff}
.acts{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
.plain{background:none;border:0;padding:0 2px;font:600 17px/1.3 var(--text);color:inherit;text-decoration:underline;text-underline-offset:4px;text-decoration-thickness:1.5px;min-height:44px;cursor:pointer}.plain:hover{text-decoration-thickness:3px}
input[type=text],input:not([type]),select,textarea{font:500 18px/1.35 var(--text);color:var(--ink);background:#fff;border:2px solid #9c86a8;border-radius:5px;padding:12px 14px;min-height:54px;width:100%}input::placeholder,textarea::placeholder{color:#75647f;opacity:1}input:focus,select:focus,textarea:focus{outline:3px solid var(--saf-2);outline-offset:0;border-color:var(--plum)}
.top{padding:44px 0 66px;max-width:940px}.hero .top{padding:40px 0 34px;max-width:none}.top h1{max-width:13em}.top p{font-size:clamp(18px,2vw,21px);max-width:35em;margin-top:24px}
.quick{display:flex;gap:12px;margin-top:28px;max-width:720px}.quick input{border-color:var(--plum);min-height:60px;font-size:20px;font-weight:600}.quick .btn{min-height:60px;white-space:nowrap}.top .small{color:var(--ink);font-size:17px;margin-top:12px}
/* the cheque */
.cheque{position:relative;background:linear-gradient(rgba(255,255,255,.86),rgba(255,255,255,.86)),${weave("rgba(67,32,90,.5)", 240, 90)} 0 0/240px 90px,#fff;border-radius:6px;box-shadow:0 2px 0 rgba(43,15,58,.28),0 30px 50px -26px rgba(43,15,58,.65);padding:26px 34px 0}
.c-head{display:flex;justify-content:space-between;gap:16px;align-items:baseline}.c-head b{font:800 21px/1.2 var(--big)}.c-date{white-space:nowrap;font-weight:600;font-variant-numeric:tabular-nums}.c-date span{color:var(--ink-2);margin-right:8px;font-weight:500}
.c-pay{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:0 20px;align-items:end;margin:30px 0 26px}.c-pay label{font:700 22px/1 var(--big);padding-bottom:17px}
.c-pay input{border:0;border-bottom:3px solid var(--plum);border-radius:0;background:transparent;font:700 clamp(24px,3.1vw,36px)/1.2 var(--text);letter-spacing:-.015em;padding:6px 2px 8px;min-height:60px;text-overflow:ellipsis}.c-pay input:focus{outline:0;border-bottom-color:var(--saf-2);background:var(--saf-3)}.c-pay input::placeholder{font-weight:500;color:#75647f}
.c-pay .btn{min-height:62px;font-size:20px;padding:12px 30px}
.c-lists{display:flex;flex-wrap:wrap;margin:0 -34px;border-top:2px solid var(--line);background:rgba(246,241,249,.94);border-radius:0 0 6px 6px}.c-lists li{flex:1 1 0;min-width:0;padding:13px 10px 13px 34px;font-weight:650;font-size:16.5px;border-right:2px solid var(--line);display:flex;align-items:center;gap:8px;white-space:nowrap}.c-lists li:last-child{border-right:0}.c-lists li+li{padding-left:22px}
.c-lists li.ok::after{content:"";width:18px;height:18px;background:${TICK} center/contain no-repeat}.c-lists li.hit{background:var(--stop);color:#fff}.c-lists li.hit,.c-lists li.maybe{gap:0}.c-lists li.hit::after{content:": found"}.c-lists li.hit.maybe{background:var(--look)}.c-lists li.hit.maybe::after{content:": look"}
.stamp{position:absolute;right:232px;top:12px;transform:rotate(-7deg);font:900 clamp(32px,4.5vw,58px)/1 var(--big);letter-spacing:.01em;color:var(--stop);border:5px solid currentColor;border-radius:9px;padding:9px 20px 11px;pointer-events:none;mix-blend-mode:multiply;opacity:.9}.stamp.look{color:var(--look)}.stamp.clear{color:var(--clear)}
@media (prefers-reduced-motion:no-preference){.stamp.press{animation:press .32s cubic-bezier(.2,.9,.3,1.2)}@keyframes press{from{transform:rotate(-2deg) scale(1.9);opacity:0}}}
/* the answer, torn off below the cheque */
.stub{background:#fff;border-radius:6px;padding:26px 34px 28px;margin-top:10px;box-shadow:0 30px 50px -26px rgba(43,15,58,.65);overflow-wrap:anywhere;border-top:3px dashed #b9a5c5}.stub h3{font-size:18px;color:var(--ink-2);font-weight:600}.stub>p{margin-top:12px;max-width:44em}
.ver b{display:block;font:800 clamp(25px,3.1vw,36px)/1.1 var(--big);letter-spacing:-.02em}.ver span{display:block;margin-top:8px;font-size:18.5px;max-width:42em}.ver.stop b{color:var(--stop)}.ver.look b{color:var(--look)}.ver.clear b{color:var(--clear)}
.split{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:34px 54px;margin-top:22px}
.hit-one+.hit-one{border-top:2px solid var(--line);margin-top:18px;padding-top:18px}.cmp{display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 16px;align-items:baseline}.cmp dt{color:var(--ink-2);font-size:16px}.cmp dd{display:flex;flex-wrap:wrap;gap:6px}.cmp i{font-style:normal;font-weight:700;padding:2px 9px 3px;border-radius:3px;border:2px dashed #b9a5c5}.cmp i.same{background:var(--saf);border:2px solid var(--saf)}
.why{margin-top:12px;font-size:16.5px;color:var(--ink-2)}.nexts{counter-reset:n}.nexts li{counter-increment:n;padding-left:38px;position:relative;margin-top:11px}.nexts li:first-child{margin-top:0}.nexts li::before{content:counter(n);position:absolute;left:0;top:1px;width:26px;height:26px;border-radius:50%;background:var(--plum);color:#fff;font:700 15px/26px var(--text);text-align:center}
.rec{margin-top:22px;border-top:2px solid var(--line);padding-top:14px}.rec table{border-collapse:collapse;width:100%}.rec th,.rec td{text-align:left;vertical-align:top;padding:5px 18px 5px 0;font-size:16px}.rec th{font-weight:500;color:var(--ink-2);width:220px}.rec .acts{margin-top:14px}
.eg{display:flex;flex-wrap:wrap;gap:4px 18px;align-items:center;margin-top:20px;font-weight:550}.eg button[aria-pressed=true]{text-decoration:none;background:var(--plum);color:#fff;border-radius:4px;padding:0 13px}.recent{margin-top:4px}
.tag{background:var(--plum);color:#fff;font:700 15px/1.2 var(--text);padding:4px 10px 5px;border-radius:3px;display:inline-block;margin-bottom:12px}
/* bank account and warning signs */
.card{background:#fff;border:2px solid var(--plum);border-radius:6px;padding:30px 34px 32px}.card h3{font:800 27px/1.15 var(--big);letter-spacing:-.02em}.card>p{margin-top:8px;color:var(--ink-2)}
.f{display:grid;gap:6px;margin-top:18px}.f>span,.f>label{font-weight:650}
.ib input{font-weight:650;letter-spacing:.02em;font-variant-numeric:tabular-nums}.ib-parts{display:flex;flex-wrap:wrap;gap:8px 20px;margin-top:20px}.ib-parts div{border-top:5px solid var(--saf);padding-top:7px;font-weight:700;font-size:19px;font-variant-numeric:tabular-nums;max-width:100%}.ib-parts span{display:block;font-weight:500;font-size:15.5px;color:var(--ink-2)}.ib-parts .bad{border-color:var(--stop)}
.say{margin-top:20px;padding-top:18px;border-top:2px solid var(--line)}.say .ver b{font-size:26px}.say .ver span{font-size:17.5px}
.signs li{border-top:1.5px solid var(--line)}.signs li:first-child{border-top:0}.signs label{display:grid;grid-template-columns:30px minmax(0,1fr);gap:12px;align-items:center;min-height:50px;padding:7px 0;cursor:pointer;font-weight:550}.signs input{appearance:none;width:28px;height:28px;min-height:0;border:2px solid var(--plum);border-radius:4px;margin:0;padding:0;background:#fff;cursor:pointer}.signs input:checked{background:var(--plum) ${svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="M4 10.5l4 4 8-9" fill="none" stroke="#f6bb2f" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>')} center/20px no-repeat}
.mail{background:#fff;border-radius:6px;padding:24px 28px 26px;box-shadow:0 18px 40px -26px rgba(43,15,58,.6);border:1.5px solid var(--line)}.mail dl{display:grid;grid-template-columns:auto 1fr;gap:2px 14px;font-size:16px;padding-bottom:14px;border-bottom:1.5px solid var(--line);margin-bottom:14px}.mail dt{color:var(--ink-2)}.mail p+p{margin-top:11px}.mail mark{background:none;color:inherit;box-shadow:inset 0 -.55em 0 #ffd1cf;font-weight:650}.mail sup{font:700 12.5px/1 var(--text);color:#fff;background:var(--stop);border-radius:50%;width:19px;height:19px;display:inline-grid;place-items:center;vertical-align:4px;margin-left:4px}
.two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:30px}.two.at{align-items:start}
.file{display:grid;grid-template-columns:repeat(3,minmax(0,1fr)) auto;gap:0;margin-top:30px;border:2px solid var(--plum);border-radius:6px;background:#fff}.file>div{padding:18px 22px;border-right:2px solid var(--line)}.file>div span{display:block;color:var(--ink-2);font-size:16px}.file>div b{display:block;font-size:18.5px;line-height:1.3}.file>div.last{display:flex;align-items:center;border-right:0;background:var(--saf-3);border-radius:0 4px 4px 0}
/* a list */
.names textarea{min-height:214px;resize:vertical;line-height:1.7}.tbl{width:100%;border-collapse:collapse}.tbl th,.tbl td{text-align:left;vertical-align:top;padding:12px 16px 12px 0;border-bottom:1.5px solid var(--line)}.tbl thead th{font-weight:600;color:var(--ink-2);font-size:16px;border-bottom:3px solid var(--plum)}.tbl td span{display:block;color:var(--ink-2);font-size:16px}
.mk{font-weight:750}.mk.stop{color:var(--stop)}.mk.look{color:var(--look)}.mk.clear{color:var(--clear)}
/* prices, as notes */
.notes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:24px}.note{position:relative;overflow:hidden;border:2px solid var(--plum);border-radius:6px;padding:22px 26px 26px;background:var(--saf-3);display:flex;flex-direction:column}.note::after{content:"";position:absolute;right:-76px;top:-84px;width:220px;height:220px;background:${rosette("rgba(43,15,58,.28)")} center/contain no-repeat}.note:nth-child(2){background:#eadff1}.note:nth-child(3){background:#d8ecdf}
.note .huge{font-size:clamp(46px,5.2vw,68px);line-height:1;position:relative;z-index:1}.note h3{margin-top:34px;position:relative;z-index:1}.note p{margin-top:6px;position:relative;z-index:1}.note .free{font-weight:750;margin-top:auto;padding-top:14px}
.buy{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:30px 60px;align-items:center;margin-top:28px;background:var(--lil);border-radius:6px;padding:34px 36px}.buy h3{font:800 29px/1.12 var(--big);letter-spacing:-.02em}.buy p{margin-top:10px}.amounts{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:16px}.amounts label{display:inline-flex;position:relative}.amounts input{position:absolute;opacity:0;width:100%;height:100%;min-height:0;cursor:pointer}.amounts span{min-width:78px;min-height:54px;display:inline-grid;place-items:center;border:2px solid #9c86a8;border-radius:5px;font-weight:750;font-size:20px;background:#fff}.amounts input:checked+span{background:var(--saf);border-color:var(--plum)}.amounts input:focus-visible+span{outline:3px solid var(--plum);outline-offset:3px}
details summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:650;text-decoration:underline;text-underline-offset:4px}.msg{min-height:1.5em;font-weight:600}.msg:empty{display:none}small,.small{font-size:16px;color:var(--ink-2)}.dark small{color:#dccbe6}
/* guides and questions */
.guides{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 60px}.guides a{display:block;padding:18px 0;border-top:2px solid var(--line);text-decoration:none}.guides b{display:block;font-size:20px;line-height:1.3;text-decoration:underline;text-underline-offset:4px;text-decoration-thickness:1.5px}.guides a:hover b{text-decoration-thickness:3px}.guides span{color:var(--ink-2);font-size:16.5px}
.rows{display:grid;grid-template-columns:minmax(0,290px) minmax(0,1fr);border-top:3px solid var(--plum)}.rows dt,.rows dd{padding:16px 0;border-bottom:1.5px solid var(--line)}.rows dt{font-weight:750;padding-right:26px}
.gh{font-size:clamp(27px,3.3vw,40px);margin:64px 0 20px}.gh:first-child{margin-top:0}
.foot{padding:54px 0 60px}.foot .in{display:grid;grid-template-columns:minmax(0,1.3fr) repeat(2,minmax(0,1fr));gap:34px 54px}.foot .b{font:800 25px/1.2 var(--big)}.foot li a{display:inline-flex;align-items:center;min-height:42px}.foot h3{font-size:18px;margin-bottom:4px}.foot p{margin-top:12px}
#printrec{display:none}
@media (max-width:980px){.two,.buy,.split{grid-template-columns:minmax(0,1fr)}.file{grid-template-columns:minmax(0,1fr)}.file>div{border-right:0;border-bottom:2px solid var(--line)}.file>div.last{border:0;border-radius:0 0 4px 4px}.notes{grid-template-columns:minmax(0,1fr)}.note h3{margin-top:16px}.foot .in{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.foot .in>:first-child{grid-column:1/-1}}
@media (max-width:860px){.nav .wide{display:none!important}}
@media (max-width:680px){body{font-size:17px}.in{padding:0 18px}.sec{padding:62px 0}.nav{gap:0 20px;padding:12px 0 4px}.nav .b{flex:1 0 100%;font-size:20px}.nav a:not(.b){font-size:16.5px}.c-head b{font-size:18px}.c-date span:first-child{display:none}.ib input{font-size:16.5px;letter-spacing:0;padding:12px 10px}
.cheque{padding:20px 20px 0}.c-pay{grid-template-columns:minmax(0,1fr);gap:0;margin:22px 0 20px}.c-pay label{padding-bottom:8px}.c-pay .btn{margin-top:16px;width:100%}.c-lists{margin:0 -20px}.c-lists li,.c-lists li+li{flex:1 1 46%;padding:10px 12px 10px 20px;font-size:16px;border-bottom:2px solid var(--line)}.c-lists li:nth-child(2n){border-right:0}.c-lists li:nth-last-child(-n+2){border-bottom:0}.stamp{right:10px;top:54px;font-size:31px;border-width:4px;padding:6px 13px 8px}
.quick{flex-direction:column}.stub{padding:20px 20px 22px}.card{padding:22px 20px 24px}.buy{padding:24px 20px}.mail{padding:18px 18px 20px}.guides,.foot .in{grid-template-columns:minmax(0,1fr)}.rows{grid-template-columns:minmax(0,1fr)}.rows dt{border-bottom:0;padding-bottom:0}.rows dd{padding-top:4px}.rec th{width:42%}.acts .btn{flex:1 1 auto}.cmp{grid-template-columns:minmax(0,1fr);gap:4px}.cmp dd{margin-bottom:8px}}
@media (prefers-reduced-motion:reduce){*{transition:none!important;scroll-behavior:auto!important}}
@media print{body{background:#fff}body>*:not(#printrec){display:none!important}#printrec{display:block;padding:20px;font-size:14px}#printrec h1{font-size:28px;margin-bottom:16px}#printrec h2{font-size:18px;margin:18px 0 6px}#printrec table{border-collapse:collapse;width:100%}#printrec th,#printrec td{text-align:left;border-bottom:1px solid #999;padding:8px 12px 8px 0;vertical-align:top;word-break:break-word}#printrec th{width:30%}#printrec p{margin-top:22px}}
`;

/** The row at the top of every public page. */
export function nav(): string {
  return `<nav class="nav" aria-label="Main"><a class="b" href="/"><img src="/icon.png" alt="" width="36" height="36">Counterparty MCP</a><a href="/check">Check a name</a><a href="/iban-checker">Check an IBAN</a><a href="/#cost">Prices</a><a class="wide" href="/#developers">Developers</a></nav>`;
}

/** The band at the top of a guide page. `form` goes to the check, which runs it at once. */
export function band(h1: string, lead: string, form: string): string {
  return `<header class="saf"><div class="in">${nav()}<div class="top"><h1>${h1}</h1><p>${lead}</p>${form}</div></div></header>`;
}

/** Which lists the stored index really holds, in words for the pages: "US", or "US, UN, UK and EU". */
export function listWords(lists: readonly string[] | undefined): { short: string; long: string; eu: boolean; all: boolean; names: string[] } {
  const un = !!lists?.includes("un"), uk = !!lists?.includes("uk"), eu = !!lists?.includes("eu");
  const names = ["US", ...(un ? ["UN"] : []), ...(uk ? ["UK"] : []), ...(eu ? ["EU"] : [])];
  const long = ["U.S. Treasury (OFAC)", ...(un ? ["UN Security Council"] : []), ...(uk ? ["UK government"] : []), ...(eu ? ["European Union"] : [])];
  const join = (a: string[]) => (a.length > 1 ? `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}` : a[0]!);
  return { short: join(names), long: join(long), eu, all: un && uk && eu, names };
}
