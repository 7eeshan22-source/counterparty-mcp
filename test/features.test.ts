/**
 * Explained screening decisions, OFAC non-SDN lists, re-screen change summaries, batch screening,
 * the Markdown brief report and the landing page. Runs under vitest (CI) and offline with
 * sim/run-tests.sh.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { handleHttpX402, handleMcp } from "../src/index";
import worker from "../src/index";
import { _resetSdnCache, buildIndex, refreshSdnIndex, SDN_KV_KEY, type SanctionsHit } from "../src/data/ofac";
import { _resetTickerCache } from "../src/data/sec";
import { explainMatch } from "../src/data/match";
import { changesSince, decide, screenBatch } from "../src/data/screening";
import { briefMarkdown } from "../src/report";
import { landingHtml, llmsFullTxt, pricingJson } from "../src/discovery";
import { cspFor } from "../src/security";
import { PRICES } from "../src/pricing";
import { fakeFacilitator, fx, makeEnv, makePayment, MemoryKV, mockFetch } from "./helpers";
import type { Env } from "../src/env";

let id = 0;
async function call(env: Env, rc: any, name: string, args: any, _meta?: any) {
  const req = new Request("https://cp.test/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args, ...(_meta ? { _meta } : {}) } }),
  });
  const body: any = await (await handleMcp(req, env, rc)).json();
  if (body.error) throw new Error(JSON.stringify(body.error));
  return body.result;
}
const parse = (r: any) => JSON.parse(r.content[0].text);

/** KV holding an index built from the SDN and the non-SDN fixtures. */
function fullKV() {
  const kv = new MemoryKV();
  kv.store.set(SDN_KV_KEY, JSON.stringify({ at: Date.now(), entries: buildIndex(fx("SDN.CSV"), fx("ALT.CSV"), fx("CONS_PRIM.CSV"), fx("CONS_ALT.CSV")) }));
  return kv as unknown as KVNamespace;
}

const hit = (id: string, strength: "strong" | "moderate" | "weak", name = "X"): SanctionsHit => ({
  sdn_id: id, list: "OFAC SDN", matched_name: name, primary_name: name, score: 0.9, type: "entity", programs: [], remarks: "", source_url: "",
  explanation: { method: "partial", shared_words: [], query_only_words: [], listed_only_words: [], strength, summary: "" },
});

beforeEach(() => {
  _resetSdnCache();
  _resetTickerCache();
});

describe("match explanations", () => {
  it("names the method and the words that agree or differ", () => {
    expect(explainMatch("ROSNEFT OIL COMPANY", "ROSNEFT OIL COMPANY", 1)).toMatchObject({ method: "exact", strength: "strong" });
    expect(explainMatch("Rosneft Oil Company, PJSC", "ROSNEFT OIL COMPANY", 1)).toMatchObject({ method: "normalized", shared_words: ["ROSNEFT", "OIL"] });
    expect(explainMatch("John Q Doe", "DOE, John Q.", 0.97)).toMatchObject({ method: "reordered", strength: "strong" });
    const p = explainMatch("Rosneft Trading", "ROSNEFT OIL COMPANY", 0.9);
    expect(p).toMatchObject({ method: "partial", shared_words: ["ROSNEFT"], query_only_words: ["TRADING"], listed_only_words: ["OIL"], strength: "weak" });
    expect(p.summary).toContain("Check identifiers");
    expect(explainMatch("Aerocaribean", "AEROCARIBBEAN AIRLINES", 0.93)).toMatchObject({ method: "fuzzy", strength: "moderate" });
  });
});

