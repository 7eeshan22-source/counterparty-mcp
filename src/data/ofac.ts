/**
 * OFAC SDN list screening using the U.S. Treasury's public files (public domain, no license fee).
 * Source: https://sanctionslist.ofac.treas.gov/Home/static/sdn.html
 *   SDN.CSV columns: ent_num, SDN_Name, SDN_Type, Program, Title, Call_Sign, Vess_type, Tonnage, GRT, Vess_flag, Vess_owner, Remarks
 *   ALT.CSV columns: ent_num, alt_num, alt_type, alt_name, alt_remarks
 * Files have no header row and use "-0-" for empty fields.
 *
 * The parsed index is kept in isolate memory and refreshed every 6 hours, so most calls do zero upstream I/O.
 *
 * The index also holds OFAC's Consolidated (non-SDN) lists (SSI, FSE, NS-MBS, CAPTA, NS-PLC, NS-CMIC),
 * published by the same service in the same CSV layout (CONS_PRIM.CSV / CONS_ALT.CSV):
 *   https://sanctionslist.ofac.treas.gov/Home/static/consolidated.html
 * They are optional: if those files can't be fetched, the SDN index is still built and stored, and
 * each screening result says which lists it covered (lists_screened).
 *
 * The UN Security Council, UK and EU lists are added the same way (lists.ts).
 */
import { cachedFetch, UpstreamError } from "./http";
import { downloadOthers, LOOKUP_PAGE } from "./lists";
import { explainMatch, normalizeName, quickFilter, scoreNormalized, type MatchExplanation } from "./match";

export const SDN_URL = "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.CSV";
export const ALT_URL = "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/ALT.CSV";
export const CONS_PRIM_URL = "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/CONS_PRIM.CSV";
export const CONS_ALT_URL = "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/CONS_ALT.CSV";

/** Which OFAC list an entry comes from. Entries stored before non-SDN support have no `list` (= "sdn"). */
export type OfacList = "sdn" | "non_sdn" | "un" | "uk" | "eu";
export const LIST_LABEL: Record<OfacList, string> = { sdn: "OFAC SDN", non_sdn: "OFAC Consolidated (non-SDN)", un: "UN Security Council", uk: "UK Sanctions List", eu: "EU consolidated list" };
const REFRESH_MS = 6 * 3600 * 1000;

export interface SdnEntry {
  id: string;
  name: string;
  type: string; // "individual" | "vessel" | "aircraft" | "" (entity)
  programs: string[];
  remarks: string;
  aliases: string[];
  list?: OfacList;
}

export function parseCsv(text: string, sep = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQ = false;
      } else field += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === sep) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    if (row.some((f) => f.trim() !== "")) rows.push(row);
  }
  return rows;
}

const clean = (s: string | undefined) => (s && s.trim() !== "-0-" ? s.trim() : "");

export function buildIndex(sdnCsv: string, altCsv: string, consPrimCsv?: string, consAltCsv?: string): SdnEntry[] {
  const sdn = buildList(sdnCsv, altCsv, "sdn");
  if (consPrimCsv === undefined) return sdn;
  // An entry on both files (same entity number) is kept once, as SDN.
  const seen = new Set(sdn.map((e) => e.id));
  return [...sdn, ...buildList(consPrimCsv, consAltCsv ?? "", "non_sdn").filter((e) => !seen.has(e.id))];
}

function buildList(primCsv: string, altCsv: string, list: OfacList): SdnEntry[] {
  const byId = new Map<string, SdnEntry>();
  for (const r of parseCsv(primCsv)) {
    const id = clean(r[0]);
    if (!id || !/^\d+$/.test(id)) continue;
    byId.set(id, {
      id,
      name: clean(r[1]),
      type: clean(r[2]),
      programs: clean(r[3])
        .split(/[\]\[;]+/)
        .map((p) => p.trim())
        .filter(Boolean),
      remarks: clean(r[11]),
      aliases: [],
      ...(list === "sdn" ? {} : { list }),
    });
  }
  for (const r of parseCsv(altCsv)) {
    const e = byId.get(clean(r[0]));
    const alt = clean(r[3]);
    if (e && alt) e.aliases.push(alt);
  }
  return [...byId.values()];
}

