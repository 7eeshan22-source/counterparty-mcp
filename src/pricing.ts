/**
 * Single source of truth for prices. Amounts are USD; USDC has 6 decimals so
 * $0.01 = 10_000 atomic units. Keep every paid price >= $0.01 so the same price
 * works on Stripe's stablecoin rails too (Stripe's minimum is 0.01 USDC).
 */
export type ToolName =
  | "resolve_company"
  | "screen_sanctions"
  | "screen_sanctions_batch"
  | "sec_filings"
  | "financial_snapshot"
  | "lei_lookup"
  | "counterparty_brief";

export interface ToolPrice {
  usd: number;
  tier: "free" | "basic" | "premium";
  trialEligible: boolean;
}

export const PRICES: Record<ToolName, ToolPrice> = {
  resolve_company: { usd: 0, tier: "free", trialEligible: false },
  lei_lookup: { usd: 0.01, tier: "basic", trialEligible: true },
  screen_sanctions: { usd: 0.02, tier: "basic", trialEligible: true },
  sec_filings: { usd: 0.02, tier: "basic", trialEligible: true },
  financial_snapshot: { usd: 0.03, tier: "basic", trialEligible: true },
  counterparty_brief: { usd: 0.15, tier: "premium", trialEligible: false },
  // Up to 25 names per call: $0.008 a name, against $0.02 for one screen_sanctions call.
  screen_sanctions_batch: { usd: 0.2, tier: "premium", trialEligible: false },
};

export function toAtomic(usd: number, decimals = 6): string {
  // Avoid float drift: round to integer micro-units.
  return BigInt(Math.round(usd * 10 ** decimals)).toString();
}

export function isPaid(tool: ToolName): boolean {
  return PRICES[tool].usd > 0;
}