describe("screening decisions and change summaries", () => {
  it("decides clear, review or likely_match from the strongest hit", () => {
    expect(decide([]).decision).toBe("clear");
    expect(decide([hit("1", "weak"), hit("2", "moderate")]).decision).toBe("review");
    expect(decide([hit("1", "weak"), hit("2", "strong")]).decision).toBe("likely_match");
  });

  it("reports new and no-longer-matching entries against an earlier screening", () => {
    expect(changesSince([hit("1", "strong")], ["1"])).toMatchObject({ changed: false, unchanged: 1, summary: "No change since the previous screening." });
    const c = changesSince([hit("1", "strong"), hit("7", "weak", "NEW CO")], ["1", "9"]);
    expect(c).toMatchObject({ changed: true, no_longer_matching: ["9"], unchanged: 1 });
    expect(c.new_hits.map((h) => h.sdn_id)).toEqual(["7"]);
    expect(c.summary).toContain("1 new potential match (NEW CO)");
  });
});

describe("OFAC Consolidated (non-SDN) lists", () => {
  it("indexes the non-SDN files alongside the SDN list, keeping an entity on both once", () => {
    const idx = buildIndex(fx("SDN.CSV"), fx("ALT.CSV"), fx("CONS_PRIM.CSV"), fx("CONS_ALT.CSV"));
    expect(idx.filter((e) => e.id === "7140")).toHaveLength(1);
    expect(idx.find((e) => e.id === "7140")!.list).toBeUndefined();
    expect(idx.find((e) => e.id === "31001")).toMatchObject({ list: "non_sdn", programs: ["FSE-IR"], aliases: ["GLOBEX MARITIME"] });
  });

  it("the refresh still stores the SDN list when the non-SDN files are unavailable", async () => {
    const kv = new MemoryKV() as unknown as KVNamespace;
    expect(await refreshSdnIndex(kv, mockFetch().impl)).toBe(3); // CONS_* answer 404 in mockFetch
    _resetSdnCache();
    const withCons = mockFetch({ "CONS_PRIM.CSV": () => new Response(fx("CONS_PRIM.CSV")), "CONS_ALT.CSV": () => new Response(fx("CONS_ALT.CSV")) });
    expect(await refreshSdnIndex(kv, withCons.impl)).toBe(4);
  });

  it("screen_sanctions finds a non-SDN entry and says which lists it covered", async () => {
    const env = makeEnv({ LEDGER: fullKV() });
    const { f } = fakeFacilitator();
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f }, "screen_sanctions", { name: "Globex Maritime" }, { "x402/payment": makePayment("20000") });
    const b = parse(r);
    expect(b.hits[0]).toMatchObject({ sdn_id: "31001", list: "OFAC Consolidated (non-SDN)", matched_name: "GLOBEX MARITIME" });
    expect(b.lists_screened).toEqual([{ list: "OFAC SDN", entries: 3 }, { list: "OFAC Consolidated (non-SDN)", entries: 1 }]);
  });
});

describe("screen_sanctions output", () => {
  it("adds a decision, recommended action, explanation and audit time", async () => {
    const env = makeEnv();
    const { f } = fakeFacilitator();
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f }, "screen_sanctions", { name: "Rosneft Oil Company PJSC" }, { "x402/payment": makePayment("20000") });
    const b = parse(r);
    expect(b).toMatchObject({ query: "Rosneft Oil Company PJSC", potential_match: true, decision: "likely_match", threshold: 0.88 });
    expect(b.recommended_action).toMatch(/Do not proceed/);
    expect(b.hits[0].explanation).toMatchObject({ method: "normalized", strength: "strong" });
    expect(Date.parse(b.screened_at)).toBeGreaterThan(0);
    expect(b.changes).toBeUndefined();
  });

  it("a clean name is clear", async () => {
    const env = makeEnv();
    const { f } = fakeFacilitator();
    const b = parse(await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f }, "screen_sanctions", { name: "Apple Inc." }, { "x402/payment": makePayment("20000") }));
    expect(b).toMatchObject({ decision: "clear", potential_match: false, hits: [] });
  });

  it("re-screening with previous_hit_ids returns a change summary", async () => {
    const env = makeEnv();
    const { f } = fakeFacilitator();
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f }, "screen_sanctions", { name: "Rosneft Oil Company", previous_hit_ids: ["7140", "555"] }, { "x402/payment": makePayment("20000") });
    expect(parse(r).changes).toMatchObject({ changed: true, new_hits: [], no_longer_matching: ["555"], unchanged: 1 });
  });
});

