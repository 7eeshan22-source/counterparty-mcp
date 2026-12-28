# Marketplace listing copy

Use this text on MCPize, MCP-Hive, Smithery, Glama, PulseMCP, mcp.so and mcpservers.org.

## Name
Counterparty MCP

## One-liner (under 100 characters)
Pay-per-call counterparty checks: OFAC sanctions, SEC red flags, financials, LEI. x402 USDC.

## Short description (about 300 characters)
Before your agent pays, onboards or signs with a company, check it. Counterparty MCP screens names against the U.S. OFAC SDN list, flags red-flag SEC filings (bankruptcy, auditor change, restatement, delisting), summarizes annual financials and checks LEI status. From $0.01 per call, no account required.

## Long description
Counterparty MCP gives AI agents a fast, cheap due-diligence step built on official public data:

- **screen_sanctions** ($0.02): fuzzy match against the OFAC SDN list including aliases, with programs and Treasury links.
- **sec_filings** ($0.02): recent EDGAR filings with 8-K items decoded and red flags marked.
- **financial_snapshot** ($0.03): latest annual revenue, net income, assets, liabilities, cash, debt and key ratios from XBRL.
- **lei_lookup** ($0.01): GLEIF LEI status, jurisdiction and parent companies, including non-US entities.
- **counterparty_brief** ($0.15): all of the above in one call, with risk flags and an evidence link for every flag.
- **resolve_company** (free): name or ticker to CIK.

Pay per call in USDC over x402. There are no subscriptions or API keys. You are only charged when the tool succeeds, and retrying with the same payment never charges twice. Basic tools include a few free trial calls a day.

Data: U.S. Treasury OFAC, SEC EDGAR and GLEIF. Informational only, not legal advice.

## Example prompts
1. "Run a counterparty check on Acme Corp before we approve them as a vendor."
2. "Is 'Rosneft' or any of its aliases on the OFAC SDN list?"
3. "Has Shaky Widgets filed any red-flag 8-Ks in the last year, and is its liabilities-to-assets ratio above 1?"

## Categories and tags
Finance, Compliance, Business intelligence, Data. Tags: sanctions, ofac, kyb, due-diligence, sec, edgar, xbrl, lei, gleif, x402, pay-per-call

## Links
- Endpoint: https://counterparty-mcp.7eeshan.workers.dev/mcp
- Docs for agents: https://counterparty-mcp.7eeshan.workers.dev/llms.txt
- Pricing: https://counterparty-mcp.7eeshan.workers.dev/pricing.json
- Source: https://github.com/7eeeshan/counterparty-mcp
- Website: https://counterparty-mcp.7eeshan.workers.dev

## Product Hunt / Show HN title
Show HN: A $0.15 counterparty check any AI agent can pay for per call (MCP + x402)

## Where else to list (found 2026-12-28, verify each site's current instructions first)

- **Official MCP Registry**: `server.json` in this repo is already in the registry format. Publish it with the `mcp-publisher` CLI (needs the owner's GitHub login, so the owner runs it).
- **paidmcp/directory** (GitHub): fork, add one object to `directory.json` with `listingType: "live"`, open a PR. Use the one-liner and tags above.
- **x402-list / 402MCP catalogs**: catalogs of paid x402 endpoints. Submit the endpoint URL and `/pricing.json`.
- **AgentShare Registry**: says listing is free, review 24-48 h. Unverified, read their terms before paying anything.

## Positioning against other x402 compliance APIs

Strale (250+ capabilities, 27 countries, OFAC/EU/UN lists), GoCreative (OFAC SDN, GLEIF) and SanctionsAI sell similar checks. Ours is narrower: US-focused, one `counterparty_brief` call with an evidence link per flag, and a free `/check` page for people. Lead with "one call, every flag has a source link", not breadth.

## Draft: listing request (owner to send)

> Title: Add Counterparty MCP (x402, pay-per-call counterparty checks)
> Counterparty MCP is a remote MCP server for AI agents: OFAC SDN sanctions screening, SEC red-flag filings, XBRL financials and GLEIF LEI checks, from $0.01 per call in USDC on Base via x402, no account needed. Endpoint: https://counterparty-mcp.7eeshan.workers.dev/mcp. Pricing: /pricing.json. Docs: /llms.txt. Source: https://github.com/7eeeshan/counterparty-mcp
