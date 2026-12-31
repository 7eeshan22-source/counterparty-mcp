import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { makeEnv, MemoryKV } from "./helpers";
import worker, { INDEXNOW_KEY } from "../src/index";
import { checkHtml } from "../src/checkPage";
import { listWords } from "../src/look";
import { parseUk, parseUn, UK_PAGE, UN_PAGE } from "../src/data/lists";
import { canScreen, quickFilter, scoreNormalized } from "../src/data/match";
import { screenBatch } from "../src/data/screening";
import { _resetSdnCache, downloadSdn, LISTS_KV_KEY, refreshSdnIndex, screen } from "../src/data/ofac";

const fx = (n: string) => readFileSync(fileURLToPath(new URL(`./fixtures/${n}`, import.meta.url).href), "utf8");
/** Answers each list's file by its name in the address; anything not given is a 404. */
const host = (over: Record<string, () => Response> = {}) => (async (u: string) => {
  const files: Record<string, () => Response> = {
    "CONS_PRIM.CSV": () => new Response("", { status: 404 }), "CONS_ALT.CSV": () => new Response("", { status: 404 }),
    "SDN.CSV": () => new Response(fx("SDN.CSV")), "ALT.CSV": () => new Response(fx("ALT.CSV")),
    "consolidated.xml": () => new Response(fx("UN.xml")), "UK-Sanctions-List.csv": () => new Response(fx("UK.csv")), ...over,
  };
  const k = Object.keys(files).find((f) => String(u).endsWith(`/${f}`));
  return k ? files[k]!() : new Response("", { status: 404 });
}) as unknown as typeof fetch;

beforeEach(() => _resetSdnCache());

describe("UN and UK sanctions lists", () => {
  it("reads the UN file: joined names, aliases, entities, and no empty or 'na' aliases", () => {
    const [p, e] = parseUn(fx("UN.xml"));
    expect(p).toMatchObject({ id: "UN-EXi.001", name: "SAMPLE TEST PERSON", type: "individual", programs: ["UN Example"], aliases: ["Sampel Tist", "Abu Example"], remarks: "Made up for tests & nothing else", list: "un" });
    expect(e).toMatchObject({ id: "UN-EXe.002", name: "NIMBUS & SONS SHIPPING COMPANY", type: "", aliases: ["Nimbus Lines"] });
  });

  it("reads the UK file: rows with one Unique ID are one entry, named by its primary name", () => {
    const uk = parseUk(fx("UK.csv"));
    expect(uk).toHaveLength(2);
    expect(uk[0]).toMatchObject({ id: "UK-EXA0001", name: "VOSTOK EXAMPLE JOINT BANK", aliases: ["VOSTOK EXAMPLE BANK LLC"], type: "", list: "uk" });
    expect(uk[1]).toMatchObject({ name: "ALEX Q SMITHSON", type: "individual" });
    expect(parseUk("a page, not a list\r\n1,2")).toEqual([]);
  });

  it("screens all the lists together and names each one it covered", async () => {
    const r = await screen("Nimbus and Sons Shipping", { fetchImpl: host() });
    expect(r.hits[0]).toMatchObject({ sdn_id: "UN-EXe.002", list: "UN Security Council", source_url: UN_PAGE });
    expect(r.lists_screened.map((l) => l.list)).toEqual(["OFAC SDN", "UN Security Council", "UK Sanctions List"]);
    expect((await screen("Vostok Example Bank", { fetchImpl: host() })).hits[0]).toMatchObject({ list: "UK Sanctions List", source_url: UK_PAGE });
  });

  it("leaves a list out, and doesn't claim it, when its host fails", async () => {
    const idx = await downloadSdn(host({ "consolidated.xml": () => new Response("down", { status: 503 }) }));
    expect(idx.entries.some((e) => e.list === "un")).toBe(false);
    expect(idx.entries.some((e) => e.list === "uk")).toBe(true);
    const r = await screen("Nimbus and Sons Shipping", { fetchImpl: host({ "consolidated.xml": () => new Response("<html>maintenance</html>") }) });
    expect(r.lists_screened.map((l) => l.list)).not.toContain("UN Security Council");
  });
});

describe("names it can't compare", () => {
  it("are never reported as clear", async () => {
    for (const n of ["شركة الأمل", "Газпром", "The Company Ltd", "--"]) expect(canScreen(n), n).toBe(false);
    for (const n of ["José Pérez", "A & B", "3M", "Al Amal شركة Trading"]) expect(canScreen(n), n).toBe(true);
    const b = await screenBatch(["شركة الأمل", "Quiet Bakery"], { fetchImpl: host() });
    expect(b.results[0]).toMatchObject({ name: "شركة الأمل", decision: "review" });
    expect(b.results[0]!.not_checked).toContain("not checked");
    expect(b.summary).toMatchObject({ clear: 1, review: 1 });
  });
});

describe("quick filter", () => {
  it("never drops a name that the exact score would have kept", () => {
    const words = ["AL", "AHMED", "KHAN", "SHIPPING", "OIL", "BANK", "MARITIME", "PETROV", "STAR", "7", "KOREA", "TRADE", "TRADING"];
    let x = 11;
    const rnd = (n: number) => (x = (x * 48271) % 2147483647) % n;
    const name = () => Array.from({ length: 1 + rnd(4) }, () => { const w = words[rnd(words.length)]!; return rnd(4) ? w : w.slice(1) || w; }).join(" ");
    const all = Array.from({ length: 1500 }, name);
    let kept = 0;
    for (const t of [0.8, 0.88, 1]) for (let i = 0; i < 25; i++) {
      const q = name(), f = quickFilter(q, t);
      for (const c of all) if (scoreNormalized(q, c) >= t) { kept++; expect(f(c), `${q} | ${c} | ${t}`).toBe(true); }
    }
    expect(kept).toBeGreaterThan(100);
  });
});

describe("page wording follows the lists that are really loaded", () => {
  it("names only the US lists until the others are stored", () => {
    expect(listWords([]).short).toBe("US");
    expect(listWords(["sdn", "un"]).short).toBe("US and UN");
    expect(checkHtml("https://x.test")).not.toMatch(/UN Security Council|UK government/);
    const all = checkHtml("https://x.test", { lists: ["sdn", "non_sdn", "un", "uk"] });
    expect(all).toContain("US, UN and UK");
    expect(all).toContain("UN Security Council and UK government");
  });
  it("the refresh stores which lists it loaded, and the page reads that", async () => {
    const kv = new MemoryKV() as unknown as KVNamespace;
    await refreshSdnIndex(kv, host());
    expect(await kv.get(LISTS_KV_KEY)).toBe('["sdn","un","uk"]');
    const env = makeEnv({ LEDGER: kv });
    const get = async (p: string) => (await worker.fetch(new Request(`https://cp.test${p}`, { headers: { accept: "text/html" } }), env, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext)).text();
    for (const p of ["/", "/check", "/sanctions-check-oman-uae"]) expect(await get(p), p).toContain("US, UN and UK");
    expect(await get(`/${INDEXNOW_KEY}.txt`)).toBe(INDEXNOW_KEY);
    expect(await get("/sitemap.xml")).toContain("/sanctions-check-oman-uae");
  });
});
