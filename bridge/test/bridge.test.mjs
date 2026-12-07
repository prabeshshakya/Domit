// Run with: node --test bridge/test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "domit-test-")));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));

function write(rel, text = "") {
  const p = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  return p;
}

// ---------- resolve: file:// pages ----------
test("file:// page resolves to the nearest project marker", async () => {
  const { createResolver } = await import("../resolve.mjs");
  write("site/package.json", "{}");
  const page = write("site/public/index.html", "<h1>x</h1>");
  const r = createResolver({ mapFile: path.join(tmp, "none.json"), roots: [tmp] });
  const res = await r.resolve(pathToFileURL(page).href);
  assert.equal(res.ok, true);
  assert.equal(res.project, path.join(tmp, "site"));
  assert.equal(res.via, "file");
  assert.equal(res.file, page);
  assert.equal(res.reload, true);
});

test("file:// page without a marker uses its folder; outside roots fails", async () => {
  const { createResolver } = await import("../resolve.mjs");
  const page = write("loose/page.html");
  const inside = createResolver({ mapFile: path.join(tmp, "none.json"), roots: [tmp] });
  const a = await inside.resolve(pathToFileURL(page).href);
  assert.equal(a.ok, true);
  assert.equal(a.project, path.join(tmp, "loose"));
  const outside = createResolver({ mapFile: path.join(tmp, "none.json"), roots: [path.join(tmp, "site")] });
  const b = await outside.resolve(pathToFileURL(page).href);
  assert.equal(b.ok, false);
  assert.match(b.reason, /Choose its project folder/);
});

test("folder chosen for a file:// page is saved and covers files below it", async () => {
  const { createResolver } = await import("../resolve.mjs");
  const mapFile = path.join(tmp, "map.json");
  const page = write("docs/a/page.html");
  const deeper = write("docs/a/b/other.html");
  write("docs/target/.keep");
  const r = createResolver({ mapFile, roots: [path.join(tmp, "nowhere")] });
  r.setMapping(pathToFileURL(page).href, path.join(tmp, "docs/target"));
  const map = JSON.parse(fs.readFileSync(mapFile, "utf8"));
  assert.deepEqual(Object.keys(map), [`file:${path.join(tmp, "docs/a")}`]);
  for (const f of [page, deeper]) {
    const res = await r.resolve(pathToFileURL(f).href);
    assert.equal(res.ok, true);
    assert.equal(res.via, "config");
    assert.equal(res.project, path.join(tmp, "docs/target"));
  }
  assert.ok(r.mappedFolders().includes(path.join(tmp, "docs/target")));
  r.setMapping(pathToFileURL(deeper).href, null); // clearing from a file below removes the covering entry
  assert.deepEqual(JSON.parse(fs.readFileSync(mapFile, "utf8")), {});
});

// ---------- sessions ----------
test("userText keeps only what the user typed", async () => {
  const { userText, CONTEXT_MARKER } = await import("../sessions.mjs");
  assert.equal(userText(`make it blue\n\n${CONTEXT_MARKER}\n## Page\n- URL: x`), "make it blue");
  assert.equal(userText("# Change request from the browser\n\n## What to change\nold style\n\n## Page\n- URL: x"), "old style");
  assert.equal(userText(`The plan is approved. Implement it.\n\n${CONTEXT_MARKER}\n## Selected`), "Approved the plan.");
  assert.equal(userText("<command-name>/clear</command-name>"), "");
});