describe("screen_sanctions_batch", () => {
  it("is a premium paid tool at $0.20 that never uses the free trial", async () => {
    expect(PRICES.screen_sanctions_batch).toEqual({ usd: 0.2, tier: "premium", trialEligible: false });
    const env = makeEnv({ FREE_TRIAL_CALLS_PER_DAY: "5" });
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl }, "screen_sanctions_batch", { names: ["Rosneft Oil", "Apple Inc"] });
    expect(r.isError).toBe(true);
    expect(r.structuredContent.accepts[0].amount).toBe("200000");
    expect(r.structuredContent.extensions.bazaar.info.input.example).toEqual({ names: ["Rosneft", "Acme Trading LLC"] });
  });

  it("screens each name once, counts decisions and lists matches first", async () => {
    const env = makeEnv();
    const { f, calls } = fakeFacilitator();
    const names = ["Apple Inc", "Rosneft Oil Company", "apple inc ", "John Q Doe", "Tesla"];
    const r = await call(env, { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f }, "screen_sanctions_batch", { names }, { "x402/payment": makePayment("200000") });
    expect(r.isError).toBeFalsy();
    expect(calls.settle).toBe(1);
    const b = parse(r);
    expect(b.summary).toEqual({ screened: 4, clear: 2, review: 0, likely_match: 2 });
    expect(b.decision).toBe("likely_match");
    expect(b.skipped).toBe(1);
    expect(b.results.map((x: any) => x.decision)).toEqual(["likely_match", "likely_match", "clear", "clear"]);
    const ros = b.results.find((x: any) => x.name === "Rosneft Oil Company");
    expect(ros.top_hits[0]).toMatchObject({ sdn_id: "7140", list: "OFAC SDN" });
    expect(ros.top_hits[0].why).toBeTruthy();
    expect(b.disclaimer).toBeTruthy();
  });

  it("rejects an empty or oversized list without charging", async () => {
    const env = makeEnv();
    const { f, calls } = fakeFacilitator();
    const rc = { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f };
    expect((await call(env, rc, "screen_sanctions_batch", { names: [] }, { "x402/payment": makePayment("200000") })).isError).toBe(true);
    const many = Array.from({ length: 26 }, (_, i) => `Company ${i}`);
    expect((await call(env, rc, "screen_sanctions_batch", { names: many }, { "x402/payment": makePayment("200000") })).isError).toBe(true);
    expect(calls.settle).toBe(0);
  });

  it("skips names that are too short instead of failing the batch", async () => {
    const r = await screenBatch(["  ", "Rosneft Oil Company"], { kv: makeEnv().LEDGER });
    expect(r.summary.screened).toBe(1);
    expect(r.skipped).toBe(1);
  });

  it("works on the plain-HTTP route with |-separated names", async () => {
    const env = makeEnv();
    const { f } = fakeFacilitator();
    const pay = btoa(JSON.stringify(makePayment("200000")));
    const res = await handleHttpX402(
      new Request("https://x.test/x402/screen_sanctions_batch?names=Rosneft%20Oil%20Company|Acme%2C%20Inc.", { headers: { "payment-signature": pay } }),
      env,
      { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f },
      "screen_sanctions_batch",
    );
    expect(res.status).toBe(200);
    const b: any = await res.json();
    expect(b.results.map((x: any) => x.name).sort()).toEqual(["Acme, Inc.", "Rosneft Oil Company"]);
  });
});

