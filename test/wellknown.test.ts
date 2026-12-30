import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { makeEnv } from "./helpers";

const ctx = { waitUntil() {}, passThroughOnException() {} } as any;

describe("/.well-known/x402", () => {
  it("lists every paid HTTP route with price and all accepted networks", async () => {
    const env = makeEnv({ X402_EXTRA_NETWORKS: "eip155:137,eip155:42161", FREE_TRIAL_CALLS_PER_DAY: "3" });
    for (const path of ["/.well-known/x402", "/.well-known/x402.json"]) {
      const res = await worker.fetch(new Request(`https://cp.test${path}`), env, ctx);
      expect(res.status).toBe(200);
      const m: any = await res.json();
      expect(m.x402Version).toBe(2);
      expect(m.kind).toBe("resource-server");
      const urls = m.resources.map((r: any) => r.url.replace(/^https?:\/\/[^/]+/, ""));
      expect(urls).toContain("/x402/screen_sanctions");
      expect(urls).not.toContain("/x402/resolve_company");
      const ss = m.resources.find((r: any) => r.url.endsWith("/x402/screen_sanctions"));
      expect(ss.price_usd).toBe(0.02);
      expect(ss.accepts.map((a: any) => a.network)).toEqual([env.X402_NETWORK, "eip155:137", "eip155:42161"]);
      expect(m.free_trial).toMatch(/3 free calls per day/);
    }
  });

  it("listed URLs answer an unpaid GET with 402", async () => {
    const env = makeEnv();
    const m: any = await (await worker.fetch(new Request("https://cp.test/.well-known/x402"), env, ctx)).json();
    const path = new URL(m.resources[0].url).pathname;
    const res = await worker.fetch(new Request(`https://cp.test${path}`), env, ctx);
    expect(res.status).toBe(402);
    expect(res.headers.get("payment-required")).toBeTruthy();
  });
});

describe("search engines", () => {
  it("get a page list, and each public page names its own address", async () => {
    const env = makeEnv();
    const get = async (path: string) => (await worker.fetch(new Request(`https://cp.test${path}`, { headers: { accept: "text/html" } }), env, ctx)).text();
    expect(await get("/robots.txt")).toMatch(/Disallow: \/x402[\s\S]*Sitemap: https?:\/\/.*\/sitemap\.xml/);
    const map = await get("/sitemap.xml");
    expect(map.match(/<loc>/g)!.length).toBe(2);
    for (const path of ["/", "/check"]) {
      const html = await get(path);
      expect(html).toMatch(new RegExp(`rel="canonical" href="https?://[^"]+${path}"`));
      expect(html).toContain('property="og:title"');
    }
  });
});
