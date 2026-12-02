// History tab: Claude Code's conversations for this project (from the panel,
// the terminal or VS Code). Search, rename, remove from the list, open.

import { state, emit, currentSession } from "./state.js";
import { bridgeJson, post, has } from "./bridge.js";
import { $, h, relativeTime } from "./util.js";
import { pageKey } from "./page.js";
import { loadSession } from "./run.js";

const els = {};
let sessions = [];
let loadedFor = null;

export function initHistory() {
  Object.assign(els, { search: $("history-search"), list: $("history-list"), note: $("history-note") });
  els.search.addEventListener("input", render);
}

export async function refreshHistory(force = false) {
  if (!state.project?.ok) {
    sessions = [];
    els.note.textContent = state.bridge ? "Open a page whose project the bridge knows to see its conversations." : "Connect the bridge to see conversations.";
    loadedFor = null;
    return render();
  }
  if (!has("sessions")) { els.note.textContent = "Update the bridge to see conversation history."; return render(); }
  if (!force && loadedFor === state.project.project) return render();
  els.note.textContent = "Loading…";
  try {
    const r = await bridgeJson(`/sessions?origin=${encodeURIComponent(pageKey())}`);
    sessions = r.sessions;
    loadedFor = state.project.project;
    els.note.textContent = sessions.length ? `Conversations in ${r.workspace}, including ones from the terminal and ${state.project?.editor === "cursor" ? "Cursor" : "VS Code"}.` : `No conversations in ${r.workspace} yet.`;
  } catch (err) {
    sessions = [];
    els.note.textContent = String(err.message || err);
  }
  render();
}

function render() {
  const q = els.search.value.trim().toLowerCase();
  const list = q ? sessions.filter((s) => `${s.title} ${s.preview}`.toLowerCase().includes(q)) : sessions;
  const current = currentSession();
  const groups = new Map();
  const startToday = new Date().setHours(0, 0, 0, 0);
  for (const s of list) {
    const g = s.updatedAt >= startToday ? "Today" : s.updatedAt >= startToday - 6 * 864e5 ? "Previous 7 days" : s.updatedAt >= startToday - 29 * 864e5 ? "Previous 30 days" : "Older";
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(s);
  }
  els.list.replaceChildren(...[...groups].map(([name, items]) => h("section", { class: "hgroup" },
    h("h2", { text: name }),
    h("ul", {}, ...items.map((s) => row(s, s.id === current))))));
  if (q && !list.length) els.list.replaceChildren(h("p", { class: "muted pad", text: "No matches." }));
}

function row(s, isCurrent) {
  const title = h("span", { class: "h-title", text: s.title });
  const li = h("li", { class: "h-row" + (isCurrent ? " current" : "") });
  const open = h("button", { type: "button", class: "h-open", title: s.preview || s.title, onclick: async () => {
    if (await loadSession(s.id)) emit("view", "chat");
  } }, title,
    h("span", { class: "h-meta" },
      relativeTime(s.updatedAt),
      s.entrypoint && !s.fromPanel ? ` · ${s.entrypoint.replace(/^claude-/, "").replace("vscode", "VS Code").replace("desktop", "desktop app")}` : "",
      isCurrent ? " · current" : ""),
    s.preview && s.preview !== s.title ? h("span", { class: "h-preview", text: s.preview }) : null);

  const rename = h("button", { type: "button", class: "icon small", title: "Rename", "aria-label": `Rename ${s.title}`, text: "✎", onclick: () => {
    const input = h("input", { class: "h-rename", value: s.title, "aria-label": "New title" });
    const save = async () => {
      const v = input.value.trim();
      if (v && v !== s.title) {
        try { await post(`/sessions/${encodeURIComponent(s.id)}/title?origin=${encodeURIComponent(pageKey())}`, { title: v }); s.title = v; } catch {}
      }
      render();
    };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); if (e.key === "Escape") render(); });
    input.addEventListener("blur", save);
    open.replaceWith(input);
    input.focus();
    input.select();
  } });
  const remove = h("button", { type: "button", class: "icon small", title: "Remove from this list (the conversation file is kept)", "aria-label": `Remove ${s.title}`, text: "×", onclick: async () => {
    try {
      await post(`/sessions/${encodeURIComponent(s.id)}/hide?origin=${encodeURIComponent(pageKey())}`, { hidden: true });
      sessions = sessions.filter((x) => x !== s);
      render();
    } catch {}
  } });
  li.append(open, h("span", { class: "h-actions" }, rename, remove));
  return li;
}
