// Reads Claude Code's own conversation files, so the panel's History shows the
// same sessions as the terminal and VS Code (`claude --resume` works on all of them).
//
//   ~/.claude/projects/<cwd with every non-alphanumeric character as "-">/<session id>.jsonl
//
// Never writes or deletes Claude's files. Renames and hidden sessions live in
// ~/.domit/titles.json.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
const ID_RE = /^[\w-]{8,80}$/;
// Everything after this marker in a panel message is context the panel added
// (selection, page, attachments). History shows only what the user typed.
export const CONTEXT_MARKER = "<!-- domit-context -->";
const OLD_CONTEXT_MARKER = "<!-- visual-edit-context -->"; // conversations saved before the rename
const INTERNAL_RE = /reviewing this plan in the (?:DOMit|Visual Edit) panel|Plan first is on: don't change anything yet/;
const PLAN_APPROVED = "The plan is approved. Implement it.";

export function sessionDirs(workspace) {
  const dirs = new Set();
  for (const p of [workspace, safeRealpath(workspace)]) {
    if (p) dirs.add(path.join(CLAUDE_DIR, "projects", p.replace(/[^a-zA-Z0-9]/g, "-")));
  }
  return [...dirs].filter((d) => fs.existsSync(d));
}

export function createSessionStore(stateDir) {
  const titlesFile = path.join(stateDir, "titles.json");
  // No prototype, so an id like "constructor" is just a missing key.
  const readTitles = () => { try { return Object.assign(Object.create(null), JSON.parse(fs.readFileSync(titlesFile, "utf8"))); } catch { return Object.create(null); } };
  const writeTitles = (t) => { fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 }); fs.writeFileSync(titlesFile, JSON.stringify(t, null, 2) + "\n", { mode: 0o600 }); };

  function list(workspace, { limit = 200 } = {}) {
    const titles = readTitles();
    const files = [];
    for (const dir of sessionDirs(workspace)) {
      for (const f of safeReaddir(dir)) {
        if (!f.endsWith(".jsonl")) continue;
        const id = f.slice(0, -6);
        if (!ID_RE.test(id) || titles[id]?.hidden) continue;
        try {
          const st = fs.statSync(path.join(dir, f));
          if (st.size > 0) files.push({ id, file: path.join(dir, f), mtime: st.mtimeMs, size: st.size });
        } catch {}
      }
    }
    files.sort((a, b) => b.mtime - a.mtime);
    const out = [];
    for (const f of files.slice(0, limit)) {
      const meta = peek(f.file);
      if (!meta.firstPrompt && !meta.title) continue; // empty or tool-only sessions
      out.push({
        id: f.id,
        title: titles[f.id]?.title || meta.customTitle || meta.aiTitle || truncate(meta.firstPrompt, 80) || "Untitled",
        preview: truncate(meta.lastPrompt || meta.firstPrompt, 140),
        updatedAt: f.mtime,
        sizeBytes: f.size,
        fromPanel: meta.fromPanel,
        entrypoint: meta.entrypoint,
      });
    }
    return out;
  }

  function read(workspace, id, { maxMessages = 400 } = {}) {
    if (!ID_RE.test(id)) throw new Error("Not a session id.");
    const file = sessionDirs(workspace).map((d) => path.join(d, `${id}.jsonl`)).find((f) => fs.existsSync(f));
    if (!file) return null;
    const st = fs.statSync(file);
    // Very long sessions: read the tail only.
    const MAX = 24 * 1024 * 1024;
    const text = st.size > MAX ? readRange(file, st.size - MAX, MAX).replace(/^[^\n]*\n/, "") : fs.readFileSync(file, "utf8");
    const messages = [];
    let title = null;
    for (const line of text.split("\n")) {
      if (!line) continue;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      if (m.type === "custom-title" && m.customTitle) title = m.customTitle;
      if (m.type === "ai-title" && m.aiTitle && !title) title = m.aiTitle;
      if (m.isSidechain || m.isMeta) continue;
      if (m.type === "user") {
        const c = m.message?.content;
        const textPart = typeof c === "string" ? c : Array.isArray(c) ? c.filter((b) => b.type === "text").map((b) => b.text).join("\n") : "";
        if (Array.isArray(c) && c.some((b) => b.type === "tool_result")) {
          for (const b of c) {
            if (b.type !== "tool_result" || !b.is_error) continue;
            const err = toText(b.content);
            if (INTERNAL_RE.test(err)) continue; // our own plan-mode messages
            pushAssistant(messages, { type: "tool-error", text: err.slice(0, 400) });
          }
          continue;
        }
        const shown = userText(textPart);
        if (shown) messages.push({ role: "user", text: shown, at: m.timestamp });
      } else if (m.type === "assistant") {
        for (const b of m.message?.content ?? []) {
          if (b.type === "text" && b.text?.trim()) pushAssistant(messages, { type: "text", text: b.text });
          else if (b.type === "tool_use") pushAssistant(messages, { type: "tool", name: b.name, input: compactInput(b.input) });
        }
        const last = messages[messages.length - 1];
        if (last?.role === "assistant" && m.message?.model) last.model = m.message.model;
      }
    }
    const titles = readTitles();
    return {
      id,
      title: titles[id]?.title || title,
      truncated: st.size > MAX || messages.length > maxMessages,
      messages: messages.slice(-maxMessages),
    };
  }

  function setTitle(id, title) {
    if (!ID_RE.test(id)) throw new Error("Not a session id.");
    const t = readTitles();
    const clean = String(title ?? "").trim().slice(0, 120);
    t[id] = { ...(t[id] || {}), title: clean || undefined };
    writeTitles(t);
  }

  function hide(id, hidden = true) {
    if (!ID_RE.test(id)) throw new Error("Not a session id.");
    const t = readTitles();
    t[id] = { ...(t[id] || {}), hidden: hidden || undefined };
    writeTitles(t);
  }

  return { list, read, setTitle, hide };
}

