/**
 * Bun preload that lets the repo's MCP-level tests run without node_modules. It stands in for the
 * few parts of the MCP SDK, zod and zod-to-json-schema that this server uses: registerTool,
 * a stateless JSON-response Streamable HTTP transport (initialize, tools/list, tools/call), and a
 * small zod subset (string/number/enum/array/object with min/max/int/regex/optional/describe) that
 * validates arguments and converts to JSON Schema. It is a test double, not a reimplementation:
 * CI still runs the real packages under vitest.
 *
 *   bun test --preload ./sim/stubs-mcp.ts test/
 */
import { plugin } from "bun";

const unavailable = () => {
  throw new Error("stubbed dependency called (not installed in the simulator)");
};

// ---- zod subset ----------------------------------------------------------------------------------
type Check = (v: any) => string | null;
class ZType {
  checks: Check[] = [];
  isOptional = false;
  description?: string;
  json: Record<string, any> = {};
  constructor(public kind: string, public base: Check, json: Record<string, any> = {}) {
    this.json = { ...json };
  }
  private clone(): this {
    const c = Object.assign(Object.create(Object.getPrototypeOf(this)), this);
    c.checks = [...this.checks];
    c.json = { ...this.json };
    return c;
  }
  private add(check: Check, json: Record<string, any> = {}) {
    const c = this.clone();
    c.checks.push(check);
    Object.assign(c.json, json);
    return c;
  }
  min(n: number) {
    if (this.kind === "string") return this.add((v) => (v.length < n ? `String must contain at least ${n} character(s)` : null), { minLength: n });
    if (this.kind === "array") return this.add((v) => (v.length < n ? `Array must contain at least ${n} element(s)` : null), { minItems: n });
    return this.add((v) => (v < n ? `Number must be greater than or equal to ${n}` : null), { minimum: n });
  }
  max(n: number) {
    if (this.kind === "string") return this.add((v) => (v.length > n ? `String must contain at most ${n} character(s)` : null), { maxLength: n });
    if (this.kind === "array") return this.add((v) => (v.length > n ? `Array must contain at most ${n} element(s)` : null), { maxItems: n });
    return this.add((v) => (v > n ? `Number must be less than or equal to ${n}` : null), { maximum: n });
  }
  int() {
    return this.add((v) => (Number.isInteger(v) ? null : "Expected integer"), { type: "integer" });
  }
  regex(re: RegExp) {
    return this.add((v) => (re.test(v) ? null : "Invalid"), { pattern: re.source });
  }
  optional() {
    const c = this.clone();
    c.isOptional = true;
    return c;
  }
  describe(d: string) {
    const c = this.clone();
    c.description = d;
    return c;
  }
  validate(v: any, path: string): string | null {
    if (v === undefined) return this.isOptional ? null : `${path}: Required`;
    const b = this.base(v);
    if (b) return `${path}: ${b}`;
    for (const ch of this.checks) {
      const e = ch(v);
      if (e) return `${path}: ${e}`;
    }
    return null;
  }
  toJson(): Record<string, any> {
    return { ...this.json, ...(this.description ? { description: this.description } : {}) };
  }
}
class ZArray extends ZType {
  constructor(public item: ZType) {
    super("array", (v) => (Array.isArray(v) ? null : "Expected array"), { type: "array" });
  }
  override validate(v: any, path: string) {
    const e = super.validate(v, path);
    if (e || v === undefined) return e;
    for (let i = 0; i < v.length; i++) {
      const ie = this.item.validate(v[i], `${path}.${i}`);
      if (ie) return ie;
    }
    return null;
  }
  override toJson() {
    return { ...super.toJson(), items: this.item.toJson() };
  }
}
class ZObject extends ZType {
  constructor(public shape: Record<string, ZType>) {
    super("object", (v) => (v && typeof v === "object" && !Array.isArray(v) ? null : "Expected object"), { type: "object" });
  }
  override validate(v: any, path: string) {
    const e = super.validate(v, path);
    if (e || v === undefined) return e;
    for (const [k, t] of Object.entries(this.shape)) {
      const fe = t.validate(v[k], path ? `${path}.${k}` : k);
      if (fe) return fe;
    }
    return null;
  }
  override toJson() {
    const required = Object.entries(this.shape).filter(([, t]) => !t.isOptional).map(([k]) => k);
    return {
      type: "object",
      properties: Object.fromEntries(Object.entries(this.shape).map(([k, t]) => [k, t.toJson()])),
      ...(required.length ? { required } : {}),
      additionalProperties: false,
    };
  }
}
const z = {
  string: () => new ZType("string", (v) => (typeof v === "string" ? null : "Expected string"), { type: "string" }),
  number: () => new ZType("number", (v) => (typeof v === "number" && Number.isFinite(v) ? null : "Expected number"), { type: "number" }),
  boolean: () => new ZType("boolean", (v) => (typeof v === "boolean" ? null : "Expected boolean"), { type: "boolean" }),
  enum: (vals: string[]) => new ZType("enum", (v) => (vals.includes(v) ? null : `Invalid enum value. Expected ${vals.join(" | ")}`), { type: "string", enum: vals }),
  array: (item: ZType) => new ZArray(item),
  object: (shape: Record<string, ZType>) => new ZObject(shape),
};
const zodToJsonSchema = (schema: ZType) => ({ $schema: "http://json-schema.org/draft-07/schema#", ...schema.toJson() });

