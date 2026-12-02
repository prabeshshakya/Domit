#!/usr/bin/env node
// A tiny stdio MCP server that Claude Code calls (via --permission-prompt-tool)
// whenever it wants to use a tool that isn't pre-allowed. It asks the bridge,
// which shows Allow / Deny in the browser panel and answers when the user decides.
// Zero dependencies: newline-delimited JSON-RPC 2.0 over stdin/stdout.
//
// Env: DOMIT_PORT (bridge port), DOMIT_RUN_SECRET (identifies the run to the bridge).

import http from "node:http";
import readline from "node:readline";

const PORT = Number(process.env.DOMIT_PORT || 7777);
const SECRET = process.env.DOMIT_RUN_SECRET || "";

const TOOL = {
  name: "approve",
  description: "Asks the user, in the DOMit browser panel, whether a tool may run.",
  inputSchema: {
    type: "object",
    properties: {
      tool_name: { type: "string" },
      input: { type: "object" },
      tool_use_id: { type: "string" },
    },
    required: ["tool_name", "input"],
  },
};

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", async (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.id === undefined) return; // notifications need no reply
  try {
    reply(msg.id, await handle(msg));
  } catch (err) {
    write({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: String(err.message || err) } });
  }
});
rl.on("close", () => process.exit(0));

async function handle(msg) {
  switch (msg.method) {
    case "initialize":
      return {
        protocolVersion: msg.params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "domit", version: "1.0.0" },
      };
    case "ping":
      return {};
    case "tools/list":
      return { tools: [TOOL] };
    case "tools/call": {
      if (msg.params?.name !== TOOL.name) throw new Error(`Unknown tool ${msg.params?.name}`);
      const args = msg.params.arguments || {};
      const decision = await ask(args).catch((err) => ({ behavior: "deny", message: `Couldn't reach the DOMit panel: ${err.message}` }));
      const result = decision.behavior === "allow"
        ? { behavior: "allow", updatedInput: decision.updatedInput ?? args.input ?? {} }
        : { behavior: "deny", message: decision.message || "The user denied this in the DOMit panel." };
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    }
    default:
      throw new Error(`Unsupported method ${msg.method}`);
  }
}

function ask(args) {
  const body = JSON.stringify({ secret: SECRET, tool_name: args.tool_name, input: args.input ?? {}, tool_use_id: args.tool_use_id });
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: "127.0.0.1", port: PORT, path: "/internal/permission", method: "POST",
      headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) },
    }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (d) => { data += d; });
      res.on("end", () => {
        try { resolve(JSON.parse(data)); } catch { reject(new Error(`Bad answer (${res.statusCode})`)); }
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}

function reply(id, result) { write({ jsonrpc: "2.0", id, result }); }
function write(obj) { process.stdout.write(JSON.stringify(obj) + "\n"); }
