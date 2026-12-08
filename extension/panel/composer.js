// The message box: auto-growing input, Enter to send, attachments (paste, drop,
// pick), the / command and @ file popup, the permission mode and Screenshots toggles.

import { state, persist, on, emit, currentSession, editorName, isRunning, MODES, modeInfo, setMode } from "./state.js";
import { bridgeJson, has } from "./bridge.js";
import { $, h, truncate, formatTokens, formatCost, prettyModel, blobToDataUrl, debounce } from "./util.js";
import { sendMessage, stop, COMMANDS, copyPrompt, sendToEditor, sessionCost } from "./run.js";
import { pageKey } from "./page.js";
import { notice } from "./chat.js";
import { isLiveSite } from "./quips.js";

const MAX_IMAGE = 5 * 1024 * 1024;
const MAX_TEXT = 256 * 1024;
const MAX_ATTACHMENTS = 10;
const TEXT_EXT = /\.(txt|md|markdown|json|jsonc|ya?ml|toml|ini|env|csv|tsv|xml|svg|html?|css|scss|sass|less|js|mjs|cjs|jsx|ts|tsx|vue|svelte|astro|py|rb|php|go|rs|java|kt|swift|c|h|cpp|hpp|cs|sh|zsh|bash|sql|graphql|gql|cls|trigger|cmp|page|component|log|diff|patch)$/i;

const els = {};
let popup = { kind: null, items: [], index: 0, start: 0 };

export function initComposer() {
  Object.assign(els, {
    form: $("composer"), input: $("request"), send: $("send"), stop: $("stop"),
    attach: $("attach"), fileInput: $("file-input"), attachments: $("attachments"), popup: $("popup"),
    mode: $("mode-toggle"), shot: $("opt-shot"), copy: $("copy"), sendEditor: $("send-editor"), more: $("more"),
    ctx: $("ctx-status"), modelPop: $("model-pop"),
  });

  els.form.onsubmit = (e) => { e.preventDefault(); submit(); };
  els.stop.onclick = () => stop();
  els.input.addEventListener("input", () => { autosize(); updatePopup(); });
  els.input.addEventListener("keydown", onKeydown);
  els.input.addEventListener("blur", () => setTimeout(closePopup, 150));
  els.input.addEventListener("paste", (e) => {
    const files = [...(e.clipboardData?.files ?? [])];
    if (files.length) { e.preventDefault(); addFiles(files); }
  });

  // Drop files anywhere on the chat view.
  const view = $("view-chat");
  view.addEventListener("dragover", (e) => { if ([...e.dataTransfer.types].includes("Files")) { e.preventDefault(); view.classList.add("dropping"); } });
  view.addEventListener("dragleave", (e) => { if (e.target === view || !view.contains(e.relatedTarget)) view.classList.remove("dropping"); });
  view.addEventListener("drop", (e) => {
    view.classList.remove("dropping");
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    addFiles([...e.dataTransfer.files]);
  });
  els.attach.onclick = () => els.fileInput.click();
  els.fileInput.onchange = () => { addFiles([...els.fileInput.files]); els.fileInput.value = ""; };

  els.mode.onclick = () => cycleMode();
  els.shot.checked = state.settings.shot;
  els.shot.onchange = async () => {
    if (els.shot.checked) {
      const ok = await chrome.permissions.request({ origins: ["<all_urls>"] }).catch(() => false);
      if (!ok) els.shot.checked = false;
    }
    state.settings.shot = els.shot.checked;
    persist();
  };
  els.copy.onclick = () => { els.more.open = false; copyPrompt(els.input.value); };
  els.sendEditor.onclick = () => { els.more.open = false; sendToEditor(els.input.value); };
  document.addEventListener("click", (e) => {
    for (const d of [els.more, els.modelPop]) if (d.open && !d.contains(e.target)) d.open = false;
  });

  on("sent", clearComposer);
  on("mode", renderToggles);
  on("buttons", updateButtons);
  on("ctx", renderContext);
  on("project", renderContext);
  on("focus-composer", () => els.input.focus());
  renderToggles();
  updateButtons();
  renderContext();
}