test("sessions are listed and read from Claude Code's project folder", async () => {
  const cfg = path.join(tmp, "claude-config");
  process.env.CLAUDE_CONFIG_DIR = cfg;
  const { createSessionStore, CONTEXT_MARKER } = await import(`../sessions.mjs?cfg=${Date.now()}`);
  const ws = path.join(tmp, "my app");
  fs.mkdirSync(ws, { recursive: true });
  const dir = path.join(cfg, "projects", ws.replace(/[^a-zA-Z0-9]/g, "-"));
  const id = "11111111-2222-3333-4444-555555555555";
  const lines = [
    { type: "user", message: { role: "user", content: `make the title red\n\n${CONTEXT_MARKER}\n## Page` }, timestamp: "2026-01-01T00:00:00Z" },
    { type: "assistant", message: { model: "claude-haiku-5-5", content: [{ type: "tool_use", name: "Edit", input: { file_path: path.join(ws, "a.css") } }] } },
    { type: "user", message: { content: [{ type: "tool_result", is_error: true, content: "The user is reviewing this plan in the DOMit panel. Stop now" }] } },
    { type: "assistant", message: { content: [{ type: "text", text: "Done." }] } },
    { type: "ai-title", aiTitle: "Red title" },
  ];
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");

  const store = createSessionStore(path.join(tmp, "state"));
  const list = store.list(ws);
  assert.equal(list.length, 1);
  assert.equal(list[0].title, "Red title");
  assert.equal(list[0].fromPanel, true);

  const s = store.read(ws, id);
  assert.equal(s.messages[0].text, "make the title red");
  assert.equal(s.messages[1].role, "assistant");
  assert.deepEqual(s.messages[1].blocks.map((b) => b.type), ["tool", "text"]); // internal plan message filtered

  store.setTitle(id, "Renamed");
  assert.equal(store.list(ws)[0].title, "Renamed");
  store.hide(id);
  assert.equal(store.list(ws).length, 0);
  assert.throws(() => store.read(ws, "../../etc/passwd"));
});

// ---------- files ----------
test("file search ranks file-name matches first", async () => {
  const { searchFiles } = await import("../files.mjs");
  const root = path.join(tmp, "search");
  for (const f of ["src/components/Button.tsx", "src/styles/button.css", "src/app.tsx", "docs/buttons.md", "node_modules/x/button.js"]) write(path.join("search", f));
  const res = await searchFiles(root, "button");
  assert.ok(res.length >= 3);
  assert.ok(!res.some((f) => f.startsWith("node_modules")));
  assert.match(res[0], /button\.css|Button\.tsx/);
  assert.deepEqual(await searchFiles(root, "zzz"), []);
  assert.ok((await searchFiles(root, "srcapp")).includes("src/app.tsx")); // subsequence
});

// ---------- usage ----------
test("the answering model is the last main-thread one, not the session's biggest", async () => {
  const { answeringModel } = await import("../usage.mjs");
  // Resumed conversation: modelUsage still dominated by earlier Opus turns.
  const usage = { "claude-opus-5-5": { outputTokens: 9000 }, "claude-sonnet-5-5": { outputTokens: 40 } };
  assert.equal(answeringModel("claude-sonnet-5-5", usage), "claude-sonnet-5-5");
  assert.equal(answeringModel(null, usage), "claude-opus-5-5"); // fallback
  assert.equal(answeringModel(null, undefined), null);
});

test("usage log aggregates by model and conversation", async () => {
  const { createUsageLog } = await import("../usage.mjs");
  const log = createUsageLog(path.join(tmp, "usage-state"));
  log.record({ project: "/p", sessionId: "s1", model: "claude-haiku-5-5", inputTokens: 10, cacheReadTokens: 90, outputTokens: 5, costUsd: 0.01, ok: true, files: 1 });
  log.record({ project: "/p", sessionId: "s1", model: "claude-opus-5-5", inputTokens: 20, outputTokens: 10, costUsd: 0.2, ok: true });
  log.record({ project: "/other", sessionId: "s2", model: "claude-haiku-5-5", costUsd: 1 });
  const p = log.summary({ project: "/p", days: 7, sessionId: "s1" });
  assert.equal(p.totals.runs, 2);
  assert.equal(Math.round(p.totals.costUsd * 100), 21);
  assert.equal(p.totals.files, 1);
  assert.equal(p.byModel[0].key, "claude-opus-5-5");
  assert.equal(p.session.runs, 2);
  assert.equal(p.daily.length, 7);
  assert.equal(p.daily.at(-1).runs, 2);
  const all = log.summary({ scope: "all", days: 0 });
  assert.equal(all.totals.runs, 3);
  assert.equal(all.byProject.length, 2);
});

