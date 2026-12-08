// The conversation thread: user bubbles, streaming assistant turns, tool activity,
// permission and plan cards, and transcripts loaded from history.

import { state } from "./state.js";
import { $, h, truncate } from "./util.js";
import { renderMarkdown } from "./markdown.js";

const els = {};
let stick = true; // follow new output unless the user scrolled up

// One pane per project, so each project keeps its own conversation (and any request
// still running in it) while the user looks at another tab. Key "" = no project.
const panes = new Map(); // key -> { el, thread: { project, sessionId }, lastRun, stick, scroll }
let pane = null;

export function initChat() {
  els.thread = $("thread");
  els.welcome = $("welcome");
  els.thread.addEventListener("scroll", () => {
    const t = els.thread;
    stick = t.scrollHeight - t.scrollTop - t.clientHeight < 60;
  });
  // state.thread and state.lastRun describe the pane on screen.
  Object.defineProperty(state, "thread", { get: () => pane.thread, set: (v) => { pane.thread = v; }, configurable: true });
  Object.defineProperty(state, "lastRun", { get: () => pane.lastRun, set: (v) => { pane.lastRun = v; }, configurable: true });
  showThread(null);
}

export function paneFor(project) {
  const key = project ?? "";
  let p = panes.get(key);
  if (!p) {
    p = { el: h("div", { class: "thread-pane", hidden: true }), thread: { project: project ?? null, sessionId: undefined }, lastRun: null, stick: true, scroll: 0 };
    els.thread.append(p.el);
    panes.set(key, p);
  }
  return p;
}

// Show the pane for this project. Returns it.
export function showThread(project) {
  const next = paneFor(project);
  if (next === pane) return next;
  if (pane) { pane.stick = stick; pane.scroll = els.thread.scrollTop; pane.el.hidden = true; }
  pane = next;
  pane.el.hidden = false;
  els.welcome.hidden = pane.el.childNodes.length > 0;
  stick = pane.stick;
  els.thread.scrollTop = stick ? els.thread.scrollHeight : pane.scroll;
  return pane;
}

export function clearThread() {
  if (!pane) return;
  pane.el.replaceChildren();
  els.welcome.hidden = false;
  stick = true;
}

function append(node, target = pane) {
  if (!target) return node;
  target.el.append(node);
  if (target === pane) { els.welcome.hidden = true; scrollToEnd(); }
  return node;
}

export function scrollToEnd(force) {
  if (!els.thread || !(stick || force)) return;
  els.thread.scrollTop = els.thread.scrollHeight;
}

// A system line in the thread (connection problems, confirmations, command output).
export function notice(kind, text, ...extra) {
  if (!pane) { console.log(`[${kind}]`, text); return null; }
  return append(h("div", { class: `notice ${kind || ""}`, role: kind === "bad" ? "alert" : undefined }, text, ...extra));
}

export function addUser({ text, items = [], attachments = [], mentions = [], plan = false, mode = "" }) {
  const bubble = h("div", { class: "msg user" });
  const meta = h("div", { class: "user-meta" });
  if (plan) meta.append(h("span", { class: "badge plan", text: "Plan first" }));
  else if (mode === "auto") meta.append(h("span", { class: "badge plan", text: "Auto" }));
  else if (mode === "ask") meta.append(h("span", { class: "badge plan", text: "Ask before edits" }));
  for (const it of items) {
    const d = it.desc;
    const label = it.kind === "text" ? `“${truncate(d.text, 30)}”` : truncate(d.label, 34);
    meta.append(h("span", { class: "sel-chip", title: it.selector }, h("b", { text: it.ref }), label));
  }
  for (const m of mentions) meta.append(h("span", { class: "file-chip", text: "@" + m, title: m }));
  for (const a of attachments) {
    meta.append(a.kind === "image"
      ? h("img", { class: "thumb", src: a.dataUrl, alt: a.name, title: a.name })
      : h("span", { class: "file-chip", text: "📄 " + a.name, title: a.name }));
  }
  if (meta.childNodes.length) bubble.append(meta);
  bubble.append(h("div", { class: "user-text", text }));
  return append(bubble);
}

