// Live smoke tests against the production endpoint. Read-only: never signs or pays.
const BASE = process.env.MCP_BASE ?? "https://counterparty-mcp.7eeshan.workers.dev";
const PAY_TO = "0x0DdA4EF44779070cd1C4e3Ac630723D1f318b9D6".toLowerCase();
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913".toLowerCase();
const results = [];
let id = 1;
async function t(group, name, fn) {
  const t0 = Date.now();
  try { const note = await fn(); results.push({ group, name, ok: true, ms: Date.now() - t0, note: note ?? "" }); }
  catch (e) { results.push({ group, name, ok: false, ms: Date.now() - t0, note: String(e.message || e).slice(0, 200) }); }
}
const must = (c, m) => { if (!c) throw new Error(m); };
async function rpc(method, params, extra = {}) {
  const r = await fetch(`${BASE}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "x-counterparty-probe": "ops", ...extra.headers }, body: extra.raw ?? JSON.stringify({ jsonrpc: "2.0", id: id++, method, params }) });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = null; }
  return { status: r.status, json, text, headers: r.headers };
}
const call = (name, args, meta) => rpc("tools/call", { name, arguments: args, ...(meta ? { _meta: meta } : {}) });
const parsed = (res) => JSON.parse(res.json.result.content[0].text);

await t("Website & discovery", "Health check reports Base mainnet", async () => {
  const j = await (await fetch(`${BASE}/health`)).json();
  must(j.ok && j.network === "eip155:8453" && j.payTo_configured, JSON.stringify(j)); return "eip155:8453, payTo set";
});
await t("Website & discovery", "Landing page serves HTML to browsers", async () => {
  const r = await fetch(BASE, { headers: { accept: "text/html" } }); const h = await r.text();
  must(r.status === 200 && /<title>[^<]*Counterparty MCP/.test(h), `status ${r.status}`); return "200, title present";
});
await t("Website & discovery", "Agents hitting / are redirected to llms.txt", async () => {
  const r = await fetch(BASE, { redirect: "manual" }); must(r.status === 302 && r.headers.get("location")?.endsWith("/llms.txt"), `status ${r.status}`); return "302 → /llms.txt";
});
for (const p of ["/llms.txt", "/llms-full.txt", "/pricing.json", "/.well-known/mcp/server.json", "/icon.png"]) {
  await t("Website & discovery", `GET ${p}`, async () => { const r = await fetch(BASE + p); const b = await r.arrayBuffer(); must(r.status === 200 && b.byteLength > 100, `status ${r.status}, ${b.byteLength} B`); return `200, ${b.byteLength} B`; });
}
await t("Website & discovery", "pricing.json matches the published price list", async () => {
  const s = JSON.stringify(await (await fetch(`${BASE}/pricing.json`)).json());
  for (const [k, v] of Object.entries({ lei_lookup: 0.01, screen_sanctions: 0.02, sec_filings: 0.02, financial_snapshot: 0.03, counterparty_brief: 0.15 }))
    must(s.includes(k) && s.includes(String(v)), `${k} ${v} missing`);
  return "5 paid prices match";
});
await t("Website & discovery", "Unknown path returns 404", async () => { const r = await fetch(`${BASE}/nope-${Date.now()}`); must(r.status === 404, `status ${r.status}`); return "404"; });

await t("MCP protocol", "initialize", async () => {
  const r = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1" } });
  must(r.json?.result?.serverInfo?.name === "counterparty-mcp", r.text.slice(0, 120)); return `server ${r.json.result.serverInfo.version}, protocol ${r.json.result.protocolVersion}`;
});
await t("MCP protocol", "tools/list returns all 7 tools with input schemas", async () => {
  const tools = (await rpc("tools/list", {})).json.result.tools;
  const names = tools.map((x) => x.name).sort().join(",");
  must(names === "counterparty_brief,financial_snapshot,lei_lookup,resolve_company,screen_sanctions,screen_sanctions_batch,sec_filings", names);
  must(tools.every((x) => x.inputSchema?.type === "object"), "schema missing"); return "7 tools";
});
await t("MCP protocol", "Unknown tool is rejected", async () => { const r = await call("delete_everything", {}); must(r.json?.error || r.json?.result?.isError, r.text.slice(0, 120)); return "rejected"; });
await t("MCP protocol", "Malformed JSON is rejected", async () => { const r = await rpc(null, null, { raw: "{not json" }); must(r.status >= 400 || r.json?.error, `status ${r.status}`); return `HTTP ${r.status}`; });

await t("Free tool, live data", "resolve_company('Apple') → CIK 0000320193", async () => {
  const j = parsed(await call("resolve_company", { query: "Apple" })); must(j.candidates[0].cik === "0000320193", JSON.stringify(j).slice(0, 120)); return "Apple Inc., AAPL";
});
await t("Free tool, live data", "resolve_company('MSFT') by ticker", async () => {
  const j = parsed(await call("resolve_company", { query: "MSFT" })); must(j.candidates.some((c) => c.ticker === "MSFT"), JSON.stringify(j).slice(0, 120)); return j.candidates[0].name;
});
await t("Free tool, live data", "resolve_company with nonsense handled cleanly", async () => {
  const r = await call("resolve_company", { query: "zzqqxx unlikely co 9876" }); must(r.json?.result, r.text.slice(0, 120)); return "handled";
});

const expect = { lei_lookup: [{ name: "Apple Inc" }, "10000"], screen_sanctions: [{ name: "Rosneft" }, "20000"], sec_filings: [{ cik: "320193" }, "20000"], financial_snapshot: [{ cik: "320193" }, "30000"], counterparty_brief: [{ query: "AAPL" }, "150000"] };
for (const [tool, [args, amount]] of Object.entries(expect)) {
  await t("Payment challenges", `${tool} asks for ${Number(amount) / 1e6} USDC`, async () => {
    const res = (await call(tool, args)).json.result; must(res.isError, "no challenge");
    const pr = res.structuredContent; const a = pr.accepts[0];
    must(pr.x402Version === 2, "x402Version"); must(a.scheme === "exact", a.scheme); must(a.network === "eip155:8453", a.network);
    must(a.amount === amount, `amount ${a.amount}`); must(a.payTo.toLowerCase() === PAY_TO, a.payTo); must(a.asset.toLowerCase() === USDC, a.asset);
    must(a.extra?.name === "USD Coin" && a.extra?.version === "2", JSON.stringify(a.extra));
    return `exact, ${a.amount} atomic USDC on Base → 0x0DdA…9D6`;
  });
}
await t("Payment challenges", "Bazaar discovery metadata on challenge", async () => {
  const pr = (await call("screen_sanctions", { name: "Rosneft" })).json.result.structuredContent;
  must(JSON.stringify(pr).includes("bazaar"), "no bazaar"); return "bazaar extension declared";
});

const fakeAuth = () => ({ "x402/payment": { x402Version: 2, accepted: { scheme: "exact", network: "eip155:8453", amount: "20000", asset: USDC, payTo: PAY_TO, maxTimeoutSeconds: 120, extra: { name: "USD Coin", version: "2" } },
  payload: { signature: "0x" + "11".repeat(65), authorization: { from: "0x000000000000000000000000000000000000dEaD", to: PAY_TO, value: "20000", validAfter: "0", validBefore: String(Math.floor(Date.now() / 1000) + 100), nonce: "0x" + (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "").slice(0, 64) } } } });
const rejects = (r) => { const res = r.json?.result; must(res?.isError || r.json?.error, "accepted!? " + r.text.slice(0, 160)); const txt = JSON.stringify(r.json); must(!/potential_match|"hits"/.test(txt), "tool output leaked"); return (txt.match(/(?:\\"|")error(?:\\"|"):(?:\\"|")([a-z_]+)/)?.[1]) ?? "rejected"; };
await t("Free check, live data", "A listed bank is found, with the lists named (or today's free calls are used)", async () => {
  const r = (await call("screen_sanctions", { name: "Bank Melli", type: "any" })).json.result;
  if (r.structuredContent?.x402Version) return "free calls used from this address";
  const d = JSON.parse(r.content[0].text); const lists = d.lists_screened.map((l) => l.list);
  must(d.potential_match && lists.length >= 2, `match ${d.potential_match}, lists ${lists}`); return lists.join(", ");
});
await t("Payment security", "Forged signature rejected, no output", async () => rejects(await call("screen_sanctions", { name: "Rosneft" }, fakeAuth())));
await t("Payment security", "Underpayment (0.01 for a 0.02 tool) rejected", async () => { const m = fakeAuth(); m["x402/payment"].accepted.amount = "10000"; m["x402/payment"].payload.authorization.value = "10000"; return rejects(await call("screen_sanctions", { name: "Rosneft" }, m)); });
await t("Payment security", "Payment to another address rejected", async () => { const m = fakeAuth(); m["x402/payment"].accepted.payTo = "0x1111111111111111111111111111111111111111"; m["x402/payment"].payload.authorization.to = "0x1111111111111111111111111111111111111111"; return rejects(await call("screen_sanctions", { name: "Rosneft" }, m)); });
await t("Payment security", "Wrong network (Base Sepolia) rejected", async () => { const m = fakeAuth(); m["x402/payment"].accepted.network = "eip155:84532"; return rejects(await call("screen_sanctions", { name: "Rosneft" }, m)); });
await t("Payment security", "Long-lived authorization (1 day) rejected", async () => { const m = fakeAuth(); m["x402/payment"].payload.authorization.validBefore = String(Math.floor(Date.now() / 1000) + 86400); return rejects(await call("screen_sanctions", { name: "Rosneft" }, m)); });
await t("Payment security", "Garbage payment object rejected", async () => rejects(await call("counterparty_brief", { query: "AAPL" }, { "x402/payment": { hello: "world" } })));

await t("Validation & limits", "Missing required argument rejected", async () => { const r = await call("screen_sanctions", {}); must(r.json?.error || r.json?.result?.isError, r.text.slice(0, 120)); return "rejected"; });
await t("Validation & limits", "Wrong argument type rejected", async () => { const r = await call("sec_filings", { cik: 12345 }); must(r.json?.error || r.json?.result?.isError, r.text.slice(0, 120)); return "rejected"; });
await t("Validation & limits", "Oversized body (100 KB) refused", async () => { const r = await rpc(null, null, { raw: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { pad: "x".repeat(100_000) } }) }); must(r.status === 413 || r.status === 400, `status ${r.status}`); return `HTTP ${r.status}`; });
await t("Validation & limits", "CORS preflight answered", async () => { const r = await fetch(`${BASE}/mcp`, { method: "OPTIONS", headers: { origin: "https://example.com", "access-control-request-method": "POST" } }); must(r.status < 300 && r.headers.get("access-control-allow-origin"), `status ${r.status}`); return `HTTP ${r.status}`; });

await t("Performance", "10 sequential tools/list calls", async () => { const ts = []; for (let i = 0; i < 10; i++) { const s = Date.now(); await rpc("tools/list", {}); ts.push(Date.now() - s); } ts.sort((a, b) => a - b); return `median ${ts[5]} ms, max ${ts[9]} ms`; });
const failed = results.filter((r) => !r.ok);
const md = [`### Health: ${results.length - failed.length}/${results.length} checks passed`, "", "| | Check | Result |", "|---|---|---|",
  ...results.map((r) => `| ${r.ok ? "✅" : "❌"} | ${r.group}: ${r.name} | ${String(r.note).replace(/\|/g, "/")} |`)].join("\n");
const fs = await import("node:fs");
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
fs.writeFileSync(process.env.OUT ?? "health.md", md + "\n");
console.log(md);
process.exit(failed.length ? 1 : 0);
