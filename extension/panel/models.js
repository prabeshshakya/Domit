// Model, version and effort controls (the "Model" popover in the composer).

import { state, persist, FALLBACK_CATALOG } from "./state.js";
import { bridgeFetch } from "./bridge.js";
import { $, h, prettyModel } from "./util.js";

export const EFFORT_LABELS = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

const els = {};
export function initModels() {
  Object.assign(els, {
    family: $("model-family"), version: $("model-version"), effort: $("model-effort"),
    custom: $("model-custom"), note: $("model-note"), summary: $("model-summary"),
    plan: $("model-plan"),
  });
  const s = state.settings;
  els.family.onchange = () => { s.modelFamily = els.family.value; s.modelVersion = "latest"; persist(); renderModelControls(); };
  els.version.onchange = () => { s.modelVersion = els.version.value; persist(); renderModelControls(); };
  els.effort.onchange = () => { s.effort = els.effort.value; persist(); renderModelControls(); };
  els.custom.onchange = () => { s.modelCustom = els.custom.value.trim(); persist(); renderModelControls(); };
  els.plan.onchange = () => { s.planModel = els.plan.value; persist(); renderModelControls(); };
  renderModelControls();
}

export async function loadCatalog() {
  if (state.catalog !== FALLBACK_CATALOG) return;
  try {
    const res = await bridgeFetch("/models");
    if (!res.ok) return;
    state.catalog = await res.json();
    renderModelControls();
  } catch {}
}

export function familyOf(id) { return state.catalog.families.find((f) => f.family === id); }

export function renderModelControls() {
  const s = state.settings;
  const fam = s.modelFamily;
  const opt = (value, label, selected, disabled) => h("option", { value, text: label, selected, disabled });

  els.family.replaceChildren(
    opt("", "Account default", fam === ""),
    ...state.catalog.families.map((f) => opt(f.family, f.label, fam === f.family)),
    opt("custom", "Other model ID", fam === "custom"),
  );

  const family = familyOf(fam);
  const versions = family?.versions ?? [];
  els.version.disabled = !family;
  els.version.replaceChildren(
    opt("latest", family ? "Latest" : "–", s.modelVersion === "latest"),
    ...versions.map((v) => opt(v.id, `${family.label} ${v.label}${v.supported === false ? " (update Claude Code)" : ""}`, s.modelVersion === v.id)),
  );
  if (![...els.version.options].some((o) => o.selected)) { s.modelVersion = "latest"; els.version.value = "latest"; }

  els.custom.hidden = fam !== "custom";
  if (fam === "custom") els.custom.value = s.modelCustom;

  const version = versions.find((v) => v.id === s.modelVersion) ?? (s.modelVersion === "latest" ? versions[0] : null);
  const defEffort = version?.defaultEffort ?? (family ? "high" : null);
  els.effort.replaceChildren(
    opt("", defEffort ? `Default (${EFFORT_LABELS[defEffort].toLowerCase()})` : "Model default", !s.effort),
    ...state.catalog.efforts.map((e) => opt(e, EFFORT_LABELS[e] ?? e, s.effort === e)),
  );

  // Plan with: a family alias, or any ID set through /model plan <id>.
  const planLabel = s.planModel ? (familyOf(s.planModel)?.label ?? prettyModel(s.planModel)) : "";
  els.plan.replaceChildren(
    opt("", "Same as Model", !s.planModel),
    ...state.catalog.families.map((f) => opt(f.family, f.label, s.planModel === f.family)),
    ...(s.planModel && !familyOf(s.planModel) ? [opt(s.planModel, planLabel, true)] : []),
  );

  const notes = [];
  let caution = false;
  if (family?.note) notes.push(family.note);
  if (family && s.modelVersion === "latest") notes.push(`Latest follows Claude Code's "${family.family}" alias, so it moves to new releases automatically.`);
  if (version && version.supported === false) {
    notes.push(`Needs Claude Code ${version.minVersion} or later${state.catalog.claudeCodeVersion ? `; you have ${state.catalog.claudeCodeVersion}` : ""}. Run "claude update".`);
    caution = true;
  }
  if (fam === "fable") caution = true;
  if (fam === "custom") notes.push("Any model ID or alias Claude Code accepts. A [1m] suffix is allowed.");
  if (s.planModel) notes.push(`Plan first runs on ${planLabel}. Approving the plan runs on ${modelLabel()}.`);
  if (s.planModel === "fable") caution = true;
  els.note.textContent = notes.join(" ");
  els.note.hidden = !notes.length;
  els.note.classList.toggle("caution", caution);

  // Compact label on the toolbar button.
  let label = modelLabel();
  if (s.planModel) label += ` · plans on ${planLabel}`;
  if (s.effort) label += ` · ${EFFORT_LABELS[s.effort] ?? s.effort}`;
  els.summary.textContent = label;
  els.summary.title = "Model and effort";
}

function modelLabel() {
  const s = state.settings;
  const family = familyOf(s.modelFamily);
  if (s.modelFamily === "custom") return s.modelCustom || "Custom model";
  if (family) return s.modelVersion !== "latest" ? prettyModel(s.modelVersion) : family.label;
  return "Default model";
}

// { plan: true } for plan runs: the "Plan with" model, when one is set.
export function modelChoice({ plan = false } = {}) {
  const s = state.settings;
  if (plan && s.planModel) return { model: s.planModel, effort: s.effort || undefined };
  const fam = s.modelFamily;
  let model;
  if (fam === "custom") model = s.modelCustom || undefined;
  else if (fam) model = s.modelVersion && s.modelVersion !== "latest" ? s.modelVersion : fam;
  return { model, effort: s.effort || undefined };
}

// For /model and /effort.
export function setModel(name) {
  const s = state.settings;
  const n = String(name || "").trim();
  if (!n || n === "default") { s.modelFamily = ""; s.modelVersion = "latest"; }
  else if (familyOf(n)) { s.modelFamily = n; s.modelVersion = "latest"; }
  else {
    const fam = state.catalog.families.find((f) => f.versions.some((v) => v.id === n));
    if (fam) { s.modelFamily = fam.family; s.modelVersion = n; }
    else { s.modelFamily = "custom"; s.modelCustom = n; }
  }
  persist();
  renderModelControls();
  return els.summary.textContent;
}

// For /model plan <name>. "default" or "same" goes back to the main model.
export function setPlanModel(name) {
  const n = String(name || "").trim();
  state.settings.planModel = !n || n === "default" || n === "same" ? "" : n;
  persist();
  renderModelControls();
  return state.settings.planModel ? (familyOf(n)?.label ?? prettyModel(n)) : "the same model";
}

export function setEffort(level) {
  const l = String(level || "").trim();
  if (l && !state.catalog.efforts.includes(l)) return null;
  state.settings.effort = l;
  persist();
  renderModelControls();
  return l || "default";
}

export function ranAsRequested(requested, actual) {
  const req = requested.replace(/\[1m\]$/, "");
  if (familyOf(req)) return actual.startsWith(`claude-${req}-`);
  if (!req.startsWith("claude-")) return true;
  return actual === req || (actual.startsWith(`${req}-`) && /^-\d{8}/.test(actual.slice(req.length)));
}