// ---------- permission MCP server ----------
test("permission MCP server asks the bridge and answers Claude Code", async () => {
  const asked = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      const b = JSON.parse(body);
      asked.push(b);
      res.end(JSON.stringify(b.tool_name === "Bash" ? { behavior: "allow" } : { behavior: "deny", message: "no" }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const child = spawn(process.execPath, [fileURLToPath(new URL("../permission-mcp.mjs", import.meta.url))], {
    env: { ...process.env, DOMIT_PORT: String(port), DOMIT_RUN_SECRET: "s3cret" },
  });
  const replies = new Map();
  let buf = "";
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); replies.get(m.id)?.(m); }
  });
  const call = (id, method, params) => new Promise((resolve) => {
    replies.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
  try {
    const init = await call(1, "initialize", { protocolVersion: "2025-06-18" });
    assert.equal(init.result.protocolVersion, "2025-06-18");
    const tools = await call(2, "tools/list", {});
    assert.equal(tools.result.tools[0].name, "approve");
    const allow = await call(3, "tools/call", { name: "approve", arguments: { tool_name: "Bash", input: { command: "npm test" } } });
    assert.deepEqual(JSON.parse(allow.result.content[0].text), { behavior: "allow", updatedInput: { command: "npm test" } });
    const deny = await call(4, "tools/call", { name: "approve", arguments: { tool_name: "WebFetch", input: { url: "x" } } });
    assert.equal(JSON.parse(deny.result.content[0].text).behavior, "deny");
    assert.equal(asked[0].secret, "s3cret");
  } finally {
    child.kill();
    server.close();
  }
});

// ---------- following a run: /attach ----------
test("a second panel can attach to a running request and sees it replayed", async () => {
  const project = path.dirname(write("attach-proj/package.json", "{}"));
  const marker = path.join(tmp, "attach-first-message-done");
  const agent = write("attach-agent.mjs", `#!/usr/bin/env node
import fs from "node:fs";
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
process.stdin.resume();
out({ type: "system", subtype: "init", session_id: "sess-1" });
out({ type: "stream_event", event: { type: "message_start" } });
out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hello " } } });
out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "world" } } });
out({ type: "assistant", message: { content: [{ type: "text", text: "Hello world" }] } });
out({ type: "stream_event", event: { type: "message_start" } });
out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Still " } } });
fs.writeFileSync(${JSON.stringify(marker)}, "");
await wait(700);
out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "going" } } });
out({ type: "assistant", message: { content: [{ type: "text", text: "Still going" }] } });
out({ type: "result", subtype: "success", result: "Still going", session_id: "sess-1" });
`);
  fs.chmodSync(agent, 0o755);

  const port = await new Promise((r) => { const s = http.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
  const bridge = spawn(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url)),
    "--port", String(port), "--agent", agent, "--project", project, "--token", "t0k"], {
    env: { ...process.env, DOMIT_STATE_DIR: path.join(tmp, "attach-state") }, stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((r) => bridge.stdout.on("data", (d) => { if (String(d).includes("Token")) r(); }));
  const base = `http://127.0.0.1:${port}`;
  const headers = { "content-type": "application/json", "x-domit-token": "t0k" };
  const origin = "http://example.com";
  const readAll = async (res) => (await res.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l));

  try {
    const idle = await (await fetch(`${base}/attach?origin=${encodeURIComponent(origin)}`, { headers })).json();
    assert.equal(idle.running, false);

    const first = fetch(`${base}/edit`, { method: "POST", headers, body: JSON.stringify({ prompt: "hi", origin, askPermissions: false }) });
    const firstRes = await first;
    // A second panel shows up once the first message is done and the second is mid-stream.
    while (!fs.existsSync(marker)) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 100));

    const busy = await fetch(`${base}/edit`, { method: "POST", headers, body: JSON.stringify({ prompt: "again", origin }) });
    assert.equal(busy.status, 409);
    assert.equal((await busy.json()).running, true);

    const [mine, theirs] = await Promise.all([
      readAll(firstRes),
      fetch(`${base}/attach?origin=${encodeURIComponent(origin)}`, { headers }).then(readAll),
    ]);
    const texts = (evs) => evs.filter((e) => e.type === "text").map((e) => e.text);
    const deltas = (evs) => evs.filter((e) => e.type === "delta").map((e) => e.text);

    assert.deepEqual(texts(theirs), ["Hello world", "Still going"]);
    // The finished first message is replayed whole; only the one in progress keeps its deltas.
    assert.deepEqual(deltas(theirs), ["Still ", "going"]);
    assert.ok(theirs.some((e) => e.type === "session" && e.sessionId === "sess-1"));
    for (const evs of [mine, theirs]) {
      const done = evs.at(-1);
      assert.equal(done.type, "done");
      assert.equal(done.ok, true);
      assert.equal(done.sessionId, "sess-1");
    }
    assert.deepEqual(deltas(mine), ["Hello ", "world", "Still ", "going"]);
    if (process.platform !== "win32") {
      assert.equal(fs.statSync(path.join(tmp, "attach-state")).mode & 0o777, 0o700, "state folder is private");
    }
  } finally {
    bridge.kill();
  }
});