const VERBS = {
  Read: ["Read", "file", "files"], Edit: ["Edited", "file", "files"], MultiEdit: ["Edited", "file", "files"],
  Write: ["Wrote", "file", "files"], Grep: ["Searched", "time", "times"], Glob: ["Listed files", "time", "times"],
  Bash: ["Ran", "command", "commands"], WebFetch: ["Fetched", "page", "pages"], WebSearch: ["Searched the web", "time", "times"],
  Task: ["Ran", "agent", "agents"], Agent: ["Ran", "agent", "agents"], TodoWrite: ["Updated the to-do list", "time", "times"],
  NotebookEdit: ["Edited", "notebook", "notebooks"], ToolSearch: ["Loaded", "tool", "tools"],
  Skill: ["Used", "skill", "skills"], ExitPlanMode: ["Presented", "plan", "plans"],
};

export class Turn {
  constructor({ live = true, pane: target = pane } = {}) {
    this.el = h("div", { class: "msg assistant" });
    this.body = h("div", { class: "turn-body" });
    this.statusEl = h("div", { class: "status", hidden: true }, h("span", { class: "spinner", "aria-hidden": "true" }), h("span", { class: "status-text" }));
    this.el.append(this.body, this.statusEl);
    this.block = null;
    this.group = null;
    this.groups = [];
    this.sawDelta = false;
    this.toolRows = new Map();
    this.live = live;
    append(this.el, target);
  }

  setStatus(text) {
    this.statusEl.hidden = !text;
    if (text) this.statusEl.querySelector(".status-text").textContent = text;
  }

