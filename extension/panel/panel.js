// DOMit side panel: boot, header, settings and view switching.
// Each area lives in its own module:
//   project.js   bridge connection, which repo this page belongs to, folder picker
//   page.js      the tab, the picker, the selection, screenshots, reloads
//   composer.js  the message box, attachments, / commands and @ files
//   run.js       sending messages, streaming replies, undo/revert, conversations
//   chat.js      the thread;  diff.js  changed files;  history.js / usage.js  other tabs

import { state, loadSettings, persist, on, emit } from "./state.js";
import { $ } from "./util.js";
import { initProject, checkBridge, openProjectForm } from "./project.js";
import { initPage, attachToActiveTab } from "./page.js";
import { initModels } from "./models.js";
import { initChat } from "./chat.js";
import { initComposer } from "./composer.js";
import { initHistory, refreshHistory } from "./history.js";
import { initUsage, refreshUsage } from "./usage.js";
import { initPermissions, refreshPermissions } from "./permissions.js";
import { newChat, syncThread } from "./run.js";

const els = {};

init();

async function init() {
  await loadSettings();
  Object.assign(els, {
    openSettings: $("open-settings"), settings: $("settings"), save: $("save-settings"),
    bridgeUrl: $("bridge-url"), token: $("bridge-token"), reload: $("opt-reload"), ask: $("opt-ask"),
    budget: $("opt-budget"), mcp: $("opt-mcp"), newChat: $("new-chat"), openPermissions: $("open-permissions"),
    tabs: { chat: $("tab-chat"), history: $("tab-history"), usage: $("tab-usage") },
    views: { chat: $("view-chat"), history: $("view-history"), usage: $("view-usage"), permissions: $("view-permissions") },
  });

  initChat();
  initModels();
  initProject();
  initPage();
  initComposer();
  initHistory();
  initUsage();
  initPermissions();
  wire();
  fillSettings();
  if (!state.settings.token) toggleSettings(true);
  if (!/Mac/i.test(navigator.platform)) {
    document.querySelectorAll("[title]").forEach((el) => { el.title = el.title.replace("⌥⇧E", "Alt+Shift+E"); });
  }

  await checkBridge();
  await attachToActiveTab();
  setInterval(() => { if (!state.runs.size) checkBridge(); }, 15000);
}

function wire() {
  els.openSettings.onclick = () => toggleSettings();
  els.newChat.onclick = () => { switchView("chat"); newChat(); };
  els.openPermissions.onclick = () => { toggleSettings(false); switchView("permissions"); };
  els.save.onclick = async () => {
    const s = state.settings;
    s.bridgeUrl = els.bridgeUrl.value.trim().replace(/\/+$/, "") || "http://127.0.0.1:7777";
    s.token = els.token.value.trim();
    s.reload = els.reload.checked;
    s.askPermissions = els.ask.checked;
    s.budget = els.budget.value;
    s.mcp = els.mcp.checked;
    await persist();
    if (await checkBridge()) toggleSettings(false);
  };
  for (const [name, tab] of Object.entries(els.tabs)) tab.onclick = () => switchView(name);
  document.querySelector(".tabs").addEventListener("keydown", (e) => {
    const names = Object.keys(els.tabs);
    const i = Math.max(0, names.indexOf(state.view));
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const next = names[(i + (e.key === "ArrowRight" ? 1 : -1) + names.length) % names.length];
      switchView(next);
      els.tabs[next].focus();
    }
  });

  on("view", switchView);
  on("project", () => {
    syncThread();
    if (state.view === "history") refreshHistory(true);
    if (state.view === "usage") refreshUsage();
    if (state.view === "permissions") refreshPermissions();
  });
  on("page-changed", () => openProjectForm(false));
}

function fillSettings() {
  const s = state.settings;
  els.bridgeUrl.value = s.bridgeUrl;
  els.token.value = s.token;
  els.reload.checked = s.reload;
  els.ask.checked = s.askPermissions;
  els.budget.value = s.budget;
  els.mcp.checked = s.mcp;
}

function toggleSettings(force) {
  const show = force ?? els.settings.hidden;
  els.settings.hidden = !show;
  els.openSettings.setAttribute("aria-expanded", String(show));
  if (show) (state.settings.token ? els.bridgeUrl : els.token).focus();
}

function switchView(name) {
  if (!els.views[name]) return;
  state.view = name;
  for (const [n, v] of Object.entries(els.views)) {
    v.hidden = n !== name;
    if (!els.tabs[n]) continue; // Permissions has no tab
    els.tabs[n].setAttribute("aria-selected", String(n === name));
    els.tabs[n].tabIndex = n === name ? 0 : -1;
  }
  if (name === "permissions") refreshPermissions();
  if (name === "history") refreshHistory(true);
  if (name === "usage") refreshUsage();
  if (name === "chat") emit("focus-composer");
}
