// Sending a message: build the prompt, stream the bridge's events into the thread,
// then show changed files, stats and follow-up actions. Also undo/revert, slash
// commands, conversations and editor hand-off.

import { state, persist, emit, editorName, currentSession, isRunning, MODES, modeInfo, setMode, parseMode } from "./state.js";
import { bridgeFetch, bridgeJson, post, streamNdjson, has } from "./bridge.js";
import { h, truncate, shellQuote, formatTokens, formatCost, formatDuration, prettyModel } from "./util.js";
import { buildMessage, buildPrompt } from "./prompt.js";
import { Turn, addUser, notice, clearThread, renderTranscript, showThread, paneFor } from "./chat.js";
import { renderChanges } from "./diff.js";
import { modelChoice, familyOf, ranAsRequested, setModel, setPlanModel, setEffort, EFFORT_LABELS } from "./models.js";
import { checkBridge, resolveProject, openProjectForm, setConn, renderProject } from "./project.js";
import { pageKey, refreshSelection, captureSelections, afterFilesChanged, sendToPage } from "./page.js";
import { isLiveSite, liveHost, quip } from "./quips.js";

const shownWarnings = new Set(); // bridge warnings already shown in this conversation
let threadLoad = 0;

export async function sendMessage(raw, opts = {}) {
  const text = String(raw ?? "").trim();
  if (!text && !state.attachments.length) return false;
  if (text.startsWith("/") && !opts.noCommands) {
    const handled = await runCommand(text);
    if (handled) { emit("sent"); return true; }
  }
  if (!state.bridge && !(await checkBridge())) {
    notice("bad", "The bridge isn't connected. Start it with: node path/to/bridge/server.mjs");
    return false;
  }
  await resolveProject();
  if (isLiveSite()) {
    notice("warn", `${quip(state.project?.host ?? liveHost())} Choose its project folder first.`);
    openProjectForm(true);
    return false;
  }
  if (!state.project?.ok) {
    notice("bad", "Choose the project folder for this page first.");
    openProjectForm(true);
    return false;
  }
  const target = state.project;
  if (isRunning(target.project)) {
    notice("warn", "Claude is still working here. Stop it or wait for it to finish.");
    return false;
  }
  // Claim the project now: the awaits below would otherwise let a quick second Enter through.
  const ctx = { target, project: target.project, turn: null, config: null, afterRun: null };
  state.runs.set(target.project, ctx);
  try {
    return await sendClaimed(ctx, text, opts);
  } finally {
    if (state.runs.get(ctx.project) === ctx && !ctx.turn) { state.runs.delete(ctx.project); emit("buttons"); }
  }
}

async function sendClaimed(ctx, text, opts) {
  const { target } = ctx;
  let sessionId = currentSession();
  if (sessionId && state.settings.handedOff?.[sessionId]) {
    notice("warn", `This conversation is open in ${editorName()}, so a new one starts here. Using one conversation in two places at once can mix up its messages.`);
    sessionId = undefined;
    clearThread();
  }

  const page = await refreshSelection();
  const items = state.items;
  const mentions = [...state.mentions].filter((m) => text.includes("@" + m));
  const attachments = state.attachments.slice();
  let permissionMode = opts.permissionMode ?? state.settings.mode;
  // A bridge from before modes knows only "default" (accept edits) and "plan".
  if (!has("modes") && permissionMode !== "plan") permissionMode = "default";
  const prompt = buildMessage({ request: text || "See the attached files.", items, page, mentions, firstInChat: !sessionId });

  if (!opts.hideUser) addUser({ text: opts.displayText ?? text, items, attachments, mentions, plan: permissionMode === "plan", mode: permissionMode });
  emit("sent");

  const turn = new Turn();
  turn.setStatus("Starting");
  // Plan runs use the "Plan with" model; approving the plan sends a normal run on the main model.
  const choice = modelChoice({ plan: permissionMode === "plan" });
  startRun(target, turn, { requestedModel: choice.model }, ctx);

  try {
    const images = state.settings.shot && items.length ? await captureSelections() : [];
    const res = await bridgeFetch("/edit", {
      method: "POST",
      body: JSON.stringify({
        prompt, images, sessionId, origin: pageKey(), expectProject: target.project,
        attachments: attachments.map((a) => (a.kind === "image" ? { name: a.name, dataUrl: a.dataUrl } : { name: a.name, text: a.text })),
        model: choice.model, effort: choice.effort, maxBudgetUsd: Number(state.settings.budget) || undefined, mcp: state.settings.mcp,
        permissionMode, askPermissions: state.settings.askPermissions,
      }),
    });
    if (!res.ok || !res.body) {
      const body = await res.json().catch(() => ({}));
      if (res.status === 409 && body.running && has("attach")) {
        // This panel lost track of a request that is still running here: follow it instead.
        turn.line("warn", "Claude was already working on this project, so this message wasn't sent. Here's that request; send yours again when it finishes.");
        ctx.attachAfter = true;
      } else {
        throw new Error(body.error || `Bridge answered ${res.status}`);
      }
    } else {
      await runStream(res, ctx);
    }
  } catch (err) {
    turn.line("bad", String(err.message || err));
  } finally {
    await endRun(ctx);
  }
  if (ctx.attachAfter) attachRun();
  return true;
}

