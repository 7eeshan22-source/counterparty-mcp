/**
 * Renders a counterparty_brief result as a Markdown report a person can paste into a doc, email
 * or ticket, or print to PDF. Pure function of the brief JSON; no extra data is fetched.
 */

type Flag = { severity: string; flag: string; evidence: string };
type Brief = Record<string, any>;

const md = (s: unknown) => String(s ?? "").replace(/[|\\`*_[\]<>]/g, (c) => "\\" + c).replace(/\s+/g, " ").trim();
const money = (v: unknown) => {
  if (typeof v !== "number" || !Number.isFinite(v)) return "n/a";
  const a = Math.abs(v);
  const s = a >= 1e9 ? `${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${(a / 1e3).toFixed(1)}K` : a.toFixed(0);
  return `${v < 0 ? "-" : ""}$${s}`;
};
const ratio = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v.toFixed(2) : "n/a");
const RISK_WORD: Record<string, string> = { high: "HIGH", elevated: "ELEVATED", low: "LOW" };

export function briefMarkdown(b: Brief): string {
  const flags: Flag[] = Array.isArray(b.risk_flags) ? b.risk_flags : [];
  const name = b.resolved?.name ?? b.query;
  const level = b.risk_level ?? (flags.some((f) => f.severity === "high") ? "high" : flags.some((f) => f.severity === "medium") ? "elevated" : "low");
  const out: string[] = [];
  out.push(`# Counterparty brief: ${md(name)}`, "");
  out.push(`**Overall risk: ${RISK_WORD[level] ?? md(level).toUpperCase()}**  `);
  out.push(`Query: ${md(b.query)}${b.resolved ? ` · CIK ${md(b.resolved.cik)}${b.resolved.ticker ? ` · ${md(b.resolved.ticker)}` : ""}` : " · not SEC-registered"}  `);
  out.push(`Generated: ${md(b.generated_at ?? new Date().toISOString())}`, "");

  out.push("## Risk flags", "");
  if (!flags.length) out.push("No risk flags found in the sources checked.", "");
  else {
    out.push("| Severity | Finding | Evidence |", "| --- | --- | --- |");
    const order: Record<string, number> = { high: 0, medium: 1, low: 2, info: 3 };
    for (const f of [...flags].sort((x, y) => (order[x.severity] ?? 9) - (order[y.severity] ?? 9)))
      out.push(`| ${md(f.severity)} | ${md(f.flag)} | ${/^https:\/\//.test(f.evidence) ? `[source](${f.evidence})` : md(f.evidence)} |`);
    out.push("");
  }

  const s = b.sanctions;
  out.push("## Sanctions (U.S. Treasury OFAC)", "");
  if (s) {
    const hits = s.hits ?? [];
    const screened = s.names_screened ?? [b.query];
    out.push(`Names screened: ${screened.map(md).join("; ")}  `);
    out.push(hits.length ? `**${hits.length} potential match${hits.length > 1 ? "es" : ""}:**` : "No potential match.");
    for (const h of hits.slice(0, 5))
      out.push(`- ${md(h.matched_name)} (${md(h.list ?? "OFAC SDN")}, score ${ratio(h.score)}, ${md((h.programs ?? []).join(", "))}): ${md(h.explanation?.summary ?? "")} [details](${h.source_url})`);
    out.push("");
  }

  if (b.profile) {
    const p = b.profile;
    out.push("## Company profile (SEC EDGAR)", "");
    out.push(`- Legal name: ${md(p.name)}`);
    if (p.state_of_incorporation) out.push(`- Incorporated in: ${md(p.state_of_incorporation)}`);
    if (p.industry) out.push(`- Industry: ${md(p.industry)}`);
    if (p.former_names?.length) out.push(`- Former names: ${p.former_names.map((n: any) => md(typeof n === "string" ? n : n.name)).join("; ")}`);
    if (b.last_periodic_report) out.push(`- Last periodic report: ${md(b.last_periodic_report.form)} filed ${md(b.last_periodic_report.filed)}`);
    out.push("");
  }

  const fin = b.financials;
  if (fin?.annual_metrics_usd) {
    const m = fin.annual_metrics_usd;
    const v = (k: string) => money(m[k]?.value);
    const fy = m.revenue?.fiscal_year ?? m.total_assets?.fiscal_year;
    out.push(`## Financials${fy ? ` (FY ${md(fy)})` : ""}`, "");
    out.push("| Revenue | Net income | Total assets | Total liabilities | Cash |", "| --- | --- | --- | --- | --- |");
    out.push(`| ${v("revenue")} | ${v("net_income")} | ${v("total_assets")} | ${v("total_liabilities")} | ${v("cash")} |`, "");
    if (fin.ratios) out.push(`Current ratio ${ratio(fin.ratios.current_ratio)} · liabilities/assets ${ratio(fin.ratios.liabilities_to_assets)} · net margin ${ratio(fin.ratios.net_margin)}`, "");
  }

  const lei = b.lei ?? b.lei_candidates?.[0];
  if (lei) {
    out.push("## Legal Entity Identifier (GLEIF)", "");
    out.push(`- LEI ${md(lei.lei)}: ${md(lei.legal_name ?? lei.name ?? "")}${lei.lapsed ? " (**lapsed**)" : ""}${lei.jurisdiction ? `, ${md(lei.jurisdiction)}` : ""}`, "");
  }

  const filings = Array.isArray(b.recent_filings) ? b.recent_filings.slice(0, 5) : [];
  if (filings.length) {
    out.push("## Recent filings", "");
    for (const f of filings) out.push(`- ${md(f.filed)} ${md(f.form)}${f.items?.length ? `: ${f.items.map((i: any) => md(i.label ?? i.item)).join("; ")}` : ""}${f.url ? ` [filing](${f.url})` : ""}`);
    out.push("");
  }

  out.push("---", "", `_${md(b.disclaimer ?? "Informational screening from public data. Not legal advice.")}_`, "");
  return out.join("\n");
}
