// Token and cost records, one line per finished request, in ~/.domit/usage.jsonl.
// The panel's Usage tab reads aggregates from here.

import fs from "node:fs";
import path from "node:path";

const DAY = 24 * 60 * 60 * 1000;

// Which model answered a run. The last main-thread assistant message wins: on --resume,
// the result's modelUsage can include models from earlier turns in the conversation, so
// it is only a fallback (the key with the most output tokens).
export function answeringModel(lastMainModel, modelUsage) {
  if (lastMainModel) return lastMainModel;
  const usage = modelUsage ?? {};
  return Object.keys(usage).sort((a, b) => (usage[b]?.outputTokens ?? 0) - (usage[a]?.outputTokens ?? 0))[0] ?? null;
}

export function createUsageLog(stateDir) {
  const file = path.join(stateDir, "usage.jsonl");

  function record(r) {
    const row = {
      at: Date.now(),
      project: r.project,
      sessionId: r.sessionId ?? null,
      model: r.model ?? null,
      input: num(r.inputTokens),
      cacheRead: num(r.cacheReadTokens),
      cacheWrite: num(r.cacheWriteTokens),
      output: num(r.outputTokens),
      costUsd: Number(r.costUsd) || 0,
      durationMs: num(r.durationMs),
      ok: !!r.ok,
      files: num(r.files),
    };
    try {
      fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      fs.appendFileSync(file, JSON.stringify(row) + "\n", { mode: 0o600 });
    } catch {}
    return row;
  }

  function rows() {
    let text = "";
    try { text = fs.readFileSync(file, "utf8"); } catch { return []; }
    const out = [];
    for (const line of text.split("\n")) {
      if (!line) continue;
      try { out.push(JSON.parse(line)); } catch {}
    }
    return out;
  }

  // scope: "project" (only this project) or "all". days: 1, 7, 30 or 0 for all time.
  function summary({ project, scope = "project", days = 30, sessionId } = {}) {
    const now = Date.now();
    const all = rows().filter((r) => scope === "all" || !project || r.project === project);
    const since = days > 0 ? startOfDay(now) - (days - 1) * DAY : 0;
    const inRange = all.filter((r) => r.at >= since);

    const total = (list) => list.reduce((a, r) => ({
      runs: a.runs + 1,
      costUsd: a.costUsd + r.costUsd,
      input: a.input + r.input,
      cacheRead: a.cacheRead + r.cacheRead,
      cacheWrite: a.cacheWrite + r.cacheWrite,
      output: a.output + r.output,
      durationMs: a.durationMs + r.durationMs,
      files: a.files + (r.files || 0),
    }), { runs: 0, costUsd: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, durationMs: 0, files: 0 });

    const group = (list, key) => {
      const m = new Map();
      for (const r of list) {
        const k = key(r) ?? "unknown";
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(r);
      }
      return [...m.entries()].map(([k, l]) => ({ key: k, last: Math.max(...l.map((r) => r.at)), ...total(l) }))
        .sort((a, b) => b.costUsd - a.costUsd);
    };

    const daily = [];
    const nDays = days > 0 ? days : Math.min(90, Math.max(1, Math.ceil((now - (all[0]?.at ?? now)) / DAY) + 1));
    for (let i = nDays - 1; i >= 0; i--) {
      const start = startOfDay(now) - i * DAY;
      const list = all.filter((r) => r.at >= start && r.at < start + DAY);
      daily.push({ day: localDay(start), ...total(list) });
    }

    return {
      range: { days, since },
      totals: total(inRange),
      today: total(all.filter((r) => r.at >= startOfDay(now))),
      session: sessionId ? total(all.filter((r) => r.sessionId === sessionId)) : null,
      byModel: group(inRange, (r) => r.model),
      bySession: group(inRange, (r) => r.sessionId).slice(0, 25),
      byProject: scope === "all" ? group(inRange, (r) => r.project).slice(0, 25) : undefined,
      daily,
    };
  }

  return { record, summary };
}

function localDay(t) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function startOfDay(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
function num(n) { return Number.isFinite(Number(n)) ? Number(n) : 0; }