// What the user typed, without the context the panel appended.
export function userText(s) {
  if (!s) return "";
  if (/^<(command-|local-command|system-reminder)/.test(s.trim())) return "";
  let t = s;
  for (const marker of [CONTEXT_MARKER, OLD_CONTEXT_MARKER]) {
    const i = t.indexOf(marker);
    if (i >= 0) t = t.slice(0, i);
  }
  if (t.trim() === PLAN_APPROVED) return "Approved the plan.";
  // Older prompts (from before DOMit had chat): "# Change request from the browser\n\n## What to change\n<request>\n\n## Page"
  const old = /## What to change\n([\s\S]*?)\n\n## /.exec(t);
  if (old) t = old[1];
  return t.trim();
}

// Head for the first prompt, tail for titles (Claude appends them as it goes).
function peek(file) {
  const out = { firstPrompt: "", lastPrompt: "", aiTitle: "", customTitle: "", fromPanel: false, entrypoint: "" };
  let size;
  try { size = fs.statSync(file).size; } catch { return out; }
  const head = readRange(file, 0, Math.min(size, 256 * 1024));
  for (const line of head.split("\n")) {
    if (!line.includes('"type":"user"') && !line.includes('"type": "user"')) continue;
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.type !== "user" || m.isMeta || m.isSidechain) continue;
    const c = m.message?.content;
    const raw = typeof c === "string" ? c : Array.isArray(c) ? c.filter((b) => b.type === "text").map((b) => b.text).join("\n") : "";
    const text = userText(raw);
    if (!text) continue;
    out.firstPrompt = text;
    out.fromPanel = raw.includes(CONTEXT_MARKER) || raw.includes(OLD_CONTEXT_MARKER) || raw.includes("# Change request from the browser");
    out.entrypoint = m.entrypoint || "";
    break;
  }
  const tail = size > 256 * 1024 ? readRange(file, size - 128 * 1024, 128 * 1024) : head;
  for (const line of tail.split("\n")) {
    if (!/"type":\s*"(ai-title|custom-title|last-prompt)"/.test(line)) continue;
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.type === "ai-title" && m.aiTitle) out.aiTitle = m.aiTitle;
    if (m.type === "custom-title" && m.customTitle) out.customTitle = m.customTitle;
    if (m.type === "last-prompt" && m.lastPrompt) out.lastPrompt = userText(m.lastPrompt);
  }
  return out;
}

function pushAssistant(messages, block) {
  let last = messages[messages.length - 1];
  if (last?.role !== "assistant") { last = { role: "assistant", blocks: [] }; messages.push(last); }
  last.blocks.push(block);
}

function compactInput(input = {}) {
  const out = {};
  for (const k of ["file_path", "path", "pattern", "glob", "command", "description", "plan", "url"]) {
    if (input[k] !== undefined) out[k] = String(input[k]).slice(0, k === "plan" ? 20000 : 300);
  }
  return out;
}

function toText(c) {
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((b) => (typeof b === "string" ? b : b.text ?? "")).join("\n");
  return JSON.stringify(c ?? "");
}

function readRange(file, start, length) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(length);
    const n = fs.readSync(fd, buf, 0, length, Math.max(0, start));
    return buf.subarray(0, n).toString("utf8");
  } finally { fs.closeSync(fd); }
}

function truncate(s, n) { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; }
function safeReaddir(d) { try { return fs.readdirSync(d); } catch { return []; } }
function safeRealpath(p) { try { return fs.realpathSync(p); } catch { return null; } }
