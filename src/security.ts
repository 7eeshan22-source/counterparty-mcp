/**
 * Browser protections for every response. The pages hold a buyer's access key in the browser,
 * so they load no outside scripts and only run the exact inline scripts this server wrote.
 */

const BASE_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "cross-origin-opener-policy": "same-origin",
};

async function sha256B64(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  let bin = "";
  for (const b of new Uint8Array(digest)) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** A Content-Security-Policy that allows only the inline scripts found in this HTML, by their hash. */
export async function cspFor(html: string): Promise<string> {
  const hashes: string[] = [];
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) hashes.push(`'sha256-${await sha256B64(m[1] ?? "")}'`);
  return [
    "default-src 'none'",
    `script-src ${hashes.length ? hashes.join(" ") : "'none'"}`,
    "style-src 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** Adds the browser protections to a response; HTML also gets a strict Content-Security-Policy. */
export async function secureResponse(res: Response): Promise<Response> {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(BASE_HEADERS)) if (!out.headers.has(k)) out.headers.set(k, v);
  if (!out.headers.has("referrer-policy")) out.headers.set("referrer-policy", "strict-origin-when-cross-origin");
  if ((out.headers.get("content-type") ?? "").startsWith("text/html") && !out.headers.has("content-security-policy")) {
    const html = await out.clone().text();
    out.headers.set("content-security-policy", await cspFor(html));
  }
  return out;
}
