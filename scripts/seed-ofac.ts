// Downloads the OFAC SDN + ALT lists from the U.S. Treasury (and, when reachable, its Consolidated non-SDN lists, the UN and the UK lists), builds the compact index with the
// same code the Worker uses, and writes it to .ofac-index.json. `npm run seed:ofac` then uploads
// it to the LEDGER KV namespace with wrangler. Run from any normal machine or CI: Cloudflare
// Workers themselves cannot reach Treasury's GovCloud S3 download host (HTTP 525).
import { writeFileSync } from "node:fs";
import { downloadSdn, LIST_LABEL, listKeys } from "../src/data/ofac";

const idx = await downloadSdn(fetch);
writeFileSync(".ofac-index.json", JSON.stringify(idx));
writeFileSync(".ofac-lists.json", JSON.stringify(listKeys(idx)));
const parts = listKeys(idx).map((k) => `${idx.entries.filter((e) => (e.list ?? "sdn") === k).length} ${LIST_LABEL[k]}`);
console.log(`Sanctions index: ${idx.entries.length} entries (${parts.join(", ")}), ${(JSON.stringify(idx).length / 1e6).toFixed(1)} MB, at ${new Date(idx.at).toISOString()}`);
