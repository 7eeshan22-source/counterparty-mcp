// Downloads the OFAC SDN + ALT lists (and the Consolidated non-SDN lists, when reachable) from the U.S. Treasury, builds the compact index with the
// same code the Worker uses, and writes it to .ofac-index.json. `npm run seed:ofac` then uploads
// it to the LEDGER KV namespace with wrangler. Run from any normal machine or CI: Cloudflare
// Workers themselves cannot reach Treasury's GovCloud S3 download host (HTTP 525).
import { writeFileSync } from "node:fs";
import { downloadSdn } from "../src/data/ofac";

const idx = await downloadSdn(fetch);
writeFileSync(".ofac-index.json", JSON.stringify(idx));
const nonSdn = idx.entries.filter((e) => e.list === "non_sdn").length;
console.log(`OFAC index: ${idx.entries.length} entries (${idx.entries.length - nonSdn} SDN, ${nonSdn} non-SDN), ${(JSON.stringify(idx).length / 1e6).toFixed(1)} MB, at ${new Date(idx.at).toISOString()}`);
