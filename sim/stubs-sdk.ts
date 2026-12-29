/**
 * Extra preload for running the repo's existing unit tests without node_modules: module-level
 * stand-ins for the MCP SDK, zod and zod-to-json-schema so files that only import them (and
 * never build an MCP server in the test) can load. Tests that start an MCP server can't run with it.
 */
import { plugin } from "bun";

const unavailable = () => {
  throw new Error("stubbed dependency called (not installed in the simulator)");
};
const anyChain: any = new Proxy(function () {}, { get: () => anyChain, apply: () => anyChain });

plugin({
  name: "offline-sdk-stubs",
  setup(build) {
    build.module("jose", () => ({ loader: "object", exports: { SignJWT: unavailable, importJWK: unavailable, importPKCS8: unavailable } }));
    build.module("zod", () => ({ loader: "object", exports: { z: anyChain } }));
    build.module("zod-to-json-schema", () => ({ loader: "object", exports: { zodToJsonSchema: unavailable } }));
    build.module("@modelcontextprotocol/sdk/server/mcp.js", () => ({ loader: "object", exports: { McpServer: unavailable } }));
    build.module("@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js", () => ({ loader: "object", exports: { WebStandardStreamableHTTPServerTransport: unavailable } }));
  },
});