describe("counterparty_brief report", () => {
  it("format=report adds a Markdown report; the default output is unchanged", async () => {
    const env = makeEnv();
    const { f } = fakeFacilitator();
    const rc = { clientIp: "c1", fetchImpl: mockFetch().impl, facilitator: f };
    const plain = parse(await call(env, rc, "counterparty_brief", { query: "SHKY" }, { "x402/payment": makePayment("150000", { nonce: "0x" + "21".repeat(32) }) }));
    expect(plain.report_markdown).toBeUndefined();
    expect(plain.sanctions.decision).toBe("likely_match");
    const rep = parse(await call(env, rc, "counterparty_brief", { query: "SHKY", format: "report" }, { "x402/payment": makePayment("150000", { nonce: "0x" + "22".repeat(32) }) }));
    const md: string = rep.report_markdown;
    expect(md).toMatch(/^# Counterparty brief: Shaky Widgets Corp/);
    expect(md).toContain("**Overall risk: HIGH**");
    expect(md).toContain("| high | potential\\_ofac\\_match |");
    expect(md).toContain("Former names: Rosneft Oil Company");
    expect(md).toContain("| $1.0K | -$200 | $500 | $800 |");
    expect(md).toContain("Not legal advice");
  });

  it("escapes table and link characters coming from data", () => {
    const md = briefMarkdown({ query: "A|B [x](javascript:alert(1))", risk_flags: [{ severity: "high", flag: "a|b", evidence: "javascript:alert(1)" }] });
    expect(md).toContain("A\\|B \\[x\\](javascript:alert(1))");
    expect(md).not.toMatch(/[^\\]\]\(javascript:/);
    expect(md).toContain("| high | a\\|b | javascript:alert(1) |");
  });
});

describe("docs and landing page", () => {
  it("lists the batch tool with its price and gives copy-paste setup for common clients", () => {
    expect(pricingJson("https://cp.test", "eip155:8453").tools.screen_sanctions_batch).toEqual({ usd: 0.2, tier: "premium" });
    const t = llmsFullTxt("https://cp.test", "eip155:8453");
    expect(t).toContain("screen_sanctions_batch](https://cp.test/llms-full.txt#screen_sanctions_batch): $0.20");
    expect(t).toContain("claude mcp add --transport http counterparty https://cp.test/mcp");
    expect(t).toContain(".cursor/mcp.json");
  });

  it("the landing page has a try-it box, setup tabs and accessible structure", () => {
    const html = landingHtml("https://cp.test", "eip155:8453", [], { credits: true, trialPerDay: 3 });
    expect(html).toContain('<a class="skip" href="#main">');
    expect(html).toContain('id="try"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('role="tablist"');
    expect(html).toContain("claude mcp add --transport http counterparty https://cp.test/mcp");
    expect(html).toContain("screen_sanctions_batch");
    expect(html).toContain('id="buy"');
    // Results are written with textContent, never as HTML.
    expect(html).not.toContain("innerHTML");
    // Without a trial, the sanctions button is not offered.
    expect(landingHtml("https://cp.test", "eip155:8453", [], { trialPerDay: 0 })).not.toContain('data-tool="screen_sanctions"');
  });

  it("the page's scripts are all allowed by the CSP and it calls only this server", async () => {
    const html = landingHtml("https://cp.test", "eip155:8453", [], { credits: true, trialPerDay: 3 });
    const csp = await cspFor(html);
    expect((csp.match(/'sha256-/g) ?? []).length).toBe((html.match(/<script>/g) ?? []).length);
    expect(html).not.toMatch(/<script src=/);
    expect(html).toContain('fetch("/mcp"');
  });

  it("the worker serves the new page with the trial setting", async () => {
    const env = makeEnv({ FREE_TRIAL_CALLS_PER_DAY: "3" });
    const res = await worker.fetch(new Request("https://cp.test/", { headers: { accept: "text/html" } }), env, { waitUntil() {}, passThroughOnException() {} } as any);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('data-tool="screen_sanctions"');
  });
});
