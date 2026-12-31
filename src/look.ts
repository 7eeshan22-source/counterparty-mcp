/**
 * The shared look of the public pages: a dark band with the check box in it, one bright action colour,
 * and a verdict in traffic-light colours that can be read from across a desk.
 */
export const LOOK_CSS = `
:root{color-scheme:light dark;--ink:#0a1130;--fg:#0f1833;--muted:#51607c;--bg:#fff;--card:#f2f5fc;--line:#d7deed;--accent:#2347f5;--go:#ffd60a;--go-ink:#141000;--ok:#087a43;--warn:#8f5200;--bad:#b3151b}
@media (prefers-color-scheme:dark){:root{--fg:#e9eefb;--muted:#a5b1cb;--bg:#0b1020;--card:#141c34;--line:#2a3658;--accent:#9db2ff;--ok:#0d8a4d;--warn:#9c5d00;--bad:#c4252b}}
*{box-sizing:border-box}
body{font:17px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--fg);background:var(--bg);margin:0}
a{color:var(--accent)}[hidden]{display:none!important}
:focus-visible{outline:3px solid var(--go);outline-offset:3px;box-shadow:0 0 0 3px var(--ink);border-radius:4px}
.in{max-width:920px;margin:0 auto;padding:0 20px}
.band{background:radial-gradient(900px 420px at 88% -10%,#3a5bff 0,transparent 62%),linear-gradient(160deg,#0a1130 0,#14238a 100%);color:#fff;padding-bottom:44px}
.band nav{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:14px 0}
.band nav a{color:#fff;text-decoration:none;padding:9px 0;display:inline-flex;align-items:center;gap:10px}.band nav a.b{font-weight:750}.band nav a.n{border:1.5px solid rgba(255,255,255,.55);border-radius:999px;padding:7px 16px;font-size:15px}.band nav a.n:hover{background:rgba(255,255,255,.14)}
.band h1{font-size:clamp(34px,6.4vw,62px);line-height:1.04;letter-spacing:-.032em;font-weight:820;margin:26px 0 14px;max-width:15em;text-wrap:balance}
.band .lead{font-size:clamp(17px,2.3vw,21px);color:#dfe6ff;margin:0 0 24px;max-width:36em}
.ask{display:flex;gap:0;background:#fff;border-radius:16px;padding:8px;box-shadow:0 22px 50px -18px rgba(0,0,0,.6);max-width:760px}
.ask input{flex:1 1 200px;min-width:0;border:0;background:transparent;color:#0f1833;font:600 19px/1.3 system-ui,-apple-system,"Segoe UI",sans-serif;padding:14px 16px}
.ask input::placeholder{color:#5f6b84;font-weight:450}.ask input:focus,.ask input:focus-visible{outline:none;box-shadow:none}.ask:focus-within{outline:4px solid var(--go);outline-offset:2px}
.go{font:inherit;font-weight:780;font-size:18px;background:var(--go);color:var(--go-ink);border:0;border-radius:11px;padding:14px 28px;min-height:52px;cursor:pointer;white-space:nowrap;text-decoration:none;display:inline-flex;align-items:center;justify-content:center}
.go:hover{background:#ffe352}.go:disabled{opacity:.55;cursor:wait}
.under{margin:14px 0 0;color:#dfe6ff;font-size:16px}.under button{background:none;border:0;color:#fff;font:inherit;font-weight:650;text-decoration:underline;text-underline-offset:4px;padding:8px 8px;cursor:pointer}
@media (max-width:560px){.ask{flex-direction:column;gap:6px}.ask input{flex:none;width:100%}.go{width:100%}}
@media print{.band{display:none}}
`;

/** The band at the top of the check and guide pages. `form` goes to the check, which runs it at once. */
export function band(h1: string, lead: string, form: string): string {
  return `<header class="band"><div class="in"><nav aria-label="Main"><a class="b" href="/"><img src="/icon.png" alt="" width="30" height="30" style="border-radius:8px">Counterparty MCP</a><a class="n" href="/#pay">Prices</a></nav>
<h1>${h1}</h1><p class="lead">${lead}</p>${form}</div></header>`;
}

/** Which lists the stored index really holds, in words for the pages: "US", or "US, UN, UK and EU". */
export function listWords(lists: readonly string[] | undefined): { short: string; long: string; eu: boolean; all: boolean } {
  const un = !!lists?.includes("un"), uk = !!lists?.includes("uk"), eu = !!lists?.includes("eu");
  const names = ["US", ...(un ? ["UN"] : []), ...(uk ? ["UK"] : []), ...(eu ? ["EU"] : [])];
  const long = ["U.S. Treasury (OFAC)", ...(un ? ["UN Security Council"] : []), ...(uk ? ["UK government"] : []), ...(eu ? ["European Union"] : [])];
  const join = (a: string[]) => (a.length > 1 ? `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}` : a[0]!);
  return { short: join(names), long: join(long), eu, all: un && uk && eu };
}
