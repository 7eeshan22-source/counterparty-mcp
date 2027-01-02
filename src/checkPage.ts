/**
 * /check: the cheque, the answer and the record, for a person in a browser. Free sanctions screens run on
 * the MCP endpoint's daily trial. What costs money (a list, a company brief) is paid from prepaid credit,
 * through the same /x402 routes agents use, and only when the person presses the button that names the price.
 */
import { BATCH_MAX_NAMES } from "./data/screening";
import { pageMeta } from "./discovery";
import { foot } from "./guides";
import { listWords, LOOK_CSS, nav } from "./look";
import { chequeHtml, listHtml, toolsEnd, type ToolOpts } from "./payCheck";
import { PRICES } from "./pricing";

export function checkHtml(baseUrl: string, opts: ToolOpts = {}): string {
  const w = listWords(opts.lists);
  const title = `Free sanctions check: ${w.short} list${w.short === "US" ? "" : "s"}, no sign-up`;
  const desc = `Check a supplier, client or person against the ${w.short} sanctions lists, free and with no sign-up. See the reason for each match and keep a dated record.`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${desc}">
${pageMeta(baseUrl, "/check", title, desc)}
<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "WebApplication", name: "Free sanctions check", url: `${baseUrl}/check`, applicationCategory: "BusinessApplication", operatingSystem: "Any", description: desc, offers: { "@type": "Offer", price: "0", priceCurrency: "USD" } })}</script>
<meta name="theme-color" content="#f6bb2f">
<link rel="icon" href="/icon.png"><link rel="preload" href="/fonts/besley.woff2" as="font" type="font/woff2" crossorigin>
<style>${LOOK_CSS}</style></head><body>
<a class="skip" href="#main">Skip to content</a>
<header class="saf hero"><div class="in">${nav()}
<div class="top"><h1>Is this company under sanctions?</h1>
<p>Write a name. In seconds you see whether it is on the ${w.long} lists, why it matched, and a dated record to keep.</p></div>
<div id="main" style="padding-bottom:64px">${chequeHtml(opts)}</div>
</div></header>
<main>
<section class="sec lil" id="list" aria-labelledby="list-h"><div class="in">
<h2 id="list-h">Check a list of suppliers</h2>
<p class="sub">Paste up to ${BATCH_MAX_NAMES} names. The ones that need a look come first, and one record covers them all.</p>
${listHtml(opts)}
</div></section>
<section class="sec" aria-labelledby="q-h"><div class="in">
<h2 id="q-h" style="margin-bottom:28px">What you get</h2>
<dl class="rows"><dt>Official lists</dt><dd>${w.long}. Every match links to the official source.</dd>
<dt>Proof you checked</dt><dd>Print or download a record with the lists, when they were loaded and the time of your check.</dd>
<dt>Pay only for more</dt><dd>A few checks a day are free. After that it is $${PRICES.screen_sanctions.usd.toFixed(2)} a check, from credit you <a href="/#buy">buy once</a>. A check that fails costs nothing.</dd>
<dt>More than the name</dt><dd>A clean name can sit over a thief's bank details. <a href="/iban-checker">Check the account number</a> and <a href="/invoice-fraud-check">the message it came in</a>, both free.</dd></dl>
</div></section>
</main>
${foot(w.long)}
${toolsEnd()}
</body></html>`;
}