function submit() {
  if (popup.kind && popup.items.length) return choose(popup.index);
  sendMessage(els.input.value);
}

function onKeydown(e) {
  if (popup.kind && popup.items.length) {
    if (e.key === "ArrowDown") { e.preventDefault(); move(1); return; }
    if (e.key === "ArrowUp") { e.preventDefault(); move(-1); return; }
    if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); choose(popup.index); return; }
    if (e.key === "Escape") { e.preventDefault(); closePopup(); return; }
  }
  // Shift+Tab cycles the permission mode, as in Claude Code.
  if (e.key === "Tab" && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    cycleMode();
    return;
  }
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    submit();
  }
}

function autosize() {
  els.input.style.height = "auto";
  els.input.style.height = Math.min(els.input.scrollHeight, 220) + "px";
}

function clearComposer() {
  els.input.value = "";
  state.attachments = [];
  state.mentions = new Set();
  renderAttachments();
  autosize();
  closePopup();
}

export function setComposerText(t) {
  els.input.value = t;
  autosize();
  els.input.focus();
}

function updateButtons() {
  const running = isRunning();
  els.send.hidden = running;
  els.stop.hidden = !running;
  els.send.title = state.project?.ok && !isLiveSite() ? `Send to Claude in ${state.project.projectName} (Enter)` : "Send (Enter)";
  els.sendEditor.textContent = `Send to ${editorName()}`;
  els.sendEditor.disabled = running || !state.bridge || !state.project?.ok || isLiveSite();
}

function cycleMode() {
  const i = MODES.findIndex((m) => m.id === state.settings.mode);
  setMode(MODES[(i + 1) % MODES.length].id);
}

function renderToggles() {
  const m = modeInfo(state.settings.mode);
  els.mode.dataset.mode = m.id;
  els.mode.textContent = m.label;
  els.mode.setAttribute("aria-label", `Permission mode: ${m.title}. Click or press Shift+Tab to change.`);
  els.mode.title = `${m.title}: ${m.hint}\nClick or Shift+Tab to switch: ${MODES.map((x) => x.label).join(" → ")}`;
  els.input.placeholder = m.id === "plan" ? "Describe what you want; Claude plans first…" : "Describe a change, or ask a question…";
}

// ---------- context line under the composer ----------
let ctxReq = 0;
async function renderContext() {
  const n = ++ctxReq;
  if (!state.project?.ok) { els.ctx.textContent = ""; return; }
  const sid = currentSession();
  if (!sid) { els.ctx.textContent = "New conversation"; return; }
  const info = state.settings.sessionInfo?.[state.project.project];
  const parts = ["Continuing"];
  if (info?.contextTokens) parts.push(`${formatTokens(info.contextTokens)} tokens of context`);
  if (info?.model) parts.push(prettyModel(info.model));
  els.ctx.textContent = parts.join(" · ");
  const cost = await sessionCost();
  if (n !== ctxReq || !cost?.runs) return;
  els.ctx.textContent = [...parts, `${formatCost(cost.costUsd)} so far`].join(" · ");
}

// ---------- attachments ----------
async function addFiles(files) {
  for (const f of files) {
    if (state.attachments.length >= MAX_ATTACHMENTS) { notice("warn", `Up to ${MAX_ATTACHMENTS} attachments per message.`); break; }
    try {
      if (/^image\/(png|jpeg|webp|gif)$/.test(f.type)) {
        if (f.size > MAX_IMAGE) { notice("warn", `${f.name} is larger than 5 MB.`); continue; }
        state.attachments.push({ id: crypto.randomUUID(), name: f.name || "pasted-image.png", kind: "image", dataUrl: await blobToDataUrl(f), size: f.size });
      } else if (f.type.startsWith("text/") || /json|xml|javascript|typescript|svg/.test(f.type) || TEXT_EXT.test(f.name)) {
        if (f.size > MAX_TEXT) { notice("warn", `${f.name} is larger than 256 KB. Mention it with @ instead if it's in the project.`); continue; }
        const text = await f.text();
        if (text.includes("\u0000")) { notice("warn", `${f.name} looks like a binary file.`); continue; }
        state.attachments.push({ id: crypto.randomUUID(), name: f.name, kind: "text", text, size: f.size });
      } else {
        notice("warn", `${f.name || "That file"} isn't an image or text file, so it can't be attached.`);
      }
    } catch (err) {
      notice("bad", `Couldn't read ${f.name}: ${err.message}`);
    }
  }
  renderAttachments();
  els.input.focus();
}

