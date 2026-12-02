// Usage tab: tokens and cost from the bridge's usage log.

import { state } from "./state.js";
import { bridgeJson, has } from "./bridge.js";
import { $, h, formatTokens, formatCost, formatDuration, prettyModel, relativeTime, truncate } from "./util.js";
import { pageKey } from "./page.js";

const els = {};
let days = 30;
let scope = "project";
let titles = new Map(); // session id -> title, from History

export function initUsage() {
  Object.assign(els, { range: $("usage-range"), scope: $("usage-scope"), body: $("usage-body") });
  for (const b of els.range.querySelectorAll("button")) b.onclick = () => { days = Number(b.dataset.days); pressed(els.range, b); refreshUsage(); };
  for (const b of els.scope.querySelectorAll("button")) b.onclick = () => { scope = b.dataset.scope; pressed(els.scope, b); refreshUsage(); };
}

function pressed(group, btn) { for (const b of group.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b === btn)); }

export async function refreshUsage() {
  if (!state.bridge) { els.body.replaceChildren(h("p", { class: "muted pad", text: "Connect the bridge to see usage." })); return; }
  if (!has("usage")) { els.body.replaceChildren(h("p", { class: "muted pad", text: "Update the bridge to see usage." })); return; }
  const key = pageKey();
  const useProject = scope === "project" && state.project?.ok;
  try {
    const q = new URLSearchParams({ days: String(days), scope: useProject ? "project" : "all" });
    if (useProject) q.set("origin", key);
    const u = await bridgeJson(`/usage?${q}`);
    if (has("sessions") && state.project?.ok) {
      bridgeJson(`/sessions?origin=${encodeURIComponent(key)}`).then((r) => {
        titles = new Map(r.sessions.map((s) => [s.id, s.title]));
        for (const el of els.body.querySelectorAll("[data-session]")) el.textContent = titles.get(el.dataset.session) ?? el.textContent;
      }).catch(() => {});
    }
    render(u, useProject);
  } catch (err) {
    els.body.replaceChildren(h("p", { class: "bad pad", text: String(err.message || err) }));
  }
}

function render(u, useProject) {
  const t = u.totals;
  const tokensIn = t.input + t.cacheRead + t.cacheWrite;
  const cacheRate = tokensIn ? Math.round((t.cacheRead / tokensIn) * 100) : 0;
  const scopeLabel = useProject ? state.project.projectName : "all projects";
  const rangeLabel = { 1: "today", 7: "in the last 7 days", 30: "in the last 30 days", 0: "in total" }[days];

  if (!t.runs) {
    els.body.replaceChildren(h("p", { class: "muted pad", text: `No requests ${rangeLabel} for ${scopeLabel}. Usage is recorded for requests sent from this panel.` }));
    return;
  }

  const tiles = h("div", { class: "tiles" },
    tile("Cost", formatCost(t.costUsd), `${t.runs} request${t.runs === 1 ? "" : "s"}`),
    tile("Tokens in", formatTokens(tokensIn), `${cacheRate}% from cache`),
    tile("Tokens out", formatTokens(t.output), formatDuration(t.durationMs) + " total"),
    tile("Files changed", String(t.files), t.runs ? `${formatCost(t.costUsd / t.runs)} per request` : ""));

  const chart = dailyChart(u.daily);

  const byModel = table(["Model", "Requests", "Tokens", "Cost"], u.byModel.map((m) => [
    m.key === "unknown" ? "Unknown" : prettyModel(m.key), String(m.runs), formatTokens(m.input + m.cacheRead + m.cacheWrite + m.output), formatCost(m.costUsd),
  ]));

  const bySession = table(["Conversation", "Requests", "Last", "Cost"], u.bySession.map((s) => [
    h("span", { "data-session": s.key, text: titles.get(s.key) ?? (s.key === "unknown" ? "Unsaved" : truncate(s.key, 13)) }),
    String(s.runs), relativeTime(s.last), formatCost(s.costUsd),
  ]));

  const sections = [
    h("p", { class: "view-note", text: `Requests from this panel for ${scopeLabel}, ${rangeLabel}. Costs are what Claude Code reports; on a subscription they show usage, not a bill.` }),
    tiles,
  ];
  if (chart) sections.push(h("h2", { class: "sec", text: "Cost per day" }), chart);
  sections.push(h("h2", { class: "sec", text: "By model" }), byModel, h("h2", { class: "sec", text: "By conversation" }), bySession);
  if (u.byProject?.length) {
    sections.push(h("h2", { class: "sec", text: "By project" }), table(["Project", "Requests", "Cost"], u.byProject.map((p) => [
      h("span", { title: p.key, text: p.key.split(/[\\/]/).pop() }), String(p.runs), formatCost(p.costUsd),
    ])));
  }
  els.body.replaceChildren(...sections);
}

function tile(label, value, sub) {
  return h("div", { class: "tile" }, h("div", { class: "tile-label", text: label }), h("div", { class: "tile-value", text: value }), sub ? h("div", { class: "tile-sub", text: sub }) : null);
}

function table(head, rows) {
  return h("table", { class: "utable" },
    h("thead", {}, h("tr", {}, ...head.map((x, i) => h("th", { class: i ? "num" : "", text: x })))),
    h("tbody", {}, ...rows.map((r) => h("tr", {}, ...r.map((c, i) => h("td", { class: i ? "num" : "" }, c))))));
}

// Bars as plain SVG; one bar per day, height by cost.
function dailyChart(daily) {
  if (!daily?.length || daily.length < 2) return null;
  const max = Math.max(...daily.map((d) => d.costUsd));
  if (!max) return null;
  const W = 300, H = 90, gap = daily.length > 40 ? 1 : 2;
  const bw = (W - gap * (daily.length - 1)) / daily.length;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H + 14}`);
  svg.setAttribute("class", "chart");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `Cost per day, highest ${formatCost(max)}`);
  daily.forEach((d, i) => {
    const bh = d.costUsd ? Math.max(2, (d.costUsd / max) * H) : 0;
    const r = document.createElementNS(ns, "rect");
    r.setAttribute("x", (i * (bw + gap)).toFixed(2));
    r.setAttribute("y", (H - bh).toFixed(2));
    r.setAttribute("width", Math.max(1, bw).toFixed(2));
    r.setAttribute("height", bh.toFixed(2));
    r.setAttribute("rx", Math.min(2, bw / 2).toFixed(2));
    const title = document.createElementNS(ns, "title");
    title.textContent = `${d.day}: ${formatCost(d.costUsd)}, ${d.runs} request${d.runs === 1 ? "" : "s"}`;
    r.append(title);
    svg.append(r);
  });
  const label = (x, text, anchor) => {
    const t = document.createElementNS(ns, "text");
    t.setAttribute("x", x); t.setAttribute("y", H + 12); t.setAttribute("text-anchor", anchor);
    t.textContent = text;
    svg.append(t);
  };
  label(0, daily[0].day.slice(5), "start");
  label(W, daily[daily.length - 1].day.slice(5), "end");
  return h("figure", { class: "chart-wrap" }, svg, h("figcaption", { class: "muted", text: `Peak ${formatCost(max)} a day` }));
}