// A request this panel follows, in its project's pane, whichever tab is on screen.
function startRun(target, turn, extra = {}, ctx = { target, project: target.project, config: null, afterRun: null }) {
  Object.assign(ctx, { turn }, extra);
  state.runs.set(target.project, ctx);
  emit("buttons");
  if (isOnScreen(ctx)) setConn("busy", `${target.projectName}, working`);
  return ctx;
}

async function runStream(res, ctx) {
  const done = await streamNdjson(res, (ev) => onEvent(ev, ctx));
  if (!done) throw new Error("The bridge closed the connection before finishing.");
  await finish(done, ctx);
}

async function endRun(ctx) {
  ctx.turn.finish();
  if (state.runs.get(ctx.project) === ctx) state.runs.delete(ctx.project);
  emit("buttons");
  await checkBridge();
  const next = ctx.afterRun;
  ctx.afterRun = null;
  // A queued follow-up (plan approval) only goes out if its project is still on screen.
  if (next && isOnScreen(ctx)) next();
}

const isOnScreen = (ctx) => state.project?.ok && state.project.project === ctx.project;

// Follow a request already running in this page's project: one this panel lost track
// of (it was reloaded or reopened), or one started from another window.
let attaching = null;
export async function attachRun() {
  const target = state.project;
  if (!target?.ok || !has("attach") || isRunning(target.project) || attaching === target.project) return false;
  attaching = target.project;
  let res = null;
  try {
    res = await bridgeFetch(`/attach?origin=${encodeURIComponent(pageKey())}`);
  } catch {}
  attaching = null;
  if (!res?.ok || !/ndjson/.test(res.headers.get("content-type") || "") || isRunning(target.project)) {
    res?.body?.cancel().catch(() => {});
    return false;
  }
  const turn = new Turn({ pane: paneFor(target.project) });
  turn.line("", "Picked up a request that was already running.");
  turn.setStatus("Working");
  const ctx = startRun(target, turn, { attached: true });
  try {
    await runStream(res, ctx);
  } catch (err) {
    turn.line("bad", String(err.message || err));
  } finally {
    await endRun(ctx);
  }
  return true;
}

function onEvent(ev, ctx) {
  const { turn } = ctx;
  switch (ev.type) {
    case "config": ctx.config = ev; break;
    case "project": break;
    case "status": turn.setStatus(ev.text); break;
    case "warn":
      if (shownWarnings.has(ev.text)) break;
      shownWarnings.add(ev.text);
      turn.line("warn", ev.text);
      break;
    case "session": rememberSession(ctx.project, ev.sessionId); break;
    case "turn": turn.breakBlock(); break;
    case "delta": turn.delta(ev.text); turn.setStatus("Writing"); break;
    case "text": turn.text(ev.text); break;
    case "tool": turn.tool(ev.name, ev.detail, ev.id); turn.setStatus("Working"); break;
    case "tool-error": turn.toolError(ev.id, ev.text); break;
    case "hook-start": turn.line("tool-line", `Running ${ev.command}`); turn.setStatus("Running the after-edit command"); break;
    case "hook": turn.hook(ev.text); break;
    case "hook-done": turn.hookEnd(); turn.line("ok", "Command finished"); break;
    case "hook-failed": turn.hookEnd(); turn.line("bad", `Command failed: ${ev.text}`); break;
    case "permission":
      turn.permission(ev, async (decision) => {
        try { await post("/permission", { id: ev.id, decision }); return true; }
        catch (err) { turn.line("bad", String(err.message || err)); return false; }
      });
      break;
    case "permission-closed": turn.permissionClosed(ev); break;
    case "plan":
      ctx.planShown = true;
      turn.plan(ev.plan, {
        // Approving leaves Plan for the mode you were in before (Accept edits, Ask or Auto).
        approve: () => queue(ctx, () => {
          const next = state.settings.mode === "plan" ? (state.settings.lastMode || "acceptEdits") : state.settings.mode;
          if (state.settings.mode === "plan") setMode(next);
          return sendMessage("The plan is approved. Implement it.", { permissionMode: next, noCommands: true, displayText: "Approved the plan." });
        }),
        revise: (fb) => queue(ctx, () => sendMessage(fb, { permissionMode: "plan", noCommands: true })),
      });
      break;
  }
}

