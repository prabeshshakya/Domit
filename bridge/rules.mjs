// Permission rules ("Always allow"), and the quoting used wherever a value ends up
// on a command line. Kept apart from server.mjs so they can be tested on their own.

import os from "node:os";
import path from "node:path";

// A rule is a tool name, plus a command prefix for Bash ("npm test", "git push origin").
// Prefixes end up in --allowedTools, so they are limited to plain words (at most four).
const TOOL_RE = /^[\w.-]+$/;
const PREFIX_RE = /^[\w.@:/=+-]+( [\w.@:/=+-]+){0,3}$/;
// Anything that lets one command line run a second command, or redirect output.
const SHELL_CONTROL_RE = /[;&|<>$()`\n\r]/;

// Returns null when no safe rule can be made: the caller then allows just this once.
export function ruleFor(tool, input = {}) {
  if (!TOOL_RE.test(String(tool))) return null;
  if (tool !== "Bash") return { tool };
  if (typeof input.command !== "string") return null;
  const words = input.command.trim().split(/\s+/);
  const prefix = words[1] && !words[1].startsWith("-") ? `${words[0]} ${words[1]}` : words[0];
  return PREFIX_RE.test(prefix) ? { tool, prefix } : null;
}

export function validRule(rule) {
  return !!rule && typeof rule.tool === "string" && TOOL_RE.test(rule.tool) &&
    (rule.prefix === undefined || (typeof rule.prefix === "string" && PREFIX_RE.test(rule.prefix)));
}

export function ruleMatches(rule, tool, input = {}) {
  if (rule.tool !== tool) return false;
  if (!rule.prefix) return true;
  const cmd = String(input.command ?? "").trim();
  // "npm test; curl … | sh" starts with an allowed prefix but is not that command: ask.
  if (SHELL_CONTROL_RE.test(cmd)) return false;
  return cmd === rule.prefix || cmd.startsWith(rule.prefix + " ");
}

export function ruleToAllowed(rule) { return rule.prefix ? `${rule.tool}(${rule.prefix}:*)` : rule.tool; }

// Rules typed by the user, in Claude Code's own syntax: "WebFetch", "Bash(npm test:*)".
// "Bash(npm test)" and "Bash(npm test *)" mean the same prefix. Returns null if it isn't one.
export function parseRule(text) {
  const t = String(text ?? "").trim();
  const m = /^([\w.-]+)(?:\((.*)\))?$/.exec(t);
  if (!m) return null;
  if (m[2] === undefined) return validRule({ tool: m[1] }) ? { tool: m[1] } : null;
  if (m[1] !== "Bash") return null; // path and domain patterns: not supported here yet
  const prefix = m[2].trim().replace(/(:\*|\s+\*)$/, "").trim().replace(/\s+/g, " ");
  const rule = { tool: m[1], prefix };
  return validRule(rule) ? rule : null;
}

// For Ask and Deny rules: true if any part of the command starts with the prefix, so
// "cd x && git push" still counts as git push. Erring toward a match is the safe side here.
export function ruleHits(rule, tool, input = {}) {
  if (rule.tool !== tool) return false;
  if (!rule.prefix) return true;
  const parts = String(input.command ?? "").split(/[;&|\n\r`]+|\$\(|\(|\)/).map((p) => p.trim().replace(/^(sudo|env|command|exec|nohup|time)\s+/, ""));
  return parts.some((p) => p === rule.prefix || p.startsWith(rule.prefix + " "));
}

// Places the agent has no business in, whatever a page or a file tells it: the bridge's
// own settings (projects.json holds commands the bridge runs) and credential stores.
// Deny rules win over --allowedTools. An Edit rule covers Write and MultiEdit too.
export function denyRules(stateDir, home = os.homedir()) {
  const secrets = [".ssh", ".aws", ".gnupg", ".kube", ".docker", ".config/gh", ".config/gcloud", ".azure"];
  const secretFiles = [".netrc", ".npmrc", ".pypirc", ".git-credentials", ".claude/.credentials.json"];
  const startup = [".zshrc", ".zshenv", ".zprofile", ".bashrc", ".bash_profile", ".profile", ".gitconfig"];
  const rules = [];
  const state = rulePath(stateDir, home);
  if (state) rules.push(`Read(${state}/**)`, `Edit(${state}/**)`);
  for (const d of secrets) rules.push(`Read(~/${d}/**)`, `Edit(~/${d}/**)`);
  for (const f of secretFiles) rules.push(`Read(~/${f})`, `Edit(~/${f})`);
  for (const f of startup) rules.push(`Edit(~/${f})`);
  return rules;
}

// Claude Code's path syntax: ~/x is under home, //x is absolute.
function rulePath(dir, home) {
  const rel = path.relative(home, dir);
  if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) return "~/" + rel.split(path.sep).join("/");
  if (/[()]/.test(dir)) return null;
  return process.platform === "win32" ? null : "/" + dir;
}

// Windows runs the agent and the editor through cmd.exe, which treats & | < > ^ ( ) as syntax
// unless they are inside quotes.
export function winQuote(a) {
  const s = String(a);
  return /^[\w\-.:/\\=,@+]+$/.test(s) ? s : `"${s.replace(/"/g, '\\"')}"`;
}

// After-edit commands. Placeholders: {files} and {dirs} expand to quoted paths relative
// to the project. {files:--source-dir} repeats the flag before each path:
// --source-dir 'a' --source-dir 'b'
export function expandHook(template, files, platform = process.platform) {
  const q = (f) => (platform === "win32" ? `"${f}"` : `'${f.replace(/'/g, "'\\''")}'`);
  const plain = (f) => (f.startsWith("-") ? `./${f}` : f); // never let a file name read as a flag
  const dirs = [...new Set(files.map((f) => path.dirname(f)))];
  return template.replace(/\{(files|dirs)(?::([^}]+))?\}/g, (_, kind, flag) =>
    (kind === "files" ? files : dirs).map((x) => (flag ? `${flag} ` : "") + q(plain(x))).join(" "));
}
