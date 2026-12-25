/** Name normalization + fuzzy matching tuned for company / person names. */
const SUFFIXES = new Set([
  "INC", "INCORPORATED", "CORP", "CORPORATION", "CO", "COMPANY", "LLC", "LTD", "LIMITED", "PLC", "LP", "LLP",
  "SA", "AG", "GMBH", "BV", "NV", "OOO", "OAO", "ZAO", "PAO", "AO", "JSC", "PJSC", "SPA", "SRL", "SAS", "PTE",
  "PTY", "HOLDINGS", "HOLDING", "GROUP", "THE", "AND",
]);

export function normalizeName(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t && !SUFFIXES.has(t))
    .join(" ")
    .trim();
}

export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const am = new Array(a.length).fill(false);
  const bm = new Array(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const lo = Math.max(0, i - range);
    const hi = Math.min(i + range + 1, b.length);
    for (let j = lo; j < hi; j++) {
      if (bm[j] || a[i] !== b[j]) continue;
      am[i] = bm[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0;
  let t = 0;
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!am[i]) continue;
    while (!bm[k]) k++;
    if (a[i] !== b[k]) t++;
    k++;
  }
  const m = matches;
  const jaro = (m / a.length + m / b.length + (m - t / 2) / m) / 3;
  let prefix = 0;
  while (prefix < 4 && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

/** Token-set similarity blended with Jaro-Winkler; order-insensitive ("PUTIN VLADIMIR" == "VLADIMIR PUTIN"). */
export function nameScore(query: string, candidate: string): number {
  return scoreNormalized(normalizeName(query), normalizeName(candidate));
}

/** Same as nameScore but both inputs already normalized (hot path for list screening). */
export function scoreNormalized(q: string, c: string): number {
  if (!q || !c) return 0;
  if (q === c) return 1;
  const qt = q.split(" ").sort();
  const ct = c.split(" ").sort();
  const jwSorted = jaroWinkler(qt.join(" "), ct.join(" "));
  const qs = new Set(qt);
  const inter = ct.filter((t) => qs.has(t)).length;
  const jacc = inter / new Set([...qt, ...ct]).size;
  return Math.max(jwSorted * 0.85 + jacc * 0.15, jaroWinkler(q, c) * 0.9);
}

export interface MatchExplanation {
  /** exact: same text; normalized: same once case, punctuation and legal suffixes are ignored; reordered: same words in another order; partial: some words shared; fuzzy: similar spelling only. */
  method: "exact" | "normalized" | "reordered" | "partial" | "fuzzy";
  /** Name words (after normalizing) found in both the query and the listed name. */
  shared_words: string[];
  /** Words in the query that the listed name lacks. */
  query_only_words: string[];
  /** Words in the listed name that the query lacks. */
  listed_only_words: string[];
  /** How strong the match is on its own: strong >= 0.97, moderate >= 0.92, weak below. */
  strength: "strong" | "moderate" | "weak";
  /** One plain-English sentence a reviewer can act on. */
  summary: string;
}

/** Explains a match between the screened name and the listed name it matched (what a reviewer needs to clear or escalate it). */
export function explainMatch(query: string, listed: string, score: number): MatchExplanation {
  const q = normalizeName(query);
  const c = normalizeName(listed);
  const qt = q ? q.split(" ") : [];
  const ct = c ? c.split(" ") : [];
  const cs = new Set(ct);
  const qs = new Set(qt);
  const shared = [...new Set(qt.filter((t) => cs.has(t)))];
  const queryOnly = [...new Set(qt.filter((t) => !cs.has(t)))];
  const listedOnly = [...new Set(ct.filter((t) => !qs.has(t)))];
  const method: MatchExplanation["method"] =
    query.trim().toUpperCase() === listed.trim().toUpperCase()
      ? "exact"
      : q === c
        ? "normalized"
        : !queryOnly.length && !listedOnly.length
          ? "reordered"
          : shared.length
            ? "partial"
            : "fuzzy";
  const strength = score >= 0.97 ? "strong" : score >= 0.92 ? "moderate" : "weak";
  const pct = Math.round(score * 100);
  const summary =
    method === "exact"
      ? `Exact match with the listed name "${listed}".`
      : method === "normalized"
        ? `Same name as "${listed}" once case, punctuation and legal suffixes (Inc, LLC, PJSC...) are ignored.`
        : method === "reordered"
          ? `Same words as "${listed}" in a different order (common for personal names).`
          : method === "partial"
            ? `${pct}% similar to "${listed}": shares ${shared.join(", ")}` +
              (queryOnly.length ? `; your name also has ${queryOnly.join(", ")}` : "") +
              (listedOnly.length ? `; the listed name also has ${listedOnly.join(", ")}` : "") +
              ". Check identifiers (address, registration number, date of birth) before treating it as a match."
            : `${pct}% similar spelling to "${listed}" with no word in common; likely a false positive unless other details agree.`;
  return { method, shared_words: shared, query_only_words: queryOnly, listed_only_words: listedOnly, strength, summary };
}
