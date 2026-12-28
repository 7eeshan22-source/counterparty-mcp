import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PRICES } from "../src/pricing";

describe("docs/LISTING.md", () => {
  it("quotes the same prices as src/pricing.ts", () => {
    const doc = readFileSync("docs/LISTING.md", "utf8");
    for (const [tool, p] of Object.entries(PRICES)) {
      if (p.usd === 0) continue;
      const line = doc.split("\n").find((l) => l.includes(`**${tool}**`));
      expect(line, tool).toBeDefined();
      expect(line).toContain(`$${p.usd.toFixed(2)}`);
    }
  });
});
