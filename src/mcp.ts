import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Env } from "./env";
import { PRICES, type ToolName } from "./pricing";
import { runPaid, stableStringify } from "./payments/paywall";
import type { FacilitatorClient } from "./payments/x402";
import { canScreen, CANT_SCREEN } from "./data/match";
import { screen } from "./data/ofac";
import { BATCH_MAX_NAMES, decide, screenBatch, screenName } from "./data/screening";
import { briefMarkdown } from "./report";
import { filings, financialSnapshot, resolveCompany, type SecDeps } from "./data/sec";
import { leiByCode, leiSearch, parents } from "./data/gleif";
import { UpstreamError } from "./data/http";
import { bazaarExtension, EXAMPLES, httpBazaarExtension, shapeToJsonSchema } from "./payments/bazaar";
import { paymentRequired, type PaymentRequired } from "./payments/x402";

export const SERVER_INFO = { name: "counterparty-mcp", version: "0.1.2" };

export interface RequestCtx {
  clientIp: string;
  fetchImpl?: typeof fetch;
  facilitator?: FacilitatorClient;
  /** Set when the call arrives on the plain-HTTP x402 route (/x402/<tool>): no free trial, HTTP resource URL and bazaar entry. */
  http?: boolean;
  /** Our own monitoring (x-counterparty-probe header): served normally but left out of usage stats. */
  probe?: boolean;
  /** Prepaid-credit access key from the Authorization header (cpk_...), if the caller sent one. */
  apiKey?: string;
}

const ok = (data: unknown): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(data) }] });
const fail = (code: string, message: string): CallToolResult => ({
  isError: true,
  content: [{ type: "text", text: JSON.stringify({ error: code, message }) }],
});

/** Map upstream failures to a tool error (=> paywall will not settle => caller not charged). */
async function guard(fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof UpstreamError) {
      return fail(e.status === 404 ? "not_found" : "upstream_unavailable", `${e.message}. You have not been charged.`);
    }
    throw e;
  }
}

const DISCLAIMER =
  "Informational screening from public government/registry data. Not legal advice and not a substitute for a regulated KYC/AML program; confirm potential matches with the cited source.";

function priceText(tool: ToolName, trialPerDay: number) {
  const p = PRICES[tool].usd;
  return p === 0 ? "FREE." : `Costs $${p.toFixed(2)} USDC per call via x402${PRICES[tool].trialEligible && trialPerDay > 0 ? " (a few free trial calls per day)" : ""}.`;
}

export function buildServer(env: Env, rc: RequestCtx): McpServer {
  return build(env, rc).server;
}

/** The 402 challenge for the plain-HTTP route, without running the tool (used when no payment is attached). */
export function httpChallenge(env: Env, tool: ToolName, error: string): PaymentRequired {
  const b = build(env, { clientIp: "", http: true });
  return paymentRequired(env, tool, b.titles[tool] ?? tool, error, b.httpBazaarFor(tool), `/x402/${tool}`);
}

