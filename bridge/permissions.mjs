// Permission rules per project, the way Claude Code keeps them in a project's settings:
// allow (runs without asking), ask (always asks, even in Auto) and deny (never runs).
// Stored in <state>/permissions.json as { "<project path>": { allow: [], ask: [], deny: [] } }.

import fs from "node:fs";
import path from "node:path";
import { validRule, ruleToAllowed } from "./rules.mjs";

export const RULE_LISTS = ["allow", "ask", "deny"];

export function createPermissionStore(stateDir) {
  const file = path.join(stateDir, "permissions.json");

  function readAll() {
    try {
      const all = JSON.parse(fs.readFileSync(file, "utf8"));
      return all && typeof all === "object" && !Array.isArray(all) ? all : {};
    } catch { return {}; }
  }

  function get(project) {
    const all = readAll();
    const entry = Object.hasOwn(all, project) ? all[project] : null;
    const out = {};
    for (const k of RULE_LISTS) out[k] = clean(Array.isArray(entry?.[k]) ? entry[k] : []);
    return out;
  }

  // lists: any of allow/ask/deny; the ones left out keep their saved value.
  function set(project, lists) {
    if (!project || project === "__proto__") throw new Error("Bad project");
    const all = readAll();
    const next = { ...get(project) };
    for (const k of RULE_LISTS) if (Array.isArray(lists[k])) next[k] = clean(lists[k]);
    // One rule lives in one list: deny beats ask beats allow.
    const key = (r) => ruleToAllowed(r);
    const denied = new Set(next.deny.map(key));
    next.ask = next.ask.filter((r) => !denied.has(key(r)));
    const asked = new Set(next.ask.map(key));
    next.allow = next.allow.filter((r) => !denied.has(key(r)) && !asked.has(key(r)));
    if (RULE_LISTS.every((k) => !next[k].length)) delete all[project];
    else all[project] = next;
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, JSON.stringify(all, null, 2) + "\n", { mode: 0o600 });
    return next;
  }

  // Adding a rule to one list takes it out of the others.
  function add(project, list, rule) {
    const cur = get(project);
    const k = ruleToAllowed(rule);
    const lists = {};
    for (const l of RULE_LISTS) lists[l] = cur[l].filter((r) => ruleToAllowed(r) !== k);
    lists[list].push(rule);
    return set(project, lists);
  }

  return { get, set, add };
}

function clean(rules) {
  const seen = new Set();
  return rules.filter((r) => {
    if (!validRule(r)) return false;
    const k = ruleToAllowed(r);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).map((r) => (r.prefix ? { tool: r.tool, prefix: r.prefix } : { tool: r.tool }));
}
