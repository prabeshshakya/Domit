// The browser tab: attaching the picker, the selection list, screenshots, reloads.

import { state, emit } from "./state.js";
import { $, h, truncate, shortPath, blobToDataUrl } from "./util.js";
import { resolveProject } from "./project.js";
import { notice } from "./chat.js";
import { quip } from "./quips.js";

const els = {};
export function initPage() {
  Object.assign(els, {
    unavailable: $("unavailable"), unavailableText: $("unavailable-text"), enableSite: $("enable-site"),
    pickRow: $("pick-row"), pick: $("pick"), pickLabel: $("pick-label"),
    modeElement: $("mode-element"), modeText: $("mode-text"),
    items: $("items"), selCount: $("sel-count"), clear: $("clear"),
  });
  els.pick.onclick = () => sendToPage({ type: "domit:toggle" });
  els.modeElement.onclick = () => sendToPage({ type: "domit:set-text-mode", on: false });
  els.modeText.onclick = () => sendToPage({ type: "domit:set-text-mode", on: true });
  els.clear.onclick = () => sendToPage({ type: "domit:clear" });
  els.enableSite.onclick = enableOnSite;

  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (msg?.type === "domit:selection" && sender.tab?.id === state.tab?.id) applyState(msg);
  });
  chrome.tabs.onActivated.addListener(() => attachToActiveTab());
  chrome.tabs.onUpdated.addListener((id, info) => {
    if (id === state.tab?.id && info.status === "complete") attachToActiveTab();
  });
  chrome.windows.onFocusChanged.addListener(() => attachToActiveTab());
}

// What identifies the page to the bridge: the origin for web pages, the file's URL for file:// pages.
export function pageKey(url = state.tab?.url) {
  try {
    const u = new URL(url);
    if (/^https?:$/.test(u.protocol)) return u.origin;
    if (u.protocol === "file:") return `file://${u.host}${u.pathname}`;
  } catch {}
  return null;
}
export const isFilePage = (url = state.tab?.url) => /^file:/i.test(url || "");
export function pageLabel() {
  const key = pageKey();
  if (!key) return "this page";
  if (isFilePage()) return decodeURIComponent(key.split("/").pop() || "this file");
  return new URL(key).host;
}

export async function attachToActiveTab() {
  const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!t) return;
  const changed = pageKey(t.url) !== pageKey();
  state.tab = t;
  if (changed) emit("page-changed");
  resolveProject();

  let reply = await sendToPage({ type: "domit:ping" });
  if (!reply && /^https?:/.test(t.url || "")) {
    // We may already have permission for this site from an earlier visit.
    const origin = new URL(t.url).origin + "/*";
    if (await chrome.permissions.contains({ origins: [origin] }).catch(() => false)) {
      await inject();
      reply = await sendToPage({ type: "domit:ping" });
    }
  }
  let fileAccess = true;
  if (!reply && isFilePage(t.url)) {
    fileAccess = await chrome.extension.isAllowedFileSchemeAccess().catch(() => false);
    if (fileAccess) { await inject(); reply = await sendToPage({ type: "domit:ping" }); }
  }

  state.connected = !!reply;
  els.unavailable.hidden = state.connected;
  els.pickRow.hidden = !state.connected;
  if (!state.connected) {
    const web = /^https?:/.test(t.url || "");
    if (isFilePage(t.url) && !fileAccess) {
      els.unavailableText.textContent = "To pick on HTML files opened from disk, turn on “Allow access to file URLs” for DOMit, then reload this tab.";
      els.enableSite.textContent = "Open extension settings";
      els.enableSite.hidden = false;
    } else if (isFilePage(t.url)) {
      els.unavailableText.textContent = "Reload this tab to start picking.";
      els.enableSite.textContent = "Reload tab";
      els.enableSite.hidden = false;
    } else {
      els.unavailableText.textContent = web
        ? `${quip(new URL(t.url).host)} ` + "DOMit runs on localhost, 127.0.0.1, *.localhost, *.test and HTML files automatically. Allow it here to pick on this site too."
        : "Open your app, or an HTML file, in this tab to start picking. You can still chat about the project.";
      els.enableSite.textContent = "Allow on this site";
      els.enableSite.hidden = !web;
    }
    applyState({ items: [], active: false });
  } else {
    applyState(reply);
    await restoreAfterReload();
  }
}