function renderAttachments() {
  els.attachments.hidden = !state.attachments.length;
  els.attachments.replaceChildren(...state.attachments.map((a) => h("li", { class: "att", title: `${a.name} (${Math.ceil(a.size / 1024)} KB)` },
    a.kind === "image" ? h("img", { src: a.dataUrl, alt: "" }) : h("span", { class: "att-icon", text: "📄" }),
    h("span", { class: "att-name", text: truncate(a.name, 22) }),
    h("button", { type: "button", class: "att-x", text: "×", "aria-label": `Remove ${a.name}`, onclick: () => {
      state.attachments = state.attachments.filter((x) => x.id !== a.id);
      renderAttachments();
    } }))));
}

// ---------- / and @ popup ----------
const fetchFiles = debounce(async (q, start) => {
  if (!state.project?.ok || !has("files")) return;
  try {
    const { files } = await bridgeJson(`/files?origin=${encodeURIComponent(pageKey())}&q=${encodeURIComponent(q)}`);
    if (popup.kind !== "file" || popup.start !== start) return;
    showPopup("file", files.map((f) => ({ value: f, label: f.split("/").pop(), hint: f })), start);
  } catch {}
}, 120);

function updatePopup() {
  const v = els.input.value;
  const caret = els.input.selectionStart;
  const before = v.slice(0, caret);
  const slash = /^\/([\w-]*)$/.exec(before);
  if (slash) {
    const q = slash[1].toLowerCase();
    const list = COMMANDS.filter((c) => c.name.startsWith(q) || c.alias?.some((a) => a.startsWith(q)));
    return showPopup("command", list.map((c) => ({ value: c.name, label: `/${c.name}${c.arg ? " " + c.arg : ""}`, hint: c.hint, arg: !!c.arg })), 0);
  }
  const at = /(^|\s)@([\w./@-]*)$/.exec(before);
  if (at && state.project?.ok) {
    const start = caret - at[2].length - 1;
    popup.kind = "file";
    popup.start = start;
    fetchFiles(at[2], start);
    return;
  }
  closePopup();
}

function showPopup(kind, items, start) {
  popup = { kind, items, index: 0, start };
  if (!items.length) { els.popup.hidden = true; return; }
  els.popup.replaceChildren(...items.map((it, i) => h("li", {
    role: "option", class: "opt", "aria-selected": String(i === 0),
    onmousedown: (e) => { e.preventDefault(); choose(i); },
  }, h("span", { class: "opt-label", text: it.label }), it.hint && it.hint !== it.label ? h("span", { class: "opt-hint", text: it.hint }) : null)));
  els.popup.hidden = false;
}

function move(d) {
  popup.index = (popup.index + d + popup.items.length) % popup.items.length;
  [...els.popup.children].forEach((li, i) => li.setAttribute("aria-selected", String(i === popup.index)));
  els.popup.children[popup.index]?.scrollIntoView({ block: "nearest" });
}

function choose(i) {
  const it = popup.items[i];
  if (!it) return;
  const v = els.input.value;
  const caret = els.input.selectionStart;
  if (popup.kind === "command") {
    closePopup();
    if (it.arg) { setComposerText(`/${it.value} `); return; }
    sendMessage(`/${it.value}`);
    return;
  }
  if (popup.kind === "file") {
    const insert = `@${it.value} `;
    els.input.value = v.slice(0, popup.start) + insert + v.slice(caret);
    const pos = popup.start + insert.length;
    els.input.setSelectionRange(pos, pos);
    state.mentions.add(it.value);
    closePopup();
    autosize();
    els.input.focus();
  }
}

function closePopup() {
  popup = { kind: null, items: [], index: 0, start: 0 };
  if (els.popup) els.popup.hidden = true;
}
