// Bridge connection and "which repo is this page?" — detection, or the user picks a folder.

import { state, emit, isRunning } from "./state.js";
import { bridgeFetch, bridgeJson, post, has } from "./bridge.js";
import { $, h, escapeHtml } from "./util.js";
import { loadCatalog } from "./models.js";
import { pageKey, pageLabel, isFilePage } from "./page.js";
import { notice } from "./chat.js";
import { isLiveSite, liveHost, quip } from "./quips.js";

const els = {};
let formByUser = false; // the user opened "Wrong folder?" (vs. opened because nothing was found)
export function initProject() {
  Object.assign(els, {
    conn: $("conn"), connLabel: $("conn-label"), connDetail: $("conn-detail"),
    project: $("project"), path: $("project-path-label"), detail: $("project-detail"), change: $("change-project"),
    form: $("project-form"), input: $("project-input"), host: $("project-host"), reset: $("reset-project"),
    cancel: $("cancel-project"), choose: $("choose-folder"), recent: $("recent-folders"),
  });
  els.conn.onclick = () => checkBridge();
  els.change.onclick = () => { formByUser = true; openProjectForm(true); };
  els.cancel.onclick = () => openProjectForm(false);
  els.reset.onclick = () => setProjectFolder(null);
  els.choose.onclick = chooseFolder;
  els.form.onsubmit = (e) => { e.preventDefault(); setProjectFolder(els.input.value); };
}

export async function checkBridge() {
  try {
    const body = await bridgeJson("/health");
    state.bridge = body;
    els.connDetail.hidden = true;
    loadCatalog();
  } catch (err) {
    state.bridge = null;
    state.project = null;
    const msg = String(err.message || err);
    els.connDetail.innerHTML = /Failed to fetch|NetworkError/.test(msg)
      ? `Start the bridge: <code>node path/to/bridge/server.mjs</code>`
      : escapeHtml(msg);
    els.connDetail.hidden = false;
    setConn("bad", "Bridge not connected");
    renderProject();
    return false;
  }
  await resolveProject();
  return true;
}

let resolving = 0;
export async function resolveProject() {
  const key = pageKey();
  const before = state.project?.project;
  if (!state.bridge || !key) { state.project = null; renderProject(); if (before) emit("project"); return; }
  const n = ++resolving;
  let result = null;
  try {
    const res = await bridgeFetch(`/resolve?origin=${encodeURIComponent(key)}`);
    result = await res.json();
  } catch {}
  if (n !== resolving) return; // a newer lookup is under way
  state.project = result;
  renderProject();
  if (state.project?.project !== before) emit("project");
}

export function setConn(st, label) {
  els.conn.dataset.state = st;
  els.connLabel.textContent = label;
}

export function renderProject() {
  const key = pageKey();
  const p = state.project;
  els.project.hidden = !state.bridge || !key;
  emit("buttons");
  if (!state.bridge) return;
  if (!key) { setConn("idle", "Bridge connected"); return; }
  const live = isLiveSite();
  if (p?.ok && !live) {
    if (isRunning(p.project)) setConn("busy", `${p.projectName}, working`);
    else setConn(p.busy ? "busy" : "ok", p.projectName);
    els.conn.title = p.project;
    els.path.textContent = displayPath(p.project);
    els.path.title = p.project;
    const how = {
      detected: p.detail + ".",
      localdev: p.detail + ". Saved changes hot-reload into the org page.",
      config: p.detail + "." + (p.afterEdit ? " Runs a command after each edit." : ""),
      file: p.detail + ". The page reloads after each edit.",
      default: "Couldn't detect this page's project, so the bridge's default is used.",
    }[p.via] || "";
    els.detail.textContent = how + (p.undo ? "" : " Undo is off because this folder isn't a git repository.");
    els.detail.classList.toggle("caution", p.via === "default");
    els.change.textContent = p.via === "config" ? "Change" : "Wrong folder?";
    if (!formByUser) openProjectForm(false);
    else if (!els.form.hidden) openProjectForm(true, false);
  } else {
    setConn("bad", `No project for ${p?.host ?? pageLabel()}`);
    els.path.textContent = "";
    const reason = p?.reason ?? "The bridge couldn't work out which folder serves this page.";
    els.detail.textContent = live
      ? `${quip(p?.host ?? liveHost())} If you do have its code locally, choose the folder below.`
      : reason;
    els.detail.classList.add("caution");
    openProjectForm(true, false);
  }
}

export function openProjectForm(show, focus = true) {
  if (!show) formByUser = false;
  els.form.hidden = !show;
  els.change.hidden = show;
  if (!show) return;
  els.host.textContent = isFilePage() ? pageLabel() : (state.project?.host ?? pageLabel());
  els.reset.hidden = state.project?.via !== "config";
  els.cancel.hidden = !state.project?.ok || isLiveSite();
  els.choose.hidden = !has("pick-folder");
  loadRecent();
  if (focus) (has("pick-folder") ? els.choose : els.input).focus();
}

// Long paths: keep the end, which is the part that tells projects apart.
function displayPath(p) {
  const parts = String(p).split(/[\\/]/).filter(Boolean);
  return p.length > 42 && parts.length > 2 ? `…/${parts.slice(-2).join("/")}` : p;
}

async function loadRecent() {
  if (!has("pick-folder")) { els.recent.replaceChildren(); return; }
  try {
    const { projects } = await bridgeJson("/recent-projects");
    const current = state.project?.project;
    els.recent.replaceChildren(...projects.filter((p) => p !== current).slice(0, 5).map((p) =>
      h("li", {}, h("button", { type: "button", class: "recent-item", title: p, onclick: () => setProjectFolder(p) },
        h("b", { text: p.split(/[\\/]/).pop() }), h("span", { text: p })))));
  } catch { els.recent.replaceChildren(); }
}

async function chooseFolder() {
  els.choose.disabled = true;
  const label = els.choose.querySelector("span");
  label.textContent = "Waiting for the folder dialog…";
  try {
    const r = await post("/pick-folder", { origin: pageKey(), host: pageLabel(), start: state.project?.project });
    if (r.cancelled || !r.path) return;
    await setProjectFolder(r.path);
  } catch (err) {
    notice("bad", String(err.message || err));
    els.form.querySelector("details.paste").open = true;
    els.input.focus();
  } finally {
    els.choose.disabled = false;
    label.textContent = "Choose folder…";
  }
}

export async function setProjectFolder(dir) {
  const key = pageKey();
  if (!key) return;
  const folder = dir === null ? null : String(dir).trim().replace(/^["']|["']$/g, "");
  if (dir !== null && !folder) return els.input.focus();
  try {
    const before = state.project?.project;
    state.project = await post("/map", { origin: key, project: folder });
    els.input.value = "";
    openProjectForm(false);
    renderProject();
    if (state.project?.project !== before) emit("project");
    notice("ok", folder ? `${pageLabel()} now edits ${state.project.project}` : `${pageLabel()} is back to automatic detection`);
  } catch (err) {
    notice("bad", String(err.message || err));
  }
}