/**
 * Index storage. Downloading + parsing ~7 MB of CSV is too slow to do inside a paid request,
 * so `npm run seed:ofac` (scripts/seed-ofac.ts, run by a GitHub Action every 6 hours) and the Worker cron
 * (index.ts `scheduled`, best effort) call downloadSdn()/refreshSdnIndex() and stores a
 * compact JSON index in KV. Requests read that index (one KV read, then cached in isolate memory).
 * Outside Workers (tests, the seed script) loadSdn downloads directly.
 */
export const SDN_KV_KEY = "ofac:sdn-index:v1";
/** The lists inside the stored index, as a short JSON array, so a page can name them without reading the index. */
export const LISTS_KV_KEY = "ofac:lists:v1";
export const listKeys = (idx: { entries: SdnEntry[] }): OfacList[] => [...new Set(idx.entries.map((e) => e.list ?? "sdn"))];
const DOWNLOAD_TIMEOUT_MS = 120_000;

interface StoredIndex {
  at: number;
  entries: SdnEntry[];
}

type Loaded = { at: number; entries: SdnEntry[]; normalized: { e: SdnEntry; names: string[]; norm: string[] }[]; checkedAt?: number };
let cache: Loaded | null = null;
/** Once the cached index is over 6 h old, how often an isolate looks in KV for a newer one. */
const KV_RECHECK_MS = 10 * 60 * 1000;

function toLoaded(idx: StoredIndex): Loaded {
  return { at: idx.at, entries: idx.entries, normalized: idx.entries.map((e) => {
      const names = [e.name, ...e.aliases];
      return { e, names, norm: names.map(normalizeName) };
    }),
  };
}

