/**
 * The three other official lists that small companies are most often asked about: the UN Security
 * Council Consolidated List (XML), the UK Sanctions List (CSV, published by the FCDO; the UK's only
 * list since 28 January 2026) and the EU consolidated financial sanctions list (CSV). They are optional: a list that can't be fetched or looks wrong is left
 * out, and every result names the lists it really covered (lists_screened).
 */
import { normalizeName } from "./match";
import { parseCsv, type SdnEntry } from "./ofac";

export const UN_URL = "https://scsanctions.un.org/resources/xml/en/consolidated.xml";
export const UK_URL = "https://sanctionslist.fcdo.gov.uk/docs/UK-Sanctions-List.csv";
/** The token is the same for everyone: the Commission prints it in the download links on its own page. */
export const EU_URL = "https://webgate.ec.europa.eu/fsd/fsf/public/files/csvFullSanctionsList_1_1/content?token=dG9rZW4tMjAxNw";
/** Where a person can look up an entry. None of these lists has a page for each name. */
export const LOOKUP_PAGE: Record<string, string> = {
  un: "https://main.un.org/securitycouncil/en/content/un-sc-consolidated-list",
  uk: "https://www.gov.uk/government/publications/the-uk-sanctions-list",
  eu: "https://www.sanctionsmap.eu/",
};

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function decode(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] !== "#") return ENT[e.toLowerCase()] ?? m;
      const n = e[1]?.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    })
    .replace(/\s+/g, " ")
    .trim();
}
const blocks = (xml: string, tag: string): string[] => [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]!);
const first = (xml: string, tag: string): string => decode(blocks(xml, tag)[0] ?? "");
const known = (s: string) => (/^(na|n\/a|-)?$/i.test(s) ? "" : s);

export function parseUn(xml: string): SdnEntry[] {
  const out: SdnEntry[] = [];
  for (const [tag, type] of [["INDIVIDUAL", "individual"], ["ENTITY", ""]] as const) {
    for (const b of blocks(xml, tag)) {
      // Aliases come out first, so their fields can't be taken for the person's own.
      const aliases = blocks(b, `${tag}_ALIAS`).map((a) => known(first(a, "ALIAS_NAME"))).filter(Boolean);
      const own = b.replace(new RegExp(`<${tag}_ALIAS(?:\\s[^>]*)?>[\\s\\S]*?</${tag}_ALIAS>`, "g"), "");
      const name = ["FIRST_NAME", "SECOND_NAME", "THIRD_NAME", "FOURTH_NAME"].map((t) => known(first(own, t))).filter(Boolean).join(" ");
      const ref = first(own, "REFERENCE_NUMBER") || first(own, "DATAID");
      if (!name || !ref) continue;
      out.push({
        id: `UN-${ref}`, name, type, programs: [first(own, "UN_LIST_TYPE")].filter(Boolean).map((p) => `UN ${p}`),
        remarks: first(own, "COMMENTS1").slice(0, 300), aliases: [...new Set(aliases.flatMap((a) => a.split(/\s*;\s*/)).filter((a) => a && a !== name))], list: "un",
      });
    }
  }
  return out;
}