  // Streaming text from the model.
  delta(t) {
    this.sawDelta = true;
    if (!this.block) this.openBlock();
    this.block.raw += t;
    this.schedule();
  }
  // A complete text block (used when no deltas arrived, and for history).
  text(t) {
    if (this.sawDelta && this.live) return;
    this.openBlock();
    this.block.raw = t;
    renderMarkdown(this.block.el, t);
    this.block = null;
    scrollToEnd();
  }
  // A new model message started: the next text is a new block.
  breakBlock() {
    if (!this.block) return;
    renderMarkdown(this.block.el, this.block.raw);
    this.block = null;
  }
  openBlock() {
    this.group = null;
    const el = h("div", { class: "md" });
    this.body.append(el);
    this.block = { el, raw: "" };
  }
  schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = null;
      if (this.block) renderMarkdown(this.block.el, this.block.raw);
      scrollToEnd();
    });
  }

  tool(name, detail, id) {
    this.breakBlock();
    if (!this.group) {
      const g = { el: h("details", { class: "tools", open: this.live }), summary: h("summary"), list: h("ul"), counts: new Map(), n: 0 };
      g.el.append(g.summary, g.list);
      this.body.append(g.el);
      this.group = g;
      this.groups.push(g);
    }
    const g = this.group;
    const short = name.startsWith("mcp__") ? name.split("__").slice(1).join(" ") : name;
    const row = h("li", { class: "tool-row" }, h("span", { class: "tool-name", text: short }), detail ? h("code", { text: detail, title: detail }) : null);
    g.list.append(row);
    if (id) this.toolRows.set(id, row);
    g.n++;
    g.counts.set(name, (g.counts.get(name) || 0) + 1);
    this.updateGroup(g);
    scrollToEnd();
  }
  updateGroup(g) {
    const parts = [];
    for (const [name, n] of g.counts) {
      const v = VERBS[name];
      parts.push(v ? `${v[0]} ${n} ${n === 1 ? v[1] : v[2]}` : `${name} ×${n}`);
    }
    g.summary.textContent = parts.join(" · ");
  }
  toolError(id, text) {
    const row = id && this.toolRows.get(id);
    if (row) {
      row.classList.add("failed");
      row.append(h("div", { class: "tool-err", text: truncate(text, 300) }));
    } else {
      this.line("warn", truncate(text, 300));
    }
  }

  line(kind, text) {
    this.breakBlock();
    this.group = null;
    const el = h("div", { class: `line ${kind || ""}`, text });
    this.body.append(el);
    scrollToEnd();
    return el;
  }
  // Output of an after-edit command (deploys and so on).
  hook(text) {
    if (!this.hookEl) {
      this.breakBlock();
      this.group = null;
      this.hookEl = h("pre", { class: "hook" });
      this.body.append(this.hookEl);
    }
    this.hookEl.textContent += text + "\n";
    this.hookEl.scrollTop = this.hookEl.scrollHeight;
    scrollToEnd();
  }
  hookEnd() { this.hookEl = null; }

  permission(ev, decide) {
    this.breakBlock();
    this.group = null;
    const buttons = h("div", { class: "card-actions" });
    const card = h("div", { class: "card permission", role: "group", "aria-label": `Permission for ${ev.tool}` },
      h("div", { class: "card-title" }, h("b", { text: ev.tool === "Bash" ? "Run a command?" : /^(Edit|MultiEdit|Write|NotebookEdit)$/.test(ev.tool) ? "Edit this file?" : `Use ${ev.tool}?` })),
      ev.detail ? h("pre", { class: "card-detail", text: ev.detail }) : null,
      buttons);
    const btn = (label, cls, decision) => h("button", { type: "button", class: cls, text: label, onclick: async () => {
      for (const b of buttons.querySelectorAll("button")) b.disabled = true;
      const ok = await decide(decision);
      if (!ok) for (const b of buttons.querySelectorAll("button")) b.disabled = false;
    } });
    const always = ev.tool === "Bash" && ev.detail ? `Always allow ${commandPrefix(ev.detail)}` : `Always allow ${ev.tool}`;
    const alwaysBtn = btn(always, "secondary small", "always");
    alwaysBtn.title = "Saved as a rule for this project. Change it under /permissions.";
    buttons.append(...[btn("Allow", "primary small", "allow"), ev.always === false ? null : alwaysBtn, btn("Deny", "secondary small", "deny")].filter(Boolean));
    this.permCards ??= new Map();
    this.permCards.set(ev.id, card);
    this.body.append(card);
    this.setStatus("Waiting for your answer");
    scrollToEnd(true);
    card.querySelector("button")?.focus();
  }
  permissionClosed(ev) {
    const card = this.permCards?.get(ev.id);
    if (!card) return;
    card.classList.add("answered");
    card.querySelector(".card-actions").replaceChildren(h("span", { class: ev.decision === "allow" ? "ok" : "muted", text: ev.decision === "allow" ? "Allowed" : "Denied" }));
    this.setStatus("Working");
  }

  plan(text, handlers) {
    this.breakBlock();
    this.group = null;
    const md = h("div", { class: "md" });
    renderMarkdown(md, text);
    const card = h("div", { class: "card plan" }, h("div", { class: "card-title" }, h("b", { text: "Proposed plan" })), md);
    if (handlers) {
      const feedback = h("textarea", { class: "plan-feedback", rows: 2, placeholder: "What should change in the plan?", hidden: true });
      const actions = h("div", { class: "card-actions" },
        h("button", { type: "button", class: "primary small", text: "Approve & run", onclick: () => { lock(); handlers.approve(); } }),
        h("button", { type: "button", class: "secondary small", text: "Keep planning", onclick: (e) => {
          if (feedback.hidden) { feedback.hidden = false; feedback.focus(); e.target.textContent = "Send feedback"; return; }
          if (!feedback.value.trim()) return feedback.focus();
          lock();
          handlers.revise(feedback.value.trim());
        } }));
      const lock = () => { for (const b of actions.querySelectorAll("button")) b.disabled = true; feedback.disabled = true; };
      card.append(feedback, actions);
    }
    this.body.append(card);
    scrollToEnd(true);
  }

  append(node) {
    this.breakBlock();
    this.group = null;
    this.body.append(node);
    scrollToEnd();
    return node;
  }

  finish() {
    this.breakBlock();
    this.setStatus(null);
    for (const g of this.groups) g.el.open = false;
    if (!this.body.childNodes.length) this.el.remove();
  }
}

function commandPrefix(cmd) {
  const w = cmd.trim().split(/\s+/);
  return w[1] && !w[1].startsWith("-") ? `${w[0]} ${w[1]}` : w[0];
}

// A conversation loaded from Claude Code's session file.
export function renderTranscript(session) {
  clearThread();
  if (session.truncated) notice("", "Showing the most recent part of this conversation.");
  const ws = state.project?.workspace;
  const rel = (p) => (ws && String(p).startsWith(ws + "/") ? String(p).slice(ws.length + 1) : p);
  for (const m of session.messages) {
    if (m.role === "user") { addUser({ text: m.text }); continue; }
    const t = new Turn({ live: false });
    for (const b of m.blocks) {
      if (b.type === "text") t.text(b.text);
      else if (b.type === "tool" && b.name === "ExitPlanMode") t.plan(b.input?.plan ?? "");
      else if (b.type === "tool") t.tool(b.name, rel(b.input?.file_path ?? b.input?.path ?? b.input?.command ?? b.input?.pattern ?? b.input?.url ?? b.input?.description ?? ""));
      else if (b.type === "tool-error") t.toolError(null, b.text);
    }
    t.finish();
  }
  scrollToEnd(true);
}
