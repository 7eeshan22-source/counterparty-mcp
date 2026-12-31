/**
 * Plain-language pages for people searching for help with checking a supplier or client: how to
 * screen one, a due-diligence checklist to take away, and what to do about a possible match.
 * Each has its own title, address and questions for search engines, and leads to the free check.
 */
import { pageMeta } from "./discovery";
import { PRICES } from "./pricing";

interface Guide {
  title: string;
  h1: string;
  desc: string;
  intro: string;
  /** Section title, then rows of [bold part, sentence]. */
  sections: [string, [string, string][]][];
  faq: [string, string][];
  extra?: string;
}

const CHECKLIST: [string, string][] = [
  ["Identity", "Full legal name, trading names, registration number, country and address"],
  ["Identity", "Registration confirmed in the official company register, with the date"],
  ["Ownership", "Everyone who owns 25% or more, and who controls the company"],
  ["Sanctions", "Company name screened, with the lists, date and result saved"],
  ["Sanctions", "Owners and directors screened the same way"],
  ["Sanctions", "Countries, ports, vessels and banks in the deal looked at"],
  ["Money", "Bank account is in the company's own name and country"],
  ["Money", "Bank details confirmed by a call to a number you already had"],
  ["Standing", "Latest accounts or filings read; late filings noted"],
  ["Standing", "References from two past customers"],
  ["Contract", "Who signs, and proof they may sign"],
  ["Contract", "Right to stop if the company or an owner is sanctioned later"],
  ["Follow-up", "Date of the next check, and what would bring it forward"],
];

/** The checklist as a CSV that opens in Excel, with columns to fill in. */
export function checklistCsv(): string {
  const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const rows = [["Area", "What to check", "Done (yes/no)", "Date", "Checked by", "Notes or link to proof"], ...CHECKLIST.map(([a, b]) => [a, b, "", "", "", ""])];
  return "\uFEFF" + rows.map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
}

export const GUIDES: Record<string, Guide> = {
  "/supplier-sanctions-check": {
    title: "How to check a supplier for US sanctions, free",
    h1: "Check a supplier for sanctions before you pay",
    desc: "Check whether a supplier or client is on the US Treasury's OFAC sanctions lists, free and without an account, and keep a dated record of the check.",
    intro: "A payment to a sanctioned company can be frozen by your bank and can bring a fine. The check takes less than a minute, and the record you keep matters as much as the answer.",
    sections: [
      ["Four steps", [
        ["1. Use the legal name", "Take it from the contract or the trade licence, not from the logo. Check the trading name too."],
        ["2. Check the people", "Screen the owners and the person who signs. A clean company can belong to someone on the list."],
        ["3. Read any match", "Most matches are another company with a similar name. Compare the address, country and numbers before you decide."],
        ["4. Keep the record", "Save the name you checked, the lists, the date and the result."],
      ]],
      ["What a name check can miss", [
        ["Hidden ownership", "Under US rules, a company is also blocked when listed people together own half of it or more, even if its own name is on no list. Ask who owns it."],
        ["Other countries' lists", "This tool covers the US lists only. The UN, the EU and the UK keep their own, and so do many Gulf countries. Check the ones that apply to you."],
        ["Next month's list", "Names are added every week. Check again before a large payment, and when the owner or the bank changes."],
      ]],
    ],
    faq: [
      ["I'm not in the US. Do US sanctions matter to me?", "Often, yes. Payments in US dollars usually pass through a US bank, and that bank can stop them. Many contracts and lenders ask for the check too. Ask a lawyer how the rules apply to your business."],
      ["How long should I keep the record?", "The US Treasury extended its own record-keeping period from five to ten years in March 2025. If US rules apply to you, plan for ten. Otherwise follow your local rules and your bank's."],
      ["Is this legal advice?", "No. It is a check of public lists, to help you decide what to look at more closely."],
    ],
  },
  "/supplier-due-diligence-checklist": {
    title: "Supplier due diligence checklist, free download",
    h1: "Supplier due diligence checklist for a small business",
    desc: "A short supplier due diligence checklist you can download for Excel: identity, ownership, sanctions, bank details, standing and contract. No email needed.",
    intro: "Thirteen checks to make before you sign with a new supplier. Do them once, write down what you found, and you can show later that you were careful.",
    sections: [["The checklist", CHECKLIST.map(([a, b]) => [a, b] as [string, string])]],
    extra: `<p><a class="dl" href="/files/supplier-checklist.csv" download>Download it for Excel (.csv)</a> No email, no account.</p>`,
    faq: [
      ["How much checking is enough?", "Match it to the risk. A local stationery shop needs a minute. A first order from abroad, paid in advance, deserves the whole list."],
      ["How often should I repeat it?", "Once a year for the suppliers you pay most, and at once when the owner, the bank account or the country changes."],
      ["What is the most common trick?", "An email that says the bank details have changed. Call the supplier on a number you already had before you pay."],
    ],
  },
  "/sanctions-match-what-to-do": {
    title: "Possible sanctions match: what to do next",
    h1: "You found a possible sanctions match. What now?",
    desc: "A name matched the OFAC list. How to tell a false match from a real one, what to write down, and when to stop and get advice.",
    intro: "Don't panic, and don't pay yet. Most matches turn out to be someone else with a similar name.",
    sections: [
      ["Tell them apart", [
        ["Open the Treasury record", "Each match here links to it. It shows addresses, countries, dates of birth and ID numbers."],
        ["Compare three things", "The full name, the country and address, and a number such as a registration number or date of birth."],
        ["Two or more agree", "Treat it as real. Stop the payment and the contract, and get advice."],
        ["Nothing agrees", "Write down what differs and why you are satisfied, then carry on."],
        ["You can't tell", "Ask the supplier for a registration document or an ID, and wait."],
      ]],
      ["What to write down", [
        ["The match", "The name on the list, its reference and the programme."],
        ["The comparison", "Which details you compared and what you found."],
        ["The decision", "Who decided, when, and what happens next."],
      ]],
      ["If it looks real", [
        ["Don't return the money yourself", "Under US rules, money that belongs to a blocked person may have to be frozen, not sent back. Ask first."],
        ["Tell your bank and a lawyer", "They will know whether it must be reported, and to whom."],
      ]],
    ],
    faq: [
      ["What does the match percentage mean?", "How alike the two names are. 100% means the same letters, not the same company."],
      ["Can I ignore a match below 90%?", "No. Spelling differs between alphabets, so a lower score can still be the right name. Compare the details each time."],
    ],
  },
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function guideLinks(except = ""): string {
  return Object.entries(GUIDES).filter(([p]) => p !== except).map(([p, g]) => `<a href="${p}">${esc(g.h1)}</a>`).join(" · ");
}

export function guideHtml(baseUrl: string, path: string): string {
  const g = GUIDES[path]!;
  const faq = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: g.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) };
  const rows = (r: [string, string][]) => `<dl>${r.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join("")}</dl>`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(g.title)} · Counterparty MCP</title>