/** One row for each name; rows that share a Unique ID are the same person, company or ship. */
export function parseUk(csv: string): SdnEntry[] {
  const rows = parseCsv(csv.replace(/^\uFEFF/, ""));
  const norm = (s: string) => s.trim().toLowerCase();
  const at = rows.slice(0, 5).findIndex((r) => r.some((c) => norm(c) === "unique id"));
  if (at < 0) return [];
  const head = rows[at]!.map(norm);
  const col = (...names: string[]) => names.map((n) => head.indexOf(n)).find((i) => i >= 0) ?? -1;
  const cUid = col("unique id"), cType = col("name type"), cKind = col("designation type", "individual, entity, ship");
  const cRegime = col("regime name"), cInfo = col("other information");
  // Name 6 is the surname or the whole company name; Names 1 to 5 come before it.
  const cNames = [1, 2, 3, 4, 5, 6].map((n) => col(`name ${n}`));
  const byId = new Map<string, SdnEntry & { primary: boolean }>();
  const cell = (r: string[], i: number) => (i < 0 ? "" : (r[i] ?? "").replace(/\s+/g, " ").trim());
  for (const r of rows.slice(at + 1)) {
    const uid = cell(r, cUid);
    const name = cNames.map((i) => cell(r, i)).filter(Boolean).join(" ");
    if (!uid || !name) continue;
    const primary = norm(cell(r, cType)) === "primary name";
    const kind = norm(cell(r, cKind));
    const e = byId.get(uid);
    if (!e) {
      const regime = cell(r, cRegime);
      byId.set(uid, {
        id: `UK-${uid}`, name, type: kind === "individual" ? "individual" : kind === "ship" ? "vessel" : "",
        programs: regime ? [`UK ${regime}`] : [], remarks: cell(r, cInfo).slice(0, 300), aliases: [], list: "uk", primary,
      });
    } else if (primary && !e.primary) {
      e.aliases.push(e.name);
      e.name = name;
      e.primary = true;
    } else e.aliases.push(name);
  }
  return [...byId.values()].map(({ primary: _p, ...e }) => ({ ...e, aliases: [...new Set(e.aliases)].filter((a) => a !== e.name) }));
}

/**
 * One row for each name, address, birth date or document; rows that share a logical id are the same
 * person or company. Columns are found by name, so an added column does no harm.
 */
export function parseEu(csv: string): SdnEntry[] {
  const rows = parseCsv(csv.replace(/^\uFEFF/, ""), ";");
  const head = (rows[0] ?? []).map((c) => c.trim().toLowerCase());
  const col = (n: string) => head.indexOf(n.toLowerCase());
  const cId = col("Entity_LogicalId"), cRef = col("Entity_EU_ReferenceNumber"), cName = col("NameAlias_WholeName");
  if (cId < 0 || cName < 0) return [];
  const cCode = col("Entity_SubjectType_ClassificationCode"), cKind = col("Entity_SubjectType"), cProg = col("Entity_Regulation_Programme"), cNote = col("Entity_Remark");
  const cell = (r: string[], i: number) => (i < 0 ? "" : (r[i] ?? "").replace(/\s+/g, " ").trim());
  const byId = new Map<string, SdnEntry>();
  for (const r of rows.slice(1)) {
    const id = cell(r, cId), name = cell(r, cName);
    // Names in Cyrillic, Arabic or Chinese letters can't be compared here (see canScreen), so they only take up room.
    if (!id || !normalizeName(name)) continue;
    const e = byId.get(id);
    if (e) {
      if (name !== e.name) e.aliases.push(name);
      continue;
    }
    const person = /^p/i.test(cell(r, cCode) || cell(r, cKind));
    const prog = cell(r, cProg);
    byId.set(id, {
      id: `EU-${cell(r, cRef) || id}`, name, type: person ? "individual" : "", programs: prog ? [`EU ${prog}`] : [],
      remarks: cell(r, cNote).slice(0, 160), aliases: [], list: "eu",
    });
  }
  return [...byId.values()].map((e) => ({ ...e, aliases: [...new Set(e.aliases)] }));
}

/** A list shorter than this was cut off or has changed its format: leave it out rather than report "no match" from it. */
const MIN_ENTRIES = { un: 300, uk: 1500, eu: 2500 };

export async function downloadOthers(get: (url: string) => Promise<Response>): Promise<SdnEntry[]> {
  const load = async (key: "un" | "uk" | "eu", url: string, parse: (t: string) => SdnEntry[]) => {
    try {
      const r = await get(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const e = parse(await r.text());
      if (e.length < ((globalThis as any).__TEST__ ? 1 : MIN_ENTRIES[key])) throw new Error(`only ${e.length} entries read`);
      return e;
    } catch (err) {
      console.error(JSON.stringify({ evt: "sanctions_list_unavailable", list: key, err: String(err) }));
      return [];
    }
  };
  // The EU file is over 20 MB, too much for a Worker's memory, so only the seed script reads it.
  const inWorker = (globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent === "Cloudflare-Workers";
  return (await Promise.all([load("un", UN_URL, parseUn), load("uk", UK_URL, parseUk), ...(inWorker ? [] : [load("eu", EU_URL, parseEu)])])).flat();
}
