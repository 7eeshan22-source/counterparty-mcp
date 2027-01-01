import { describe, expect, it } from "vitest";
import { makeEnv } from "./helpers";
import worker from "../src/index";
import { checkHtml } from "../src/checkPage";
import { landingHtml } from "../src/discovery";
import { GUIDES, guideHtml } from "../src/guides";
import { IBAN_LENGTH } from "../src/payCheck";

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const get = (p: string) => worker.fetch(new Request(`https://cp.test${p}`, { headers: { accept: "text/html" } }), makeEnv(), ctx);
const home = landingHtml("https://cp.test", "eip155:8453", [], { credits: true, trialPerDay: 3, lists: ["sdn", "un", "uk", "eu"] });

describe("tools on the public pages", () => {
  it("open with an example, a list box for each list that is really loaded, and a labelled example", () => {
    expect(home.match(/<li data-l="/g)).toHaveLength(4);
    expect(checkHtml("https://cp.test").match(/<li data-l="/g)).toHaveLength(1);
    expect(home).toContain("Example with a made-up company");
    for (const id of ["checkform", "iban", "signs", "file-print", "listform"]) expect(home, id).toContain(`id="${id}"`);
  });
  it("send nothing typed into the bank account or warning-sign checks", () => {
    const js = home.slice(home.indexOf("/* The bank account."), home.indexOf("</script>", home.indexOf("/* The bank account.")));
    expect(js.length).toBeGreaterThan(1000);
    expect(js).not.toContain("fetch(");
  });
  it("never send a name that can't be compared, so no free check is used and none is sold", () => {
    const run = home.slice(home.indexOf("function run(name)"));
    expect(run.indexOf("if(!latin(name))")).toBeGreaterThan(0);
    expect(run.indexOf("if(!latin(name))")).toBeLessThan(run.indexOf('rpc("screen_sanctions"'));
  });
  it("know the IBAN length of each country", () => {
    const published: Record<string, string> = { OM: "OM810180000001299123456", AE: "AE070331234567890123456", DE: "DE89370400440532013000", GB: "GB29NWBK60161331926819", PT: "PT50000201231234567890154", PL: "PL61109010140000071219812874" };
    for (const [c, v] of Object.entries(published)) expect(IBAN_LENGTH[c], c).toBe(v.length);
    expect(Object.keys(IBAN_LENGTH).every((c) => /^[A-Z]{2}$/.test(c))).toBe(true);
  });
});

describe("the look", () => {
  it("serves its own fonts, and the page may load no others", async () => {
    for (const f of ["/fonts/besley.woff2", "/fonts/hanken.woff2"]) {
      const r = await get(f);
      expect(r.headers.get("content-type")).toBe("font/woff2");
      expect((await r.arrayBuffer()).byteLength).toBeGreaterThan(20_000);
    }
    expect((await get("/")).headers.get("content-security-policy")).toContain("font-src 'self'");
    expect(home).not.toMatch(/https:\/\/fonts\./);
  });
  it("gives every guide a card line and one heading, and the two tool pages their tool", () => {
    for (const [p, g] of Object.entries(GUIDES)) {
      const h = guideHtml("https://cp.test", p);
      expect(g.card.length, p).toBeGreaterThan(10);
      expect(h.match(/<h1/g), p).toHaveLength(1);
      expect(g.title.length, p).toBeLessThanOrEqual(65);
    }
    expect(guideHtml("https://cp.test", "/iban-checker")).toContain('id="iban"');
    expect(guideHtml("https://cp.test", "/invoice-fraud-check")).toContain('id="signs"');
  });
});
