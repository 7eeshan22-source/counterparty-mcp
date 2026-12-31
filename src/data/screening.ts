/**
 * Turns raw OFAC matches into something an agent can act on: a decision (clear / review /
 * likely_match) with a recommended next step, a change summary against a previous screening of
 * the same name (stateless re-screening: the caller keeps the earlier hit ids), and batch screening.
 */
import { canScreen, CANT_SCREEN } from "./match";
import { screen, type SanctionsHit } from "./ofac";

export type Decision = "clear" | "review" | "likely_match";
type ScreenOpts = Parameters<typeof screen>[1];

const ACTIONS: Record<Decision, string> = {
  clear: "No potential match at this threshold. Proceed; keep this result (screened_at, list_loaded_at) as your audit record.",
  review:
    "Possible match only. Compare the listed entry's details (address, ID numbers, date of birth, programs) at the official record (source_url) before you proceed; most such hits are false positives.",
  likely_match:
    "Strong match with a listed name. Do not proceed (no payment, onboarding or contract) until a compliance reviewer has confirmed or cleared it at the official record (source_url).",
};

export const BATCH_MAX_NAMES = 25;

export function decide(hits: SanctionsHit[]): { decision: Decision; recommended_action: string } {
  const decision: Decision = !hits.length ? "clear" : hits.some((h) => h.explanation.strength === "strong") ? "likely_match" : "review";
  return { decision, recommended_action: ACTIONS[decision] };
}

/** What changed since an earlier screening, given the entity numbers (sdn_id) that screening returned. */
export function changesSince(hits: SanctionsHit[], previousIds: string[]) {
  const prev = new Set(previousIds.map((x) => String(x).trim()).filter(Boolean));
  const now = new Set(hits.map((h) => h.sdn_id));
  const added = hits.filter((h) => !prev.has(h.sdn_id));
  const gone = [...prev].filter((id) => !now.has(id));
  return {
    changed: added.length > 0 || gone.length > 0,
    new_hits: added.map((h) => ({ sdn_id: h.sdn_id, matched_name: h.matched_name, list: h.list, score: h.score })),
    no_longer_matching: gone,
    unchanged: [...now].filter((id) => prev.has(id)).length,
    summary: !added.length && !gone.length
      ? "No change since the previous screening."
      : [
          added.length ? `${added.length} new potential match${added.length > 1 ? "es" : ""} (${added.map((h) => h.matched_name).join("; ")})` : "",
          gone.length ? `${gone.length} earlier match${gone.length > 1 ? "es" : ""} no longer returned (delisted, renamed or below threshold): ${gone.join(", ")}` : "",
        ].filter(Boolean).join(". ") + ".",
  };
}

export async function screenName(name: string, opts: ScreenOpts & { previousHitIds?: string[] } = {}, now = Date.now()) {
  const r = await screen(name, opts);
  return {
    query: name,
    potential_match: r.hits.length > 0,
    ...decide(r.hits),
    ...r,
    ...(opts.previousHitIds ? { changes: changesSince(r.hits, opts.previousHitIds) } : {}),
    screened_at: new Date(now).toISOString(),
  };
}

/** Screens up to BATCH_MAX_NAMES names in one call; duplicates (after trimming, any case) are screened once. */
export async function screenBatch(names: string[], opts: ScreenOpts = {}, now = Date.now()) {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    const n = String(raw ?? "").trim();
    const k = n.toUpperCase();
    if (n.length < 2 || seen.has(k)) continue;
    seen.add(k);
    unique.push(n);
  }
  let listInfo: { list_size: number; list_loaded_at: string; lists_screened: unknown; threshold: number } | undefined;
  const results: { name: string; decision: Decision; hit_count: number; top_hits: Record<string, unknown>[]; not_checked?: string }[] = [];
  for (const n of unique.slice(0, BATCH_MAX_NAMES)) {
    const r = await screen(n, opts);
    listInfo ??= { list_size: r.list_size, list_loaded_at: r.list_loaded_at, lists_screened: r.lists_screened, threshold: r.threshold };
    if (!canScreen(n)) {
      // Never "clear": it goes to the top part of the list for a person to look at.
      results.push({ name: n, decision: "review", hit_count: 0, top_hits: [], not_checked: CANT_SCREEN });
      continue;
    }
    const d = decide(r.hits);
    results.push({
      name: n,
      decision: d.decision,
      hit_count: r.hits.length,
      top_hits: r.hits.slice(0, 3).map((h) => ({
        sdn_id: h.sdn_id,
        matched_name: h.matched_name,
        primary_name: h.primary_name,
        list: h.list,
        score: h.score,
        type: h.type,
        programs: h.programs,
        why: h.explanation.summary,
        source_url: h.source_url,
      })),
    });
  }
  const count = (d: Decision) => results.filter((x) => x.decision === d).length;
  const summary = { screened: results.length, clear: count("clear"), review: count("review"), likely_match: count("likely_match") };
  const overall: Decision = summary.likely_match ? "likely_match" : summary.review ? "review" : "clear";
  return {
    decision: overall,
    recommended_action: ACTIONS[overall],
    summary,
    // Matches first, so an agent reading the top of the list sees what needs attention.
    results: [...results].sort((a, b) => rank(b.decision) - rank(a.decision)),
    skipped: names.length - results.length,
    ...listInfo,
    screened_at: new Date(now).toISOString(),
  };
}

const rank = (d: Decision) => (d === "likely_match" ? 2 : d === "review" ? 1 : 0);
