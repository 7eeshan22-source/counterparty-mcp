import { describe, expect, it } from "vitest";
import { checkHtml } from "../src/checkPage";

const html = checkHtml("https://example.test", { credits: true });
const script: string = html.split("<script>")[1]?.split("</script>")[0] ?? "";

describe("/check page", () => {
  it("keeps the escapes inside the script's own strings", () => {
    // A real line break inside a quoted string would stop the whole script from running.
    expect(script).toContain('"\\r\\n"');
    expect(script).toContain('"\\uFEFF"');
  });
  it("offers a dated record of the free screen", () => {
    expect(script).toContain("Download record (CSV)");
    expect(script).toContain("list_loaded_at");
    expect(html).toContain('id="printrec"');
  });
  it("spends credit only after the visitor presses the brief button", () => {
    const start = script.indexOf("function brief(name)");
    const auto = script.slice(start, script.indexOf("function runBrief"));
    expect(auto).toContain("Run the full brief for $");
    expect(auto).not.toContain("fetch(");
  });
  it("shows the price of a list check on its button and never starts it alone", () => {
    expect(html).toContain("Check the list for $0.20");
    expect(script.match(/screen_sanctions_batch/g)!.length).toBe(1);
    expect(script.indexOf("screen_sanctions_batch")).toBeGreaterThan(script.indexOf('lf.addEventListener("submit"'));
  });
});