function build(env: Env, rc: RequestCtx) {
  const server = new McpServer(SERVER_INFO, {
    instructions:
      "Counterparty due-diligence tools for agents: resolve a company, screen names (one, or a list of up to 25) against the U.S. OFAC SDN and " +
      "non-SDN sanctions lists with an explained clear/review/likely_match decision, " +
      "pull SEC EDGAR filings and red-flag 8-K events, get annual financials from XBRL, and look up GLEIF LEI records. " +
      "Start with the free resolve_company tool. Paid tools follow the x402 MCP transport: an unpaid call returns isError with " +
      "x402 PaymentRequired; retry with _meta['x402/payment']. Retrying with the same payment and same arguments returns the " +
      "original result without charging again.",
  });
  const trialPerDay = Number(env.FREE_TRIAL_CALLS_PER_DAY || 0);
  const price = (tool: ToolName) => priceText(tool, trialPerDay);
  const sec: SecDeps = { userAgent: env.SEC_USER_AGENT, fetchImpl: rc.fetchImpl };

  // Remember each tool's config so paid tools can declare x402 bazaar discovery metadata.
  const configs: Record<string, { description?: string; inputSchema?: z.ZodRawShape }> = {};
  const reg: typeof server.registerTool = ((name: string, config: any, cb: any) => {
    configs[name] = config;
    return server.registerTool(name, config, cb);
  }) as any;
  const bazaarFor = (tool: ToolName) => {
    const c = configs[tool];
    if (PRICES[tool].usd === 0 || !c?.inputSchema || !EXAMPLES[tool]) return undefined;
    return bazaarExtension({
      toolName: tool,
      description: (c.description ?? "").replace(/ Costs \$.*$/, ""),
      inputSchema: shapeToJsonSchema(c.inputSchema),
      example: EXAMPLES[tool],
    });
  };
  const httpBazaarFor = (tool: ToolName) => {
    const c = configs[tool];
    if (PRICES[tool].usd === 0 || !c?.inputSchema || !EXAMPLES[tool]) return undefined;
    return httpBazaarExtension({ queryParamsSchema: shapeToJsonSchema(c.inputSchema), example: EXAMPLES[tool]! });
  };
  const titles: Record<string, string> = {};
  const paid = (tool: ToolName, description: string, impl: (args: any) => Promise<CallToolResult>) => {
    titles[tool] = description;
    return async (args: any, extra: { _meta?: Record<string, unknown> }) =>
      runPaid(
        { env, tool, description, args, meta: extra?._meta, clientIp: rc.clientIp, facilitator: rc.facilitator, probe: rc.probe, apiKey: rc.apiKey,
          bazaar: rc.http ? httpBazaarFor(tool) : bazaarFor(tool),
          resourcePath: rc.http ? `/x402/${tool}` : undefined,
          // The x402 discovery indexer calls with the declared example and must get a payment challenge.
          // Plain-HTTP buyers expect a 402 on every unpaid request, so that route never uses the trial.
          noTrial: rc.http || (EXAMPLES[tool] !== undefined && stableStringify(args) === stableStringify(EXAMPLES[tool])) },
        () => guard(() => impl(args)),
      );
  };

  reg(
    "resolve_company",
    {
      title: "Resolve company",
      description: `Find SEC-registered companies by name, ticker, or CIK and return CIK, ticker and match score. ${price("resolve_company")} Use the returned CIK with sec_filings, financial_snapshot or counterparty_brief.`,
      inputSchema: { query: z.string().min(1).max(200).describe("Company name, ticker (e.g. AAPL) or CIK"), limit: z.number().int().min(1).max(10).optional() },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    paid("resolve_company", "Resolve company", async ({ query, limit }) => ok({ candidates: await resolveCompany(query, sec, limit ?? 5) })),
  );

  reg(
    "screen_sanctions",
    {
      title: "Screen against sanctions lists",
      description: `Fuzzy-screen a person or organization name (including known aliases) against the U.S. Treasury OFAC SDN and Consolidated (non-SDN) lists, plus the UN Security Council, UK and EU sanctions lists when they are loaded (lists_screened names the lists each result covered). Returns a decision (clear, review or likely_match) with a recommended action, and scored potential matches, each explained (shared and differing name words, strength) with programs and source links. Pass previous_hit_ids from an earlier screening to get a change summary (new matches, delisted ones). ${price("screen_sanctions")}`,
      inputSchema: {
        name: z.string().min(2).max(200),
        type: z.enum(["entity", "individual", "any"]).optional().describe("Restrict to entities or individuals (default any)"),
        threshold: z.number().min(0.8).max(1).optional().describe("Match score threshold 0.80-1.00 (default 0.88)"),
        previous_hit_ids: z.array(z.string().max(20)).max(50).optional().describe("sdn_id values returned by an earlier screening of this name; the result then includes a change summary"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    paid("screen_sanctions", "OFAC SDN screening", async ({ name, type, threshold, previous_hit_ids }) => {
      if (!canScreen(name)) return fail("invalid_arguments", `${CANT_SCREEN} You have not been charged.`);
      const r = await screenName(name, { type: type ?? "any", threshold, fetchImpl: rc.fetchImpl, kv: env.LEDGER, previousHitIds: previous_hit_ids });
      return ok({ ...r, disclaimer: DISCLAIMER });
    }),
  );

  reg(
    "screen_sanctions_batch",
    {
      title: "Batch sanctions screening",
      description: `Screen a list of up to ${BATCH_MAX_NAMES} person or organization names (suppliers, customers, payees) against the U.S. OFAC SDN and Consolidated (non-SDN) lists, plus the UN Security Council, UK and EU sanctions lists when they are loaded (lists_screened names the lists each result covered) in one call. Returns an overall decision, counts (clear / review / likely_match) and, per name, a decision with its top explained matches; names needing attention come first. Duplicates are screened once. ${price("screen_sanctions_batch")}`,
      inputSchema: {
        names: z.array(z.string().min(2).max(200)).min(1).max(BATCH_MAX_NAMES).describe(`1-${BATCH_MAX_NAMES} names to screen`),
        type: z.enum(["entity", "individual", "any"]).optional().describe("Restrict to entities or individuals (default any)"),
        threshold: z.number().min(0.8).max(1).optional().describe("Match score threshold 0.80-1.00 (default 0.88)"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    paid("screen_sanctions_batch", "Batch OFAC screening", async ({ names, type, threshold }) => {
      const r = await screenBatch(names, { type: type ?? "any", threshold, fetchImpl: rc.fetchImpl, kv: env.LEDGER });
      if (!r.summary.screened) return fail("invalid_arguments", "Provide at least one name of 2+ characters. You have not been charged.");
      return ok({ ...r, disclaimer: DISCLAIMER });
    }),
  );

  reg(
    "sec_filings",
    {
      title: "SEC filings digest",
      description: `Company profile and recent SEC EDGAR filings with 8-K items decoded into plain English and red-flag events marked (bankruptcy, auditor change, restatement, delisting, cyber incident, change of control). ${price("sec_filings")}`,
      inputSchema: {
        cik: z.string().regex(/^\d{1,10}$/).describe("SEC CIK from resolve_company"),
        forms: z.array(z.string().max(12)).max(10).optional().describe("Filter, e.g. ['8-K','10-K']"),
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    paid("sec_filings", "SEC filings digest", async ({ cik, forms, limit }) => ok(await filings(cik, sec, { forms, limit: limit ?? 20 }))),
  );

  reg(
    "financial_snapshot",
    {
      title: "Annual financial snapshot",
      description: `Latest annual revenue, net income, assets, liabilities, equity, cash, debt and operating cash flow from SEC XBRL, plus liquidity and leverage ratios. ${price("financial_snapshot")}`,
      inputSchema: { cik: z.string().regex(/^\d{1,10}$/) },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    paid("financial_snapshot", "Annual financial snapshot", async ({ cik }) => ok(await financialSnapshot(cik, sec))),
  );

  reg(
    "lei_lookup",
    {
      title: "GLEIF LEI lookup",
      description: `Look up a Legal Entity Identifier (LEI) by code or legal name: registration status (flags lapsed LEIs), jurisdiction, legal address, and direct/ultimate parent. Covers non-US entities too. ${price("lei_lookup")}`,
      inputSchema: {
        lei: z.string().max(200).optional().describe("20-character LEI code"),
        name: z.string().min(2).max(200).optional().describe("Legal entity name"),
        query: z.string().min(2).max(200).optional().describe("Either an LEI code or a name (use this if unsure)"),
        legal_name: z.string().min(2).max(200).optional().describe("Alias of name"),
        company: z.string().min(2).max(200).optional().describe("Alias of name"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    paid("lei_lookup", "GLEIF LEI lookup", async ({ lei, name, query, legal_name, company }) => {
      // Agents often send a generic `query`, a name alias, or a malformed `lei`; route to the LEI or the name search.
      if (typeof lei === "string") {
        lei = lei.trim();
        if (!/^[A-Za-z0-9]{20}$/.test(lei)) {
          if (!name && lei.length >= 2) name = lei;
          lei = undefined;
        }
      }
      name = name || legal_name || company;
      const q = typeof query === "string" ? query.trim() : "";
      if (!lei && !name && q) /^[A-Za-z0-9]{20}$/.test(q) ? (lei = q) : (name = q);
      if (!lei && !name) return fail("invalid_arguments", "Provide lei, name or query (e.g. {\"name\": \"Apple Inc\"}). You have not been charged.");
      if (lei) {
        const rec = await leiByCode(lei, rc.fetchImpl);
        if (!rec) return fail("not_found", "LEI not found. You have not been charged.");
        return ok({ record: rec, ...(await parents(rec.lei, rc.fetchImpl)) });
      }
      const results = await leiSearch(name!, rc.fetchImpl);
      const top = results[0];
      return ok({ results, ...(top && top.match_score >= 0.9 ? await parents(top.lei, rc.fetchImpl) : {}) });
    }),
  );

  reg(
    "counterparty_brief",
    {
      title: "Counterparty due-diligence brief",
      description: `One call that resolves a company and returns: SEC profile, recent red-flag 8-K events, filing timeliness, annual financials and ratios, OFAC SDN screening of the name and former names, GLEIF LEI status and parents, and a list of risk flags with evidence links. ${price("counterparty_brief")}`,
      inputSchema: {
        query: z.string().min(1).max(200).describe("Company name, ticker or CIK"),
        format: z.enum(["json", "report"]).optional().describe("report adds report_markdown: the brief as a Markdown report ready to paste into a doc or print to PDF (default json)"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    paid("counterparty_brief", "Counterparty due-diligence brief", async ({ query, format }) => {
      const out = (b: Record<string, unknown>) => ok(format === "report" ? { ...b, report_markdown: briefMarkdown(b) } : b);
      const candidates = await resolveCompany(query, sec, 3);
      const top = candidates[0];
      if (!top) {
        // Not SEC-registered: still useful as a sanctions + LEI check.
        const [sanctions, lei] = await Promise.all([screen(query, { fetchImpl: rc.fetchImpl, kv: env.LEDGER }), leiSearch(query, rc.fetchImpl, 3)]);
        const flags = [
          ...(sanctions.hits.length ? [{ severity: "high", flag: "potential_ofac_match", evidence: sanctions.hits[0]!.source_url }] : []),
          { severity: "info", flag: "not_sec_registered", evidence: "No match in SEC company_tickers.json" },
          ...(lei[0]?.lapsed ? [{ severity: "medium", flag: "lei_lapsed", evidence: lei[0].source }] : []),
        ];
        return out({ query, resolved: null, sanctions: { ...sanctions, ...decide(sanctions.hits) }, lei_candidates: lei, risk_flags: flags, generated_at: new Date().toISOString(), disclaimer: DISCLAIMER });
      }
      const [f, fin, lei] = await Promise.all([
        filings(top.cik, sec, { limit: 40 }),
        financialSnapshot(top.cik, sec).catch(() => null),
        leiSearch(top.name, rc.fetchImpl, 3).catch(() => []),
      ]);
      const names = [top.name, ...f.company.former_names.slice(0, 3)];
      const screens = await Promise.all(names.map((n) => screen(n, { type: "entity", fetchImpl: rc.fetchImpl, kv: env.LEDGER })));
      const hits = screens.flatMap((s) => s.hits);

      const flags: { severity: string; flag: string; evidence: string }[] = [];
      if (hits.length) flags.push({ severity: "high", flag: "potential_ofac_match", evidence: hits[0]!.source_url });
      const oneYearAgo = new Date(Date.now() - 365 * 86400_000).toISOString().slice(0, 10);
      for (const fl of f.filings) {
        if (fl.filed < oneYearAgo) continue;
        for (const it of fl.items ?? []) if (it.red_flag) flags.push({ severity: "high", flag: `8-K item ${it.item}: ${it.label}`, evidence: fl.url });
        if (String(fl.form).startsWith("NT ")) flags.push({ severity: "medium", flag: `Late filing notice (${fl.form})`, evidence: fl.url });
      }
      if (!f.last_periodic_report) flags.push({ severity: "medium", flag: "no_recent_periodic_report", evidence: f.source });
      else if (f.last_periodic_report.filed! < new Date(Date.now() - 200 * 86400_000).toISOString().slice(0, 10))
        flags.push({ severity: "medium", flag: "periodic_report_older_than_200_days", evidence: f.source });
      const r = fin?.ratios;
      if (r?.current_ratio !== null && r?.current_ratio !== undefined && r.current_ratio < 1) flags.push({ severity: "low", flag: "current_ratio_below_1", evidence: fin!.source });
      if (r?.liabilities_to_assets && r.liabilities_to_assets > 1) flags.push({ severity: "medium", flag: "liabilities_exceed_assets", evidence: fin!.source });
      const leiTop = lei.find((x) => x.match_score >= 0.9);
      if (leiTop?.lapsed) flags.push({ severity: "low", flag: "lei_lapsed", evidence: leiTop.source });

      return out({
        query,
        resolved: top,
        profile: f.company,
        last_periodic_report: f.last_periodic_report,
        recent_filings: f.filings.slice(0, 10),
        financials: fin,
        sanctions: { names_screened: names, potential_match: hits.length > 0, ...decide(hits), lists_screened: screens[0]?.lists_screened, hits: hits.slice(0, 5) },
        lei: leiTop ?? null,
        risk_flags: flags,
        risk_level: flags.some((x) => x.severity === "high") ? "high" : flags.some((x) => x.severity === "medium") ? "elevated" : "low",
        generated_at: new Date().toISOString(),
        disclaimer: DISCLAIMER,
      });
    }),
  );

  return { server, titles, httpBazaarFor };
}