<meta name="description" content="${esc(g.desc)}">
${pageMeta(baseUrl, path, esc(g.title), esc(g.desc))}
<link rel="icon" href="/icon.png">
<style>
:root{color-scheme:light dark;--fg:#14213d;--muted:#5c677d;--bg:#fff;--card:#f4f6fa;--line:#d9dfea;--accent:#0f2b5c}
@media (prefers-color-scheme:dark){:root{--fg:#e8ecf3;--muted:#9aa5b8;--bg:#0d1420;--card:#162033;--line:#2a3750;--accent:#8fb4ff}}
body{font:17px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--fg);background:var(--bg);margin:0}
main{max-width:760px;margin:0 auto;padding:40px 20px 60px}h1{font-size:32px;line-height:1.2;margin:0 0 8px}h2{font-size:21px;margin:34px 0 6px}
p.lead{color:var(--muted);font-size:19px;margin-top:0}a{color:var(--accent)}
.cta{background:var(--card);border-radius:12px;padding:16px 20px;margin:22px 0}.cta form{display:flex;gap:10px;flex-wrap:wrap;margin:8px 0 4px}
input{flex:1 1 240px;font:inherit;padding:10px 12px;border-radius:8px;border:1px solid var(--muted);background:var(--bg);color:var(--fg)}
button{font:inherit;font-weight:600;padding:10px 20px;border-radius:8px;border:1px solid var(--accent);background:var(--accent);color:var(--bg);cursor:pointer}
dl{display:grid;grid-template-columns:minmax(130px,210px) 1fr;margin:0;border-top:1px solid var(--line)}dt,dd{margin:0;padding:10px 0;border-bottom:1px solid var(--line)}dt{font-weight:650;padding-right:16px}
@media (max-width:560px){dl{grid-template-columns:1fr}dt{border-bottom:0;padding-bottom:0}}
.dl{font-weight:650}small{color:var(--muted)}
</style>
<script type="application/ld+json">${JSON.stringify(faq).replace(/</g, "\\u003c")}</script>
</head><body><main>
<p><a href="/">← Counterparty MCP</a></p>
<h1>${esc(g.h1)}</h1>
<p class="lead">${esc(g.intro)}</p>
<div class="cta"><b>Check a name now, free</b>
<form action="/check" method="get"><input name="name" required minlength="2" maxlength="200" placeholder="Company or person" aria-label="Company or person name"><button type="submit">Check</button></form>
<small>No account. You get a dated record to print or save. A few free checks a day.</small></div>
${g.extra ?? ""}
${g.sections.map(([t, r]) => `<h2>${esc(t)}</h2>${rows(r)}`).join("\n")}
<h2>Questions</h2>${rows(g.faq)}
<h2>A whole list of suppliers?</h2>
<p>On the <a href="/check">check page</a> you can paste up to 25 names and get one record for all of them, for $${PRICES.screen_sanctions_batch.usd.toFixed(2)} from prepaid credit.</p>
<p>Read next: ${guideLinks(path)}</p>
<p><small>General information from public sources (U.S. Treasury OFAC), not legal advice.</small></p>
</main></body></html>`;
}
