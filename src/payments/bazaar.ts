/**
 * x402 "bazaar" discovery extension for MCP tools.
 * Spec: https://github.com/x402-foundation/x402/blob/main/specs/extensions/bazaar.md
 * Docs: https://docs.cdp.coinbase.com/x402/seller/get-discovered
 *
 * Declared in every PaymentRequired. The CDP facilitator catalogs the tool (Agentic Market /
 * x402 Bazaar) after a settled payment whose payload echoes `extensions.bazaar` and `resource`.
 * The indexer calls the tool with `info.input.example` and expects a payment challenge back,
 * so the example must be valid arguments and the free trial must not answer it.
 */
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";

export interface BazaarDecl {
  toolName: string;
  description: string;
  inputSchema: Record<string, unknown>;
  example: Record<string, unknown>;
}

const INFO_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  properties: {
    input: {
      type: "object",
      properties: {
        type: { type: "string", const: "mcp" },
        toolName: { type: "string" },
        description: { type: "string" },
        transport: { type: "string", enum: ["streamable-http", "sse"] },
        inputSchema: { type: "object" },
        example: { type: "object" },
      },
      required: ["type", "toolName", "inputSchema"],
      additionalProperties: false,
    },
    output: {
      type: "object",
      properties: { type: { type: "string" }, example: { type: "object" } },
      required: ["type"],
    },
  },
  required: ["input"],
} as const;

/** Plain JSON Schema (no $schema/$ref) for an MCP tool's zod input shape. */
export function shapeToJsonSchema(shape: z.ZodRawShape): Record<string, unknown> {
  const js = zodToJsonSchema(z.object(shape), { $refStrategy: "none", target: "jsonSchema7" }) as Record<string, unknown>;
  delete js.$schema;
  return js;
}

export function bazaarExtension(d: BazaarDecl) {
  return {
    info: {
      input: {
        type: "mcp",
        toolName: d.toolName,
        description: d.description,
        transport: "streamable-http",
        inputSchema: d.inputSchema,
        example: d.example,
      },
      output: { type: "json" },
    },
    schema: INFO_SCHEMA,
  };
}

/** Valid example arguments per paid tool (must pass the tool's schema). */
export const EXAMPLES: Record<string, Record<string, unknown>> = {
  screen_sanctions: { name: "Rosneft" },
  sec_filings: { cik: "320193" },
  financial_snapshot: { cik: "320193" },
  lei_lookup: { name: "Apple Inc" },
  counterparty_brief: { query: "AAPL" },
  screen_sanctions_batch: { names: ["Rosneft", "Acme Trading LLC"] },
};

/**
 * Bazaar declaration for the plain-HTTP route (GET /x402/<tool>?arg=...), for standard x402 buyers
 * (x402-fetch, x402-axios, agent wallets) that speak HTTP 402 rather than the MCP transport.
 */
export function httpBazaarExtension(d: { queryParamsSchema: Record<string, unknown>; example: Record<string, unknown> }) {
  const queryParams = Object.fromEntries(Object.entries(d.example).map(([k, v]) => [k, Array.isArray(v) ? v.join("|") : String(v)]));
  return {
    info: { input: { type: "http", method: "GET", queryParams }, output: { type: "json" } },
    schema: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: {
        input: {
          type: "object",
          properties: {
            type: { type: "string", const: "http" },
            method: { type: "string", enum: ["GET", "HEAD", "DELETE"] },
            queryParams: d.queryParamsSchema,
            headers: { type: "object", additionalProperties: { type: "string" } },
          },
          required: ["type", "method"],
          additionalProperties: false,
        },
        output: { type: "object", properties: { type: { type: "string" }, example: { type: "object" } }, required: ["type"] },
      },
      required: ["input"],
    },
  };
}