function queue(ctx, fn) {
  if (state.runs.get(ctx.project) === ctx) ctx.afterRun = fn; else fn();
}

async function finish(done, ctx) {
  const { turn } = ctx;
  const project = done.project ?? ctx.project;
  const own = paneFor(project); // the run's pane, even if another project is on screen
  rememberSession(project, done.sessionId);
  own.thread = { project, sessionId: done.sessionId ?? state.settings.sessions?.[project] ?? null };

  if (!done.ok) {
    turn.line(done.cancelled ? "warn" : "bad", done.cancelled ? "Stopped." : done.error || "Claude couldn't finish.");
  }
  if (done.plan && !ctx.planShown) onEvent({ type: "plan", plan: done.plan }, ctx);

  let undoBtn = null;
  if (done.files?.length) {
    const changes = renderChanges({
      runId: done.runId,
      files: done.files,
      onRevert: async (files) => {
        const r = await revert(done.runId, files);
        if (r && !r.remaining?.length) undoBtn?.remove();
        return r;
      },
    });
    turn.append(changes);
    own.lastRun = { runId: done.runId, el: changes };
  }

  // Stats: model, tokens, time, cost.
  const st = done.stats;
  const parts = [];
  if (st?.model) parts.push(prettyModel(st.model));
  if (st?.inputTokens !== undefined) {
    const inTok = (st.inputTokens ?? 0) + (st.cacheWriteTokens ?? 0) + (st.cacheReadTokens ?? 0);
    parts.push(`${formatTokens(inTok)} in${st.cacheReadTokens ? ` (${formatTokens(st.cacheReadTokens)} cached)` : ""}`, `${formatTokens(st.outputTokens ?? 0)} out`);
  }
  if (done.durationMs) parts.push(formatDuration(done.durationMs));
  if (done.costUsd) parts.push(formatCost(done.costUsd));
  const footer = h("div", { class: "turn-foot" });
  if (parts.length) {
    const statsEl = h("span", { class: "stats", text: parts.join(" · ") });
    statsEl.title = [st?.model, st?.filesRead?.length ? `Read: ${st.filesRead.join(", ")}` : "", st?.searches ? `${st.searches} searches` : ""].filter(Boolean).join("\n");
    footer.append(statsEl);
  }
  const actions = h("span", { class: "foot-actions" });
  if (done.files?.length && done.canUndo) {
    undoBtn = h("button", { type: "button", class: "link", text: "Undo", title: "Restore every file this edit changed", onclick: async () => {
      const r = await revert(done.runId, null);
      if (r) { undoBtn.remove(); own.lastRun?.el?.querySelectorAll?.(".change-actions").forEach((a) => a.replaceChildren(h("span", { class: "muted", text: "Reverted" }))); }
    } });
    actions.append(undoBtn);
  }
  if (done.sessionId) {
    actions.append(
      h("button", { type: "button", class: "link", text: `Open in ${editorName()}`, onclick: () => openInEditor({ sessionId: done.sessionId }) }),
      h("button", { type: "button", class: "link", text: "Copy resume command", onclick: async (e) => {
        await navigator.clipboard.writeText(`cd ${shellQuote(done.workspace ?? state.project?.workspace ?? "")} && claude --resume ${done.sessionId}`);
        e.target.textContent = "Copied";
      } }));
  }
  footer.append(actions);
  if (footer.childNodes.length) turn.append(footer);

  if (ctx.requestedModel && st?.model && !ranAsRequested(ctx.requestedModel, st.model)) {
    turn.line("warn", `You chose ${familyOf(ctx.requestedModel)?.label ?? ctx.requestedModel}, but Claude Code ran this on ${prettyModel(st.model)}.`);
  }

  if (done.sessionId && done.project && st) {
    state.settings.sessionInfo = { ...(state.settings.sessionInfo || {}), [done.project]: { contextTokens: st.contextTokens, model: st.model, at: Date.now() } };
    persist();
  }
  emit("ctx");
  // Reload or refresh only if this project's page is still the one on screen.
  if (done.files?.length && isOnScreen(ctx)) await afterFilesChanged(done.reload);
}