// ---- MCP SDK subset --------------------------------------------------------------------------------
class McpServer {
  tools = new Map<string, { config: any; cb: (args: any, extra: any) => Promise<any> }>();
  transport?: Transport;
  constructor(public info: { name: string; version: string }, public opts: { instructions?: string } = {}) {}
  registerTool(name: string, config: any, cb: any) {
    this.tools.set(name, { config, cb });
  }
  async connect(t: Transport) {
    this.transport = t;
    t.server = this;
  }
}
class Transport {
  server?: McpServer;
  constructor(_opts: unknown) {}
  async handleRequest(req: Request): Promise<Response> {
    const s = this.server!;
    let msg: any;
    try {
      msg = await req.json();
    } catch {
      return Response.json({ jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null }, { status: 400 });
    }
    const reply = (body: Record<string, unknown>) => Response.json({ jsonrpc: "2.0", id: msg.id ?? null, ...body });
    const p = msg.params ?? {};
    switch (msg.method) {
      case "initialize":
        return reply({ result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: s.info, instructions: s.opts.instructions } });
      case "tools/list":
        return reply({
          result: {
            tools: [...s.tools].map(([name, { config }]) => ({
              name,
              title: config.title,
              description: config.description,
              inputSchema: new ZObject(config.inputSchema ?? {}).toJson(),
              annotations: config.annotations,
            })),
          },
        });
      case "tools/call": {
        const t = s.tools.get(p.name);
        if (!t) return reply({ error: { code: -32602, message: `Tool ${p.name} not found` } });
        const args = p.arguments ?? {};
        const err = new ZObject(t.config.inputSchema ?? {}).validate(args, "");
        if (err) return reply({ result: { isError: true, content: [{ type: "text", text: `Input validation error: ${err}` }] } });
        return reply({ result: await t.cb(args, { _meta: p._meta }) });
      }
      default:
        return reply({ error: { code: -32601, message: "Method not found" } });
    }
  }
}

plugin({
  name: "offline-mcp-stubs",
  setup(build) {
    build.module("jose", () => ({ loader: "object", exports: { SignJWT: unavailable, importJWK: unavailable, importPKCS8: unavailable } }));
    build.module("zod", () => ({ loader: "object", exports: { z } }));
    build.module("zod-to-json-schema", () => ({ loader: "object", exports: { zodToJsonSchema } }));
    build.module("@modelcontextprotocol/sdk/server/mcp.js", () => ({ loader: "object", exports: { McpServer } }));
    build.module("@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js", () => ({ loader: "object", exports: { WebStandardStreamableHTTPServerTransport: Transport } }));
  },
});