async function enableOnSite() {
  const t = state.tab;
  if (!t?.url) return;
  if (isFilePage(t.url)) {
    const allowed = await chrome.extension.isAllowedFileSchemeAccess().catch(() => false);
    if (!allowed) { chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` }); return; }
    await chrome.tabs.reload(t.id);
    return;
  }
  const origin = new URL(t.url).origin + "/*";
  const ok = await chrome.permissions.request({ origins: [origin] }).catch(() => false);
  if (!ok) return;
  await inject();
  attachToActiveTab();
}

async function inject() {
  try {
    await chrome.scripting.executeScript({ target: { tabId: state.tab.id }, files: ["content/probe.js"], world: "MAIN" });
    await chrome.scripting.executeScript({ target: { tabId: state.tab.id }, files: ["content/picker.js"] });
  } catch (err) {
    console.warn("Inject failed", err);
  }
}

export async function sendToPage(msg) {
  if (!state.tab?.id) return null;
  try { return await chrome.tabs.sendMessage(state.tab.id, msg); } catch { return null; }
}

export async function refreshSelection() {
  const fresh = await sendToPage({ type: "domit:refresh" });
  if (fresh?.items) state.items = fresh.items;
  return fresh?.page || { url: state.tab?.url, title: state.tab?.title };
}

function applyState(s) {
  state.items = s.items || [];
  const active = !!s.active;
  els.pick.setAttribute("aria-pressed", String(active));
  els.pickLabel.textContent = active ? "Picking… Esc to stop" : "Pick";
  if (s.textMode !== undefined) {
    els.modeElement.setAttribute("aria-pressed", String(!s.textMode));
    els.modeText.setAttribute("aria-pressed", String(!!s.textMode));
  }
  renderItems();
}

function renderItems() {
  const items = state.items;
  els.items.replaceChildren(...items.map(renderItem));
  els.items.hidden = !items.length;
  els.clear.hidden = !items.length;
  els.selCount.textContent = items.length ? `${items.length} selected` : state.connected ? "Click anything on the page" : "";
  emit("items");
}

function renderItem(item) {
  const d = item.desc;
  const label = item.kind === "text" ? `“${truncate(d.text, 48)}” in ${d.container.label}` : d.label;
  const hints = item.kind === "text" ? d.container.sourceHints : d.sourceHints;
  const where = whereText(hints, item.kind === "text" ? d.container.selector : d.selector);
  return h("li", { class: "item" + (item.stale ? " stale" : "") },
    h("span", { class: "ref", text: item.ref }),
    h("div", { class: "what" },
      h("div", { class: "label", text: label, title: label }),
      h("div", { class: "where" + (where.found ? " found" : ""), text: where.text, title: where.text })),
    h("button", { class: "remove", type: "button", text: "×", "aria-label": `Remove ${item.ref}`, onclick: () => sendToPage({ type: "domit:remove", id: item.id }) }),
  );
}

function whereText(hints, selector) {
  const src = hints?.sources?.find((s) => s.file);
  if (src) return { found: true, text: shortPath(src.file) + (src.line ? `:${src.line}` : "") + (src.exact ? "" : " (approx.)") };
  const tpl = hints?.templateComments?.[0];
  if (tpl) return { found: true, text: shortPath(tpl.file) + (tpl.line ? `:${tpl.line}` : "") };
  const comp = hints?.components?.[0];
  if (comp) return { found: false, text: `<${comp.name}>` + (hints.frameworks?.[0] ? `, ${hints.frameworks[0]}` : "") };
  return { found: false, text: selector };
}

// After files change: reload where there's no hot reload (always for file:// pages),
// keeping the selection; otherwise give hot reload a moment and re-find the nodes.
let pendingRestore = null;
export async function afterFilesChanged(forceReload = false) {
  if (!state.tab) return;
  if (state.settings.reload || forceReload || isFilePage()) {
    pendingRestore = { tabId: state.tab.id, url: state.tab.url, selectors: state.items.filter((i) => i.kind === "element").map((i) => i.selector) };
    await chrome.tabs.reload(state.tab.id);
  } else {
    setTimeout(() => sendToPage({ type: "domit:refresh" }), 900);
  }
}

async function restoreAfterReload() {
  const p = pendingRestore;
  if (!p || p.tabId !== state.tab?.id || p.url !== state.tab?.url) return;
  pendingRestore = null;
  if (!p.selectors.length) return;
  const r = await sendToPage({ type: "domit:restore", selectors: p.selectors });
  if (r?.items) applyState({ items: r.items });
}

// Screenshots of each selected item, cropped from the visible tab.
export async function captureSelections() {
  const prep = await sendToPage({ type: "domit:capture-prep" });
  if (!prep?.rects?.length) { await sendToPage({ type: "domit:capture-done" }); return []; }
  let shot;
  try {
    shot = await chrome.tabs.captureVisibleTab(state.tab.windowId, { format: "png" });
  } catch {
    notice("warn", "Couldn't take a screenshot, sending without one.");
    return [];
  } finally {
    await sendToPage({ type: "domit:capture-done" });
  }
  const bitmap = await createImageBitmap(await (await fetch(shot)).blob());
  const scale = bitmap.width / prep.vw;
  const out = [];
  for (const r of prep.rects) {
    if (r.w < 2 || r.h < 2) continue;
    const pad = 12;
    const sx = Math.max(0, Math.floor((r.x - pad) * scale));
    const sy = Math.max(0, Math.floor((r.y - pad) * scale));
    const sw = Math.min(bitmap.width - sx, Math.ceil((r.w + pad * 2) * scale));
    const sh = Math.min(bitmap.height - sy, Math.ceil((r.h + pad * 2) * scale));
    if (sw <= 0 || sh <= 0) continue;
    const fit = Math.min(1, 1600 / Math.max(sw, sh));
    const canvas = new OffscreenCanvas(Math.round(sw * fit), Math.round(sh * fit));
    canvas.getContext("2d").drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    out.push({ ref: r.ref, dataUrl: await blobToDataUrl(blob) });
  }
  return out;
}
