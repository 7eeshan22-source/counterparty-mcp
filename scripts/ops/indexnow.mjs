// Tells Bing, Yandex and the other IndexNow search engines which pages exist, right after a deploy.
// Free, no account: the key file on the site proves the request is ours. Google doesn't use IndexNow.
const base = process.env.BASE_URL || "https://counterparty-mcp.7eeshan.workers.dev";
const key = "6f0d3b7c41e84a5f9c2a7d10b8e35c64";
const urlList = [...(await (await fetch(`${base}/sitemap.xml`)).text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
if (!urlList.length) throw new Error("The sitemap lists no pages");
const r = await fetch("https://api.indexnow.org/indexnow", {
  method: "POST", headers: { "content-type": "application/json; charset=utf-8" },
  body: JSON.stringify({ host: new URL(base).host, key, keyLocation: `${base}/${key}.txt`, urlList }),
});
console.log(`IndexNow answered ${r.status} for ${urlList.length} pages`);
if (r.status >= 400) process.exit(1);
