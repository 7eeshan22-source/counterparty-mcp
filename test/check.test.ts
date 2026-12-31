import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { makeEnv } from "./helpers";

const ctx = { waitUntil() {}, passThroughOnException() {} } as any;

describe("/check page", () => {
  it("serves the browser checker with its script allowed by the CSP", async () => {
    const res = await worker.fetch(new Request("https://cp.test/check"), makeEnv({ PAYPAL_CLIENT_ID: "x", PAYPAL_CLIENT_SECRET: "y" } as any), ctx);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('id="checkform"');
    expect(html).toContain('data-credits="1"');
    expect(html).toContain("$0.02 a check");
    expect(res.headers.get("content-security-policy")).toMatch(/script-src 'sha256-/);
  });

  it("the landing page links to it", async () => {
    const res = await worker.fetch(new Request("https://cp.test/", { headers: { accept: "text/html" } }), makeEnv(), ctx);
    expect(await res.text()).toContain('href="/check"');
  });
});