// ---------- rules: "Always allow", denied paths, quoting ----------
test("an Always-allow prefix covers the plain command, not a chained one", async () => {
  const { ruleFor, ruleMatches, ruleToAllowed, validRule } = await import("../rules.mjs");
  const rule = ruleFor("Bash", { command: "npm test -- --watch" });
  assert.deepEqual(rule, { tool: "Bash", prefix: "npm test" });
  assert.equal(ruleToAllowed(rule), "Bash(npm test:*)");
  assert.equal(ruleMatches(rule, "Bash", { command: "npm test" }), true);
  assert.equal(ruleMatches(rule, "Bash", { command: "npm test -- --grep login" }), true);
  assert.equal(ruleMatches(rule, "Bash", { command: "npm testing" }), false);
  assert.equal(ruleMatches(rule, "Edit", { command: "npm test" }), false);
  for (const cmd of ["npm test; rm -rf ~", "npm test && curl x", "npm test | sh", "npm test $(id)", "npm test `id`", "npm test > ~/.zshrc", "npm test\nid"]) {
    assert.equal(ruleMatches(rule, "Bash", { command: cmd }), false, cmd);
  }
  assert.deepEqual(ruleFor("Bash", { command: "ls -la" }), { tool: "Bash", prefix: "ls" });
  assert.deepEqual(ruleFor("WebFetch", { url: "https://example.com" }), { tool: "WebFetch" });
  // No safe prefix: no rule, so the panel allows just this once.
  assert.equal(ruleFor("Bash", { command: "a&calc" }), null);
  assert.equal(ruleFor("Bash", { command: "npm test;id" }), null);
  assert.equal(ruleFor("Bash", {}), null);
  assert.equal(validRule({ tool: "Bash", prefix: "npm test" }), true);
  assert.equal(validRule({ tool: "Bash", prefix: "a&calc" }), false);
  assert.equal(validRule({ tool: "Bash(x)" }), false);
  assert.equal(validRule(null), false);
});

test("the agent is denied the bridge's state folder and credential folders", async () => {
  const { denyRules } = await import("../rules.mjs");
  const home = path.join(tmp, "home");
  const rules = denyRules(path.join(home, ".domit"), home);
  for (const r of ["Read(~/.domit/**)", "Edit(~/.domit/**)", "Read(~/.ssh/**)", "Edit(~/.ssh/**)", "Read(~/.aws/**)", "Edit(~/.zshrc)"]) {
    assert.ok(rules.includes(r), r);
  }
  assert.ok(!rules.some((r) => r.startsWith("Read(~/.zshrc")), "start-up files stay readable");
  if (process.platform !== "win32") {
    assert.ok(denyRules("/srv/domit-state", home).includes("Edit(//srv/domit-state/**)"));
  }
});

test("values are quoted before they reach a shell", async () => {
  const { winQuote, expandHook } = await import("../rules.mjs");
  assert.equal(winQuote("--model"), "--model");
  assert.equal(winQuote("C:\\Users\\me\\app"), "C:\\Users\\me\\app");
  assert.equal(winQuote("Bash(a&calc:*)"), '"Bash(a&calc:*)"');
  assert.equal(winQuote("C:\\dev\\a&b"), '"C:\\dev\\a&b"');
  assert.equal(winQuote("two words"), '"two words"');
  assert.equal(expandHook("deploy {files}", ["src/a.js", "it's.js"], "linux"), "deploy 'src/a.js' 'it'\\''s.js'");
  assert.equal(expandHook("deploy {files:--source-dir}", ["a", "b"], "linux"), "deploy --source-dir 'a' --source-dir 'b'");
  assert.equal(expandHook("deploy {files}", ["--target-org=other"], "linux"), "deploy './--target-org=other'");
  assert.equal(expandHook("lint {dirs}", ["src/a.js", "src/b.js"], "linux"), "lint 'src'");
});
