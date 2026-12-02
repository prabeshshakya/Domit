// File list for @-mentions in the panel: git's view of the project (tracked plus
// untracked, minus ignored), or a bounded walk when the folder isn't a git repo.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";

const execFileP = promisify(execFile);
const CACHE_MS = 30_000;
const MAX_FILES = 50_000;
const SKIP = new Set(["node_modules", ".git", "dist", "build", "out", ".next", ".nuxt", ".svelte-kit", ".output", "coverage", "vendor", ".venv", "venv", "__pycache__", ".cache", "target", ".sfdx", ".sf"]);

const cache = new Map(); // project -> { at, files }

export async function listFiles(project) {
  const hit = cache.get(project);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.files;
  let files;
  try {
    const { stdout } = await execFileP("git", ["ls-files", "-co", "--exclude-standard", "-z"], { cwd: project, maxBuffer: 128 * 1024 * 1024 });
    files = stdout.split("\0").filter(Boolean).slice(0, MAX_FILES);
  } catch {
    files = walk(project);
  }
  cache.set(project, { at: Date.now(), files });
  return files;
}

export async function searchFiles(project, query, limit = 30) {
  const files = await listFiles(project);
  const q = String(query || "").toLowerCase().replace(/\s+/g, "");
  if (!q) {
    return files.filter((f) => !f.includes("/")).concat(files.filter((f) => f.includes("/"))).slice(0, limit);
  }
  const scored = [];
  for (const f of files) {
    const s = score(f, q);
    if (s > 0) scored.push([s, f]);
  }
  scored.sort((a, b) => b[0] - a[0] || a[1].length - b[1].length);
  return scored.slice(0, limit).map(([, f]) => f);
}

// Subsequence match, rewarding hits in the file name, at word starts and in a row.
function score(file, q) {
  const lower = file.toLowerCase();
  const base = lower.slice(lower.lastIndexOf("/") + 1);
  if (base === q) return 1000;
  const stem = base.includes(".") ? base.slice(0, base.lastIndexOf(".")) : base;
  if (stem === q) return 900 - lower.length / 100;
  if (base.startsWith(q)) return 800 - base.length;
  const sub = lower.indexOf(q);
  if (sub >= 0) return 600 - sub - (base.includes(q) ? 0 : 100);
  let s = 0, i = 0, run = 0, last = -2;
  for (let j = 0; j < lower.length && i < q.length; j++) {
    if (lower[j] !== q[i]) continue;
    run = j === last + 1 ? run + 1 : 1;
    s += 1 + run * 2 + (j === 0 || "/-_.".includes(lower[j - 1]) ? 5 : 0);
    last = j;
    i++;
  }
  return i === q.length ? s : 0;
}

function walk(root) {
  const out = [];
  const stack = [""];
  while (stack.length && out.length < MAX_FILES) {
    const rel = stack.pop();
    let entries;
    try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (e.name.startsWith(".") && e.name !== ".github") continue;
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { if (!SKIP.has(e.name)) stack.push(p); }
      else if (e.isFile()) out.push(p);
    }
  }
  return out.sort();
}