function rememberSession(projectPath, sessionId) {
  if (!projectPath || !sessionId) return;
  if (state.settings.sessions?.[projectPath] === sessionId) return;
  state.settings.sessions = { ...(state.settings.sessions || {}), [projectPath]: sessionId };
  persist();
  emit("ctx");
}

// ---------- undo / revert ----------
export async function revert(runId, files, force = false) {
  try {
    const body = runId
      ? await post("/revert", { origin: pageKey(), runId, files, force })
      : await post("/undo", { origin: pageKey(), force });
    const n = body.restored.length + body.removed.length;
    notice("ok", `Reverted ${n} file${n === 1 ? "" : "s"}.`);
    if (body.hook) {
      notice(body.hook.ok ? "" : "bad", `Ran ${body.hook.command}${body.hook.ok ? "" : " (failed; the page may still show the edited version)"}`);
    }
    if (body.removed?.length && body.hook) notice("warn", `Deleted locally but not from the target: ${body.removed.join(", ")}`);
    renderProject();
    await afterFilesChanged(body.reload);
    return body;
  } catch (err) {
    if (err.status === 409 && err.body?.conflicts) {
      const ok = confirm(`These files changed after the edit:\n\n${err.body.conflicts.join("\n")}\n\nRevert anyway? Later changes to them will be lost.`);
      return ok ? revert(runId, files, true) : null;
    }
    notice("bad", String(err.message || err));
    return null;
  }
}

export async function stop() {
  await bridgeFetch("/cancel", { method: "POST", body: JSON.stringify({ origin: pageKey() }) }).catch(() => {});
}

// ---------- conversations ----------
export function newChat() {
  if (isRunning()) { notice("warn", "Stop the current request first."); return; }
  if (state.project?.ok) {
    delete state.settings.sessions[state.project.project];
    delete state.settings.sessionInfo[state.project.project];
    persist();
  }
  state.thread = { project: state.project?.project ?? null, sessionId: null };
  state.lastRun = null;
  shownWarnings.clear();
  clearThread();
  emit("ctx");
  emit("focus-composer");
}

export async function loadSession(id, { quiet = false } = {}) {
  if (isRunning()) { notice("warn", "Stop the current request first."); return false; }
  if (!state.project?.ok || !has("sessions")) return false;
  const n = ++threadLoad;
  const project = state.project.project;
  const stale = () => n !== threadLoad || state.project?.project !== project || isRunning(project);
  try {
    const s = await bridgeJson(`/sessions/${encodeURIComponent(id)}?origin=${encodeURIComponent(pageKey())}`);
    if (stale()) return false;
    renderTranscript(s);
    shownWarnings.clear();
    state.settings.sessions = { ...(state.settings.sessions || {}), [state.project.project]: id };
    persist();
    state.thread = { project: state.project.project, sessionId: id };
    state.lastRun = null;
    if (state.settings.handedOff?.[id]) notice("warn", `This conversation was opened in ${editorName()}. Sending here starts a new one.`);
    emit("ctx");
    return true;
  } catch (err) {
    if (stale()) return false;
    if (!quiet) notice("bad", String(err.message || err));
    if (err.status === 404) {
      delete state.settings.sessions[state.project.project];
      persist();
      clearThread();
      state.thread = { project: state.project.project, sessionId: null };
      emit("ctx");
    }
    return false;
  }
}