export async function downloadSdn(fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<StoredIndex> {
  const [s, a] = await Promise.all([
    cachedFetch(SDN_URL, { ttlSeconds: 21600, timeoutMs: DOWNLOAD_TIMEOUT_MS }, fetchImpl),
    cachedFetch(ALT_URL, { ttlSeconds: 21600, timeoutMs: DOWNLOAD_TIMEOUT_MS }, fetchImpl),
  ]);
  if (!s.ok) throw new UpstreamError("ofac_sdn", s.status);
  if (!a.ok) throw new UpstreamError("ofac_alt", a.status);
  const cons = await downloadConsolidated(fetchImpl);
  const entries = buildIndex(await s.text(), await a.text(), cons?.prim, cons?.alt);
  if (entries.length < 1000 && !(globalThis as any).__TEST__) {
    // Guard against truncated/garbled downloads silently producing "no match".
    throw new UpstreamError("ofac_sdn", 502, `SDN list looked truncated (${entries.length} rows)`);
  }
  for (const e of entries) e.remarks = e.remarks.slice(0, 300); // keep the KV value compact
  // The UN, UK and EU lists, when their hosts answer. A failure there never holds back the OFAC index.
  entries.push(...(await downloadOthers((url) => cachedFetch(url, { ttlSeconds: 21600, timeoutMs: DOWNLOAD_TIMEOUT_MS }, fetchImpl))));
  return { at: now, entries };
}

/** The non-SDN files, or null if either can't be fetched (the SDN index is still built without them). */
async function downloadConsolidated(fetchImpl: typeof fetch): Promise<{ prim: string; alt: string } | null> {
  try {
    const [p, a] = await Promise.all([
      cachedFetch(CONS_PRIM_URL, { ttlSeconds: 21600, timeoutMs: DOWNLOAD_TIMEOUT_MS }, fetchImpl),
      cachedFetch(CONS_ALT_URL, { ttlSeconds: 21600, timeoutMs: DOWNLOAD_TIMEOUT_MS }, fetchImpl),
    ]);
    if (!p.ok || !a.ok) throw new Error(`HTTP ${p.status}/${a.status}`);
    const [prim, alt] = await Promise.all([p.text(), a.text()]);
    return { prim, alt };
  } catch (e) {
    console.error(JSON.stringify({ evt: "ofac_consolidated_unavailable", err: String(e) }));
    return null;
  }
}

/** Cron entry point: download, parse, store in KV. Returns the number of entries stored. */
export async function refreshSdnIndex(kv: KVNamespace, fetchImpl: typeof fetch = fetch): Promise<number> {
  const idx = await downloadSdn(fetchImpl);
  await kv.put(SDN_KV_KEY, JSON.stringify(idx));
  await kv.put(LISTS_KV_KEY, JSON.stringify(listKeys(idx)));
  cache = toLoaded(idx);
  return idx.entries.length;
}

export async function loadSdn(opts: { kv?: KVNamespace; fetchImpl?: typeof fetch } = {}, now = Date.now()) {
  if (opts.kv) {
    // Requests never download the list: Cloudflare can't reach Treasury's GovCloud S3 host (HTTP 525).
    // The index is loaded by `npm run seed:ofac` (GitHub Action every 6 h) or by the Worker cron if it can.
    // An index older than 6 h (the seed run is late or failed) is looked for again at most every
    // 10 minutes, not re-read and re-parsed on every request; it is re-parsed only if it changed.
    if (cache && (now - cache.at < REFRESH_MS || (cache.checkedAt !== undefined && now - cache.checkedAt < KV_RECHECK_MS))) return cache;
    const stored = await opts.kv.get<StoredIndex>(SDN_KV_KEY, "json");
    if (!stored) throw new UpstreamError("ofac_index", 503, "Sanctions list not loaded yet");
    const next = cache && cache.at === stored.at ? cache : toLoaded(stored);
    next.checkedAt = now;
    cache = next;
    return cache;
  }
  if (cache && now - cache.at < REFRESH_MS) return cache;
  const idx = await downloadSdn(opts.fetchImpl, now);
  cache = toLoaded(idx);
  return cache;
}

export function _resetSdnCache() {
  cache = null;
}

export interface SanctionsHit {
  /** OFAC entity number, or the UN, UK or EU reference with a UN-, UK- or EU- prefix (kept as sdn_id for compatibility). */
  sdn_id: string;
  list: string;
  matched_name: string;
  primary_name: string;
  score: number;
  type: string;
  programs: string[];
  remarks: string;
  source_url: string;
  /** Why this name matched: method, shared and differing name parts, in plain words. */
  explanation: MatchExplanation;
}

export async function screen(
  name: string,
  opts: { threshold?: number; type?: "entity" | "individual" | "any"; fetchImpl?: typeof fetch; kv?: KVNamespace } = {},
) {
  const threshold = opts.threshold ?? 0.88;
  const idx = await loadSdn({ kv: opts.kv, fetchImpl: opts.fetchImpl });
  const qn = normalizeName(name);
  const possible = quickFilter(qn, threshold);
  const hits: SanctionsHit[] = [];
  for (const { e, names, norm } of idx.normalized) {
    if (opts.type === "entity" && e.type !== "") continue;
    if (opts.type === "individual" && e.type !== "individual") continue;
    let best = 0;
    let bestName = "";
    for (let i = 0; i < norm.length; i++) {
      if (!possible(norm[i]!)) continue;
      const s = scoreNormalized(qn, norm[i]!);
      if (s > best) {
        best = s;
        bestName = names[i]!;
      }
    }
    if (best >= threshold) {
      hits.push({
        sdn_id: e.id,
        matched_name: bestName,
        primary_name: e.name,
        score: Math.round(best * 1000) / 1000,
        list: LIST_LABEL[e.list ?? "sdn"],
        type: e.type || "entity",
        programs: e.programs,
        remarks: e.remarks.slice(0, 500),
        source_url: LOOKUP_PAGE[e.list ?? ""] ?? `https://sanctionssearch.ofac.treas.gov/Details.aspx?id=${e.id}`,
        explanation: explainMatch(name, bestName, best),
      });
    }
  }
  hits.sort((x, y) => y.score - x.score);
  return {
    list_size: idx.entries.length,
    list_loaded_at: new Date(idx.at).toISOString(),
    lists_screened: listsScreened(idx),
    threshold,
    hits: hits.slice(0, 10),
  };
}

const listCounts = new WeakMap<object, { list: string; entries: number }[]>();
function listsScreened(idx: Loaded) {
  let c = listCounts.get(idx);
  if (!c) {
    const n: Record<OfacList, number> = { sdn: 0, non_sdn: 0, un: 0, uk: 0, eu: 0 };
    for (const e of idx.entries) n[e.list ?? "sdn"]++;
    c = (Object.keys(n) as OfacList[]).filter((k) => n[k] > 0).map((k) => ({ list: LIST_LABEL[k], entries: n[k] }));
    listCounts.set(idx, c);
  }
  return c;
}
