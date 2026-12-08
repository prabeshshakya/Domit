// Permissions view: the mode, and this project's Allow / Ask / Deny rules, the way
// Claude Code's /permissions shows them. Rules use Claude Code's syntax: a tool name
// (WebFetch) or a command prefix (Bash(npm test:*)).

import { state, on, emit, MODES, setMode } from "./state.js";
import { bridgeJson, post, has } from "./bridge.js";
import { $, h } from "./util.js";
import { pageKey } from "./page.js";

const LISTS = [
  { key: "allow", title: "Allow", hint: "Runs without asking, in every mode except Plan.", example: "Bash(npm test:*)" },
  { key: "ask", title: "Ask", hint: "Always asks first, even in Auto mode or when allowed above.", example: "Bash(git push:*)" },
  { key: "deny", title: "Deny", hint: "Never runs. Claude is told it's blocked.", example: "Bash(rm -rf:*)" },
];
const SUGGESTIONS = {
  allow: ["Bash(npm test:*)", "Bash(npm run lint:*)", "Bash(npx prettier:*)", "Bash(git status)", "Bash(git diff:*)", "WebFetch"],
  ask: ["Bash(git push:*)", "Bash(git commit:*)", "Bash(npm install:*)", "Edit"],
  deny: ["Bash(rm -rf:*)", "Bash(git push --force:*)", "Bash(sudo:*)", "Bash(curl:*)", "WebFetch"],
};

const els = {};
let data = null;
let busy = false;

export function initPermissions() {
  Object.assign(els, { body: $("permissions-body"), back: $("permissions-back"), title: $("permissions-project") });
  els.back.onclick = () => emit("view", "chat");
  on("mode", () => { if (state.view === "permissions") renderModes(); });
}

export async function refreshPermissions() {
  els.body.replaceChildren(h("p", { class: "view-note", text: "Loading…" }));
  els.title.textContent = "";
  if (!state.bridge) return showNote("The bridge isn't connected.");
  if (!has("rules")) return showNote("This bridge is too old for permission rules. Restart it from the latest DOMit.");
  if (!state.project?.ok) return showNote("Choose this page's project folder first; rules are kept per project.");
  try {
    data = await bridgeJson(`/permissions?origin=${encodeURIComponent(pageKey())}`);
    render();
  } catch (err) { showNote(String(err.message || err)); }
}

function showNote(text) {
  els.body.replaceChildren(modeSection(), h("p", { class: "view-note", text }));
}

function render() {
  els.title.textContent = data.projectName || data.project;
  els.title.title = data.project;
  els.body.replaceChildren(
    modeSection(),
    ...LISTS.map(listSection),
    builtInSection(),
  );
}

// ---------- mode ----------
function modeSection() {
  const wrap = h("section", { class: "perm-section", id: "perm-modes" });
  fillModes(wrap);
  return wrap;
}
function renderModes() {
  const wrap = $("perm-modes");
  if (wrap) fillModes(wrap);
}
function fillModes(wrap) {
  const radios = MODES.map((m) => h("label", { class: `mode-option${state.settings.mode === m.id ? " on" : ""}` },
    h("input", { type: "radio", name: "perm-mode", value: m.id, checked: state.settings.mode === m.id || undefined, onchange: () => setMode(m.id) }),
    h("span", {}, h("b", { text: m.title }), h("small", { text: m.hint }))));
  wrap.replaceChildren(
    h("h2", { text: "Mode" }),
    h("p", { class: "perm-hint", text: "Shift+Tab in the message box cycles through these." }),
    h("div", { class: "mode-options", role: "radiogroup", "aria-label": "Permission mode" }, ...radios));
}

// ---------- allow / ask / deny ----------
function listSection(list) {
  const rules = data[list.key] || [];
  const input = h("input", { type: "text", spellcheck: "false", autocomplete: "off", placeholder: list.example, "aria-label": `New ${list.title} rule` });
  const error = h("p", { class: "perm-error", role: "alert", hidden: true });
  const add = async (text) => {
    const t = String(text ?? input.value).trim();
    if (!t) return;
    const ok = await save({ ...lists(), [list.key]: [...rules, t] }, error);
    if (ok) input.value = "";
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
  const suggestions = SUGGESTIONS[list.key].filter((s) => !Object.values(lists()).flat().includes(s));

  return h("section", { class: `perm-section perm-${list.key}` },
    h("h2", {}, list.title, h("span", { class: "perm-count", text: rules.length ? String(rules.length) : "" })),
    h("p", { class: "perm-hint", text: list.hint }),
    rules.length
      ? h("ul", { class: "rule-list" }, ...rules.map((r) => h("li", {},
        h("code", { text: r }),
        h("button", { type: "button", class: "icon rule-remove", "aria-label": `Remove ${r}`, title: "Remove",
          onclick: () => save({ ...lists(), [list.key]: rules.filter((x) => x !== r) }, error) }, "×"))))
      : h("p", { class: "perm-empty", text: "No rules yet." }),
    h("div", { class: "rule-add" }, input, h("button", { type: "button", class: "secondary small", text: "Add", onclick: () => add() })),
    error,
    suggestions.length ? h("div", { class: "rule-suggest" }, h("span", { class: "muted", text: "Try:" }),
      ...suggestions.slice(0, 4).map((s) => h("button", { type: "button", class: "mini", text: s, onclick: () => add(s) }))) : null,
  );
}

function lists() { return { allow: data.allow || [], ask: data.ask || [], deny: data.deny || [] }; }

async function save(next, errorEl) {
  if (busy) return false;
  busy = true;
  errorEl.hidden = true;
  try {
    data = await post("/permissions", { origin: pageKey(), expectProject: data.project, ...next });
    render();
    return true;
  } catch (err) {
    errorEl.textContent = String(err.message || err);
    errorEl.hidden = false;
    return false;
  } finally { busy = false; }
}

// ---------- what DOMit sets up on its own ----------
function builtInSection() {
  const b = data.builtIn || {};
  return h("details", { class: "perm-section perm-builtin" },
    h("summary", { text: "Built in" }),
    h("p", { class: "perm-hint", text: "Always allowed (outside Ask and Plan mode, where edits ask or wait):" }),
    h("p", {}, ...(b.allow || []).map((t) => h("code", { class: "rule-chip", text: t }))),
    h("p", { class: "perm-hint", text: "Always denied, whatever a page or file asks for: DOMit's own settings, credentials and shell start-up files." }),
    h("ul", { class: "rule-list compact" }, ...(b.deny || []).map((t) => h("li", {}, h("code", { text: t })))),
    h("p", { class: "perm-hint", text: "Rules are saved per project in ~/.domit/permissions.json. “Always allow” on a prompt adds to Allow here." }));
}