// Show the conversation that belongs to the current page's project.
export async function syncThread() {
  const p = state.project?.ok ? state.project.project : null;
  showThread(p);
  emit("buttons");
  emit("ctx");
  if (!p || isRunning(p)) return;
  // Something is running here that this panel isn't following: show it.
  if (state.project.busy && has("attach")) {
    if (await attachRun()) return;
  }
  const sid = currentSession() ?? null;
  if (state.thread.project === p && state.thread.sessionId === sid) return;
  if (sid) {
    const ok = await loadSession(sid, { quiet: true });
    if (ok) return;
  }
  clearThread();
  state.thread = { project: p, sessionId: null };
  state.lastRun = null;
  emit("ctx");
}

// ---------- editor and clipboard ----------
export async function openInEditor({ sessionId, prompt }) {
  try {
    const body = await post("/open-in-editor", { origin: pageKey(), sessionId, prompt });
    if (sessionId) {
      state.settings.handedOff = { ...(state.settings.handedOff || {}), [sessionId]: true };
      persist();
    }
    const where = body.focusedWindow ? `the ${editorName()} window for ${body.workspace}` : `the focused ${editorName()} window. If it opens an empty conversation, open ${body.workspace} in ${editorName()} and try again`;
    notice("ok", sessionId && !prompt ? `Opened the conversation in ${where}.` : `Sent to ${where}. Review it there and press Enter to run it.`);
    return true;
  } catch (err) {
    notice("bad", String(err.message || err));
    return false;
  }
}

export async function sendToEditor(text) {
  if (!String(text ?? "").trim()) { notice("", "Type the request first, then choose Send to VS Code."); return false; }
  await resolveProject();
  if (isLiveSite()) { notice("warn", `${quip(state.project?.host ?? liveHost())} Choose its project folder first.`); openProjectForm(true); return false; }
  if (!state.project?.ok) { openProjectForm(true); return false; }
  const page = await refreshSelection();
  let prompt = buildPrompt({ request: text, items: state.items, page });
  if (prompt.length > 6000) prompt = buildPrompt({ request: text, items: state.items, page, compact: true });
  if (prompt.length > 12000) {
    notice("warn", "This request is too long to send as a link. Use Copy prompt and paste it into the editor instead.");
    return false;
  }
  const sessionId = currentSession();
  if (state.settings.shot || state.attachments.length) notice("", "Screenshots and attachments can't travel in a link, so they're left out.");
  const ok = await openInEditor({ sessionId, prompt });
  if (ok) emit("sent");
  return ok;
}

export async function copyPrompt(text) {
  if (!String(text ?? "").trim()) { notice("", "Type the request first, then copy the prompt."); return; }
  const page = await refreshSelection();
  await navigator.clipboard.writeText(buildPrompt({ request: text, items: state.items, page }));
  notice("ok", "Prompt copied. Paste it into any coding agent.");
}

// ---------- slash commands ----------
export const COMMANDS = [
  { name: "new", alias: ["clear"], hint: "Start a new conversation" },
  { name: "plan", hint: "Plan first: review a plan before files change", arg: "[request]" },
  { name: "mode", hint: "Permission mode: ask, edits, plan or auto (Shift+Tab cycles)", arg: "[mode]" },
  { name: "permissions", alias: ["allowed-tools", "rules"], hint: "Allow, ask and deny rules for this project" },
  { name: "model", hint: "Switch model: fable, opus, sonnet, haiku, default or an ID. /model plan <name> sets the planning model", arg: "[plan] <name>" },
  { name: "effort", hint: "Reasoning effort: low, medium, high, xhigh, max, default", arg: "<level>" },
  { name: "undo", hint: "Revert the last edit in this project" },
  { name: "diff", hint: "Show the diff of the last edit" },
  { name: "history", hint: "Browse past conversations" },
  { name: "usage", hint: "Tokens and cost" },
  { name: "cost", hint: "Cost of this conversation so far" },
  { name: "pick", hint: "Start or stop picking on the page" },
  { name: "copy", hint: "Copy the full prompt for another agent", arg: "<request>" },
  { name: "vscode", hint: "Open the request pre-filled in VS Code", arg: "<request>" },
  { name: "help", hint: "List commands" },
];

