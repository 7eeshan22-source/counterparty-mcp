/**
 * Plain-language pages for people searching for help with checking a supplier or client: how to
 * screen one, a due-diligence checklist to take away, and what to do about a possible match.
 * Each has its own title, address and questions for search engines, and leads to the free check.
 */
import { pageMeta } from "./discovery";
import { band, listWords, LOOK_CSS } from "./look";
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

/** When the words on these pages were last changed. Search engines and readers both see it. */
export const GUIDES_UPDATED = "2027-01-01";

export const GUIDES: Record<string, Guide> = {
  "/supplier-sanctions-check": {
    title: "How to check a supplier for sanctions, free",
    h1: "Check a supplier for sanctions before you pay",
    desc: "Check whether a supplier or client is on the official sanctions lists, OFAC included, free and without an account, and keep a dated record of the check.",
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
        ["Other countries' lists", "The record names each list that was checked. Many countries keep one of their own, Gulf countries included. Check the ones that apply to you."],
        ["Next month's list", "Names are added every week. Check again before a large payment, and when the owner or the bank changes."],
      ]],
    ],
    faq: [
      ["I'm not in the US. Do US sanctions matter to me?", "Often, yes. Payments in US dollars usually pass through a US bank, and that bank can stop them. Many contracts and lenders ask for the check too. Ask a lawyer how the rules apply to your business."],
      ["How long should I keep the record?", "The US Treasury extended its own record-keeping period from five to ten years in March 2025. If US rules apply to you, plan for ten. Otherwise follow your local rules and your bank's."],
      ["Is this legal advice?", "No. It is a check of public lists, to help you decide what to look at more closely."],
    ],
  },
  "/sanctions-check-oman-uae": {
    title: "Sanctions check for suppliers in Oman and the UAE",
    h1: "Checking a supplier in Oman or the UAE for sanctions",
    desc: "Which sanctions lists matter for a company in Oman or the UAE, how to check a supplier's name free, and what the local rules say to do about a match.",
    intro: "Banks check the names on a payment. If your supplier turns out to be listed, the payment can be stopped and the goods with it. Look before you order.",
    sections: [
      ["Which lists matter here", [
        ["The UN list", "Oman and the UAE both apply the UN Security Council's lists. Start here."],
        ["The national list", "Oman and the UAE each keep a local list as well. This tool doesn't hold them, so check them with the national authority."],
        ["The US list", "It matters whenever you pay in US dollars, because the money usually passes through a bank in the US."],
        ["The UK and EU lists", "They matter when you buy from there, or when your bank or client asks."],
      ]],
      ["Who and what to check", [
        ["The company", "Its name as written on the commercial registration or trade licence, in English. Try the other spellings too."],
        ["The owners", "Everyone on the registration, and the person who signs. Arabic names have several English spellings, so read the weaker matches as well."],
        ["The bank account", "It should be in the company's own name."],
      ]],
      ["If the name is really listed", [
        ["In Oman", "Decision 1/2022 of the National Counter Terrorism Committee says that every person must freeze a listed person's funds without telling them, within 24 hours of the listing, and report it within 24 hours of the freeze."],
        ["In the UAE", "The rules say to freeze without delay, tell the listed person nothing beforehand, and report it at once."],
        ["Either way", "Stop, keep your record, and speak to your bank and a lawyer the same day. Rules change, so confirm the current ones with them."],
      ]],
    ],
    faq: [
      ["Do small companies have to check?", "Banks and certain businesses must screen by law. Oman's freezing duty covers every person. If you are not sure which rules cover you, ask a lawyer. The check itself takes a minute."],
      ["Can I type the name in Arabic?", "Use the English spelling. The lists here are searched in Latin letters."],
      ["Does a clear result mean the company is safe?", "No. It means the name was not found on the lists in your record. Look at ownership, references and the bank account as well."],
    ],
  },
  "/supplier-due-diligence-checklist": {
    title: "Supplier due diligence checklist, free download",
    h1: "Supplier due diligence checklist for a small business",
    desc: "A short supplier due diligence checklist you can download for Excel: identity, ownership, sanctions, bank details, standing and contract. No email needed.",
    intro: "Thirteen checks to make before you sign with a new supplier. Do them once, write down what you found, and you can show later that you were careful.",
    sections: [["The checklist", CHECKLIST.map(([a, b]) => [a, b] as [string, string])]],
    extra: `<p style="margin-top:26px"><a class="go dl" href="/files/supplier-checklist.csv" download>Download it for Excel</a> No email, no account.</p>`,
    faq: [
      ["How much checking is enough?", "Match it to the risk. A local stationery shop needs a minute. A first order from abroad, paid in advance, deserves the whole list."],
      ["How often should I repeat it?", "Once a year for the suppliers you pay most, and at once when the owner, the bank account or the country changes."],
      ["What is the most common trick?", "An email that says the bank details have changed. Call the supplier on a number you already had before you pay."],
    ],
  },
  "/sanctions-match-what-to-do": {
    title: "Possible sanctions match: what to do next",
    h1: "You found a possible sanctions match. What now?",
    desc: "A name matched a sanctions list. How to tell a false match from a real one, what to write down, and when to stop and get advice.",
    intro: "Don't panic, and don't pay yet. Most matches turn out to be someone else with a similar name.",
    sections: [
      ["Tell them apart", [
        ["Open the official record", "Each match here links to the official source, which gives addresses, countries, dates of birth or ID numbers."],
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

export function guideHtml(baseUrl: string, path: string, lists?: readonly string[]): string {
  const w = listWords(lists);
  const g = GUIDES[path]!;
  const faq = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: g.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) };
  const crumbs = { "@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: [["Counterparty MCP", "/"], [g.h1, path]].map(([name, p], i) => ({ "@type": "ListItem", position: i + 1, name, item: baseUrl + p })) };
  const updated = new Date(GUIDES_UPDATED).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const rows = (r: [string, string][]) => `<dl>${r.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join("")}</dl>`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(g.title)} · Counterparty MCP</title>
<meta name="description" content="${esc(g.desc)}">
${pageMeta(baseUrl, path, esc(g.title), esc(g.desc))}
<link rel="icon" href="/icon.png">
<style>${LOOK_CSS}
main{padding:22px 0 60px}main.in{max-width:920px}h2{font-size:clamp(23px,3.2vw,30px);line-height:1.15;letter-spacing:-.02em;margin:46px 0 10px}
dl{display:grid;grid-template-columns:minmax(150px,250px) 1fr;margin:0;border-top:3px solid var(--fg)}dt,dd{margin:0;padding:12px 0;border-bottom:1px solid var(--line)}dt{font-weight:720;padding-right:18px}
@media (max-width:560px){dl{grid-template-columns:1fr}dt{border-bottom:0;padding-bottom:0}}
.end{background:var(--card);border-radius:18px;padding:22px 24px;margin-top:46px}.end h2{margin-top:0}
.dl{margin-right:12px}small{color:var(--muted)}
</style>
<script type="application/ld+json">${JSON.stringify(faq).replace(/</g, "\\u003c")}</script>
<script type="application/ld+json">${JSON.stringify(crumbs).replace(/</g, "\\u003c")}</script>
</head><body>
${band(esc(g.h1), esc(g.intro), `<form class="ask" action="/check" method="get"><input name="name" required minlength="2" maxlength="200" placeholder="Company or person" aria-label="Company or person name"><button class="go" type="submit">Check free</button></form>
<p class="under">Checks the ${w.short} lists. No sign-up. A few free checks a day.</p>`)}
<main class="in">
${g.extra ?? ""}
${g.sections.map(([t, r]) => `<h2>${esc(t)}</h2>${rows(r)}`).join("\n")}
<h2>Questions</h2>${rows(g.faq)}
<div class="end"><h2>A whole list of suppliers?</h2>
<p>On the <a href="/check">check page</a> you can paste up to 25 names and get one record for all of them, for $${PRICES.screen_sanctions_batch.usd.toFixed(2)} from prepaid credit.</p>
<a class="go" href="/check#list">Check a list</a></div>
<p>Read next: ${guideLinks(path)}</p>
<p><small>Updated <time datetime="${GUIDES_UPDATED}">${updated}</time>. General information from public sources (official sanctions lists), not legal advice.</small></p>
</main></body></html>`;
}