export async function runCommand(text) {
  const m = /^\/([\w-]+)\s*([\s\S]*)$/.exec(text);
  if (!m) return false;
  const name = m[1].toLowerCase();
  const arg = m[2].trim();
  const cmd = COMMANDS.find((c) => c.name === name || c.alias?.includes(name));
  if (!cmd) { notice("warn", `Unknown command /${name}. Type /help for the list.`); return true; }
  switch (cmd.name) {
    case "new": newChat(); break;
    case "plan":
      if (arg) { emit("sent"); await sendMessage(arg, { permissionMode: "plan", noCommands: true }); }
      else {
        const on = state.settings.mode !== "plan";
        setMode(on ? "plan" : state.settings.lastMode || "acceptEdits");
        notice("", on ? "Plan first is on: Claude proposes a plan and waits for your approval." : `Plan first is off. Mode: ${modeInfo(state.settings.mode).title}.`);
      }
      break;
    case "mode": {
      if (!arg) {
        notice("", `Mode: ${modeInfo(state.settings.mode).title}. ${modeInfo(state.settings.mode).hint}`, h("ul", { class: "help-list" }, ...MODES.map((m) =>
          h("li", {}, h("code", { text: `/mode ${m.id === "acceptEdits" ? "edits" : m.id}` }), " ", m.hint))));
        break;
      }
      const id = parseMode(arg);
      if (!id) { notice("bad", `Unknown mode "${arg}". Use ask, edits, plan or auto.`); break; }
      const m = setMode(id);
      notice("ok", `${m.title}. ${m.hint}`);
      break;
    }
    case "permissions": emit("view", "permissions"); break;
    case "model": {
      const pm = /^plan\b\s*(.*)$/i.exec(arg);
      if (pm) {
        if (!pm[1]) { notice("", `Plan model: ${state.settings.planModel || "same as the model"}. Use /model plan opus or /model plan default.`); break; }
        notice("ok", `Plans now run on ${setPlanModel(pm[1])}.`);
        break;
      }
      if (!arg) { notice("", `Model: ${modelChoice().model ?? "your account default"}. Use /model sonnet, /model opus-… or /model default.`); break; }
      notice("ok", `Model set to ${setModel(arg)}.`);
      break;
    }
    case "effort": {
      const r = setEffort(arg === "default" ? "" : arg);
      notice(r ? "ok" : "bad", r ? `Effort set to ${EFFORT_LABELS[r] ?? r}.` : `Unknown effort "${arg}". Use ${state.catalog.efforts.join(", ")} or default.`);
      break;
    }
    case "undo": await revert(null, null); break;
    case "diff":
      if (state.lastRun?.el?.isConnected) state.lastRun.el.expand();
      else notice("", "No edit in this conversation yet.");
      break;
    case "history": emit("view", "history"); break;
    case "usage": emit("view", "usage"); break;
    case "cost": await showCost(); break;
    case "pick": await sendToPage({ type: "domit:toggle" }); break;
    case "copy": await copyPrompt(arg); break;
    case "vscode": await sendToEditor(arg); break;
    case "help":
      notice("", "Commands:", h("ul", { class: "help-list" }, ...COMMANDS.map((c) =>
        h("li", {}, h("code", { text: `/${c.name}${c.arg ? " " + c.arg : ""}` }), " ", c.hint))),
      h("p", { class: "muted", text: "Type @ to mention a project file. Paste or drop images and files to attach them. Enter sends, Shift+Enter adds a line." }));
      break;
  }
  return true;
}

async function showCost() {
  const sid = currentSession();
  if (!sid || !has("usage")) { notice("", "No conversation yet."); return; }
  try {
    const u = await bridgeJson(`/usage?origin=${encodeURIComponent(pageKey())}&sessionId=${encodeURIComponent(sid)}&days=0`);
    const s = u.session;
    notice("", `This conversation: ${s.runs} request${s.runs === 1 ? "" : "s"}, ${formatCost(s.costUsd)}, ${formatTokens(s.input + s.cacheRead + s.cacheWrite)} tokens in (${formatTokens(s.cacheRead)} from cache), ${formatTokens(s.output)} out.`);
  } catch (err) { notice("bad", String(err.message || err)); }
}

export async function sessionCost() {
  const sid = currentSession();
  if (!sid || !has("usage")) return null;
  try {
    return (await bridgeJson(`/usage?origin=${encodeURIComponent(pageKey())}&sessionId=${encodeURIComponent(sid)}&days=0`)).session;
  } catch { return null; }
}
