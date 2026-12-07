// Works out which project folder serves a page, from the page's origin.
//
// Order:
//   1. ~/.domit/projects.json  explicit mapping (always wins; wildcards allowed)
//   2. Detection                     local pages: the process listening on the page's port
//                                    Salesforce pages: the running Local Dev server (sf lightning dev)
//                                    then walk up to the nearest project marker
//   3. Default project               --project, or the folder the bridge was started in
//
// Detection is limited to local hosts and to folders under the allowed roots.

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const execFileP = promisify(execFile);

const MARKERS = [
  ".git", "sfdx-project.json", "package.json", "deno.json", "deno.jsonc", "Gemfile", "manage.py", "pyproject.toml",
  "requirements.txt", "composer.json", "mix.exs", "go.mod", "Cargo.toml", "pom.xml",
  "build.gradle", "build.gradle.kts", "hugo.toml", "_config.yml", "pubspec.yaml",
];
const MARKER_RE = /\.(csproj|fsproj|sln)$/;
const CACHE_MS = 10_000;

export function createResolver({ mapFile, defaultProject, roots }) {
  const cache = new Map(); // origin -> { at, value }

  async function resolve(origin) {
    let url;
    try { url = new URL(origin); } catch { return fail(`Not a page address: ${origin}`); }
    if (url.protocol === "file:") return resolveFile(url);
    if (!/^https?:$/.test(url.protocol)) return fail("Only http, https and file pages can be edited.");

    const host = url.hostname.replace(/^\[|\]$/g, "");
    const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
    const keys = [`${url.protocol}//${url.host}`, url.host, `${host}:${port}`, host];

    const platform = isSalesforceHost(host) ? "salesforce" : undefined;

    // 1. Explicit mapping. Read on every call so edits apply without a restart.
    const map = readMap(mapFile);
    const hitKey = keys.find((k) => Object.hasOwn(map, k) && map[k]) ?? Object.keys(map).find((k) => k.includes("*") && keys.some((x) => wildcard(k).test(x)));
    if (hitKey) {
      const entry = typeof map[hitKey] === "string" ? { folder: map[hitKey] } : map[hitKey] || {};
      const raw = entry.folder ?? entry.project ?? entry.path;
      if (!raw) return fail(`projects.json entry ${hitKey} has no "folder".`, url.host);
      const dir = expand(raw);
      if (!isDir(dir)) return fail(`projects.json maps ${hitKey} to ${dir}, which isn't a folder.`, url.host);
      return ok(dir, "config", `Set in projects.json for ${hitKey}`, url.host, {
        platform,
        afterEdit: typeof entry.afterEdit === "string" ? entry.afterEdit : undefined,
        afterUndo: typeof entry.afterUndo === "string" ? entry.afterUndo : undefined,
        reload: entry.reload === true,
        workspace: typeof entry.workspace === "string" ? expand(entry.workspace) : undefined,
        editor: typeof entry.editor === "string" ? entry.editor : undefined,
        mapKey: hitKey,
      });
    }

    // 2. Detection
    let reason = null;
    if (platform === "salesforce") {
      const hit = cache.get("sf-localdev");
      let found = hit && Date.now() - hit.at < CACHE_MS ? hit.value : null;
      if (!found) {
        found = await detectLocalDev().catch((err) => ({ reason: `Detection failed: ${err.message}` }));
        cache.set("sf-localdev", { at: Date.now(), value: found });
      }
      if (found.project && !underRoots(found.project, roots)) {
        reason = `Local Dev runs from ${found.project}, which is outside the allowed folders (${roots.join(", ")}). Start the bridge with --roots to allow it, or set the folder here.`;
      } else if (found.project) {
        return ok(found.project, "localdev", found.detail, url.host, { platform });
      } else {
        reason = found.reason;
      }
    } else if (isLocalHost(host)) {
      const hit = cache.get(origin);
      let found = hit && Date.now() - hit.at < CACHE_MS ? hit.value : null;
      if (!found) {
        found = await detect(port).catch((err) => ({ reason: `Detection failed: ${err.message}` }));
        cache.set(origin, { at: Date.now(), value: found });
      }
      if (found.project && !underRoots(found.project, roots)) {
        reason = `The server on port ${port} runs from ${found.project}, which is outside the allowed folders (${roots.join(", ")}). Start the bridge with --roots to allow it, or set the folder here.`;
      } else if (found.project) {
        return ok(found.project, "detected", found.detail, url.host);
      } else {
        reason = found.reason;
      }
    } else {
      reason = `${url.host} isn't a local address, so the bridge can't see which process serves it.`;
    }

    // 3. Default
    if (defaultProject) {
      return ok(defaultProject, "default", `The bridge's default project. ${reason ?? ""}`.trim(), url.host, { platform });
    }
    return fail(reason ?? "No project found.", url.host);
  }

  // A plain HTML file opened from disk. The file's own path says where it lives.
  function resolveFile(url) {
    let file;
    try { file = fileURLToPath(url); } catch { return fail(`Not a local file: ${url.href}`); }
    const folder = path.dirname(file);
    const label = path.basename(file);

    // 1. projects.json: the longest "file:<folder>" key that contains this file.
    const map = readMap(mapFile);
    const hit = Object.keys(map)
      .filter((k) => k.startsWith("file:") && isInside(folder, expand(k.slice(5))))
      .sort((a, b) => b.length - a.length)[0];
    if (hit) {
      const entry = typeof map[hit] === "string" ? { folder: map[hit] } : map[hit] || {};
      const raw = entry.folder ?? entry.project ?? entry.path;
      if (!raw) return fail(`projects.json entry ${hit} has no "folder".`, label);
      const dir = expand(raw);
      if (!isDir(dir)) return fail(`projects.json maps ${hit} to ${dir}, which isn't a folder.`, label);
      return ok(dir, "config", hit.slice(5) === folder ? "Set in projects.json for this file's folder" : `Set in projects.json for ${path.basename(hit.slice(5))}/`, label, {
        platform: "file", file,
        afterEdit: typeof entry.afterEdit === "string" ? entry.afterEdit : undefined,
        afterUndo: typeof entry.afterUndo === "string" ? entry.afterUndo : undefined,
        reload: true,
        workspace: typeof entry.workspace === "string" ? expand(entry.workspace) : undefined,
        editor: typeof entry.editor === "string" ? entry.editor : undefined,
        mapKey: hit,
      });
    }

    // 2. The nearest project marker above the file, else the file's own folder.
    const root = projectRoot(folder);
    const dir = root ?? folder;
    if (!underRoots(dir, roots)) {
      return fail(`${label} is outside the folders the bridge may pick on its own (--roots). Choose its project folder.`, label);
    }
    if (dir === os.homedir() || dir === path.parse(dir).root) {
      return fail(`${label} isn't inside a project folder. Choose the folder to edit.`, label);
    }
    return ok(dir, "file", root ? "Found from the file's location" : "The folder containing this file", label, { platform: "file", file, reload: true });
  }

  function setMapping(origin, dir) {
    const url = new URL(origin);
    const key = url.protocol === "file:" ? "file:" + path.dirname(fileURLToPath(url)) : url.host;
    if (key === "__proto__") throw new Error(`Not a page address: ${origin}`);
    const map = readMap(mapFile);
    const existing = Object.hasOwn(map, key) ? map[key] : undefined;
    if (dir) {
      const abs = expand(dir);
      if (!isDir(abs)) throw new Error(`${abs} isn't a folder.`);
      // Keep any afterEdit/reload settings the user wrote for this entry.
      map[key] = existing && typeof existing === "object" ? { ...existing, folder: abs } : abs;
    } else if (url.protocol === "file:") {
      // Remove whichever file: entry currently covers this file.
      const folder = path.dirname(fileURLToPath(url));
      for (const k of Object.keys(map)) if (k.startsWith("file:") && isInside(folder, expand(k.slice(5)))) delete map[k];
    } else {
      delete map[key];
    }
    fs.mkdirSync(path.dirname(mapFile), { recursive: true, mode: 0o700 });
    fs.writeFileSync(mapFile, JSON.stringify(map, null, 2) + "\n", { mode: 0o600 });
    cache.clear();
  }

  // Folders the user has mapped before, for the panel's "Recent folders" list.
  function mappedFolders() {
    const map = readMap(mapFile);
    const out = [];
    for (const v of Object.values(map)) {
      const raw = typeof v === "string" ? v : v?.folder ?? v?.project ?? v?.path;
      if (raw && isDir(expand(raw))) out.push(expand(raw));
    }
    return [...new Set(out)];
  }

  return { resolve, setMapping, mappedFolders, clearCache: () => cache.clear() };
}

// ---------------------------------------------------------------------------
// Detection: port -> listening process -> folder -> project root
// ---------------------------------------------------------------------------
async function detect(port) {
  const procs = await listeners(port);
  if (!procs.length) {
    return { reason: `Nothing is listening on port ${port}, or it belongs to another user. If the app runs in Docker or a VM, set the folder here.` };
  }
  for (const proc of procs) {
    for (const dir of await candidateDirs(proc.pid)) {
      const root = projectRoot(dir);
      if (root) {
        const name = proc.name ? `${proc.name}, ` : "";
        return { project: root, detail: `Found from the server on port ${port} (${name}pid ${proc.pid})` };
      }
    }
  }
  const names = procs.map((p) => p.name || `pid ${p.pid}`).join(", ");
  return { reason: `Port ${port} is served by ${names}, but its folder doesn't look like a project. This is usual for Docker, proxies and nginx-based setups like Valet or Herd. Set the folder here.` };
}

// Salesforce: the page comes from the org, but Local Dev (sf lightning dev app|site|component)
// runs on this machine from your project folder.
async function detectLocalDev() {
  const pids = await localDevProcesses();
  if (!pids.length) {
    return { reason: "This page is served by Salesforce, so the bridge can't see your local project. Start Local Dev in your project (sf lightning dev app), or set the folder here." };
  }
  const roots = new Map();
  for (const pid of pids) {
    for (const dir of await candidateDirs(pid)) {
      const root = projectRoot(dir, "sfdx-project.json");
      if (root) { if (!roots.has(root)) roots.set(root, pid); break; }
    }
  }
  if (roots.size === 1) {
    const [[project, pid]] = roots;
    return { project, detail: `Found from Local Dev (sf lightning dev, pid ${pid})` };
  }
  if (roots.size > 1) {
    return { reason: `Local Dev is running in more than one project (${[...roots.keys()].join(", ")}). Set the folder for this org here.` };
  }
  return { reason: "Local Dev is running, but not from a folder with sfdx-project.json. Set the folder here." };
}

async function localDevProcesses() {
  // The sf CLI itself ("sf lightning dev app|site|component") or the plugin's server process.
  const re = /(?:^|[\s/\\"])(?:sf|sfdx|sf\.cmd|run\.js)"?\s+lightning\s+dev\s+(?:app|site|component)\b|[\\/]plugin-lightning-dev[\\/]/;
  const pids = [];
  if (process.platform === "linux") {
    let list = [];
    try { list = fs.readdirSync("/proc").filter((d) => /^\d+$/.test(d)); } catch {}
    for (const pid of list) {
      let cmd = "";
      try { cmd = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " "); } catch { continue; }
      if (re.test(cmd)) pids.push(Number(pid));
    }
  } else if (process.platform === "darwin") {
    const out = await run("ps", ["-axo", "pid=,command="]);
    for (const line of out.split("\n")) {
      const m = /^\s*(\d+)\s+(.*)$/.exec(line);
      if (m && re.test(m[2])) pids.push(Number(m[1]));
    }
  } else if (process.platform === "win32") {
    const out = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command",
      "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine)\" }"]);
    for (const line of out.split(/\r?\n/)) {
      const [pid, cmd = ""] = line.split("\t");
      if (re.test(cmd)) pids.push(Number(pid));
    }
  }
  return pids.filter((p) => p !== process.pid);
}

async function listeners(port) {
  const found = new Map();
  if (process.platform === "win32") {
    const out = await run("netstat", ["-ano"]);
    for (const line of out.split(/\r?\n/)) {
      const m = /^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)/i.exec(line);
      if (m && Number(m[1]) === port) found.set(Number(m[2]), { pid: Number(m[2]) });
    }
    return [...found.values()];
  }
  // macOS and most Linux: lsof
  const lsof = await run("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpc"]);
  let cur = null;
  for (const line of lsof.split("\n")) {
    if (line[0] === "p") { cur = { pid: Number(line.slice(1)) }; found.set(cur.pid, cur); }
    else if (line[0] === "c" && cur) cur.name = line.slice(1);
  }
  // Linux without lsof: read /proc directly (no tools needed)
  if (!found.size && process.platform === "linux") {
    for (const proc of procListeners(port)) found.set(proc.pid, proc);
  }
  return [...found.values()];
}

// Listening sockets come from /proc/net/tcp{,6}; owning processes are found by
// matching socket inodes in /proc/<pid>/fd. Only your own processes are readable.
function procListeners(port) {
  const inodes = new Set();
  for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    let text = "";
    try { text = fs.readFileSync(file, "utf8"); } catch { continue; }
    for (const line of text.split("\n").slice(1)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 10 || cols[3] !== "0A") continue; // 0A = LISTEN
      if (parseInt(cols[1].split(":").pop(), 16) === port) inodes.add(cols[9]);
    }
  }
  if (!inodes.size) return [];
  const out = [];
  let pids = [];
  try { pids = fs.readdirSync("/proc").filter((d) => /^\d+$/.test(d)); } catch { return out; }
  for (const pid of pids) {
    let fds;
    try { fds = fs.readdirSync(`/proc/${pid}/fd`); } catch { continue; }
    for (const fd of fds) {
      let link;
      try { link = fs.readlinkSync(`/proc/${pid}/fd/${fd}`); } catch { continue; }
      const m = /^socket:\[(\d+)\]$/.exec(link);
      if (m && inodes.has(m[1])) {
        let name;
        try { name = fs.readFileSync(`/proc/${pid}/comm`, "utf8").trim(); } catch {}
        out.push({ pid: Number(pid), name });
        break;
      }
    }
  }
  return out;
}

async function candidateDirs(pid) {
  const dirs = [];
  // Working directory: the most reliable signal, since dev servers run from the project.
  if (process.platform === "linux") {
    try { dirs.push(fs.readlinkSync(`/proc/${pid}/cwd`)); } catch {}
  } else if (process.platform === "darwin") {
    const out = await run("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"]);
    const n = out.split("\n").find((l) => l.startsWith("n/"));
    if (n) dirs.push(n.slice(1));
  }
  // Command line: catches cases where cwd is unhelpful, and Windows, where cwd isn't readable.
  let cmd = "";
  if (process.platform === "linux") {
    try { cmd = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").map(quote).join(" "); } catch {}
  } else if (process.platform === "darwin") {
    cmd = await run("ps", ["-o", "command=", "-p", String(pid)]);
  } else if (process.platform === "win32") {
    cmd = await run("powershell", ["-NoProfile", "-NonInteractive", "-Command",
      `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`]);
  }
  for (const m of cmd.matchAll(/"([^"]+)"|(\S+)/g)) {
    let p = (m[1] ?? m[2]).replace(/^--?[\w-]+=/, "");
    if (!path.isAbsolute(p)) continue;
    const nm = p.split(/[\\/]node_modules[\\/]/)[0];
    if (nm !== p) { dirs.push(nm); continue; }
    try { dirs.push(fs.statSync(p).isDirectory() ? p : path.dirname(p)); } catch {}
  }
  return [...new Set(dirs)];
}

function projectRoot(start, marker) {
  const home = os.homedir();
  let dir = path.resolve(start);
  const top = path.parse(dir).root;
  while (true) {
    if (dir === home || dir === top) return null; // never treat home or / as a project
    if (/[\\/]node_modules$/.test(dir)) { dir = path.dirname(dir); continue; }
    if (marker ? fs.existsSync(path.join(dir, marker)) : hasMarker(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function hasMarker(dir) {
  if (MARKERS.some((m) => fs.existsSync(path.join(dir, m)))) return true;
  try { return fs.readdirSync(dir).some((f) => MARKER_RE.test(f)); } catch { return false; }
}

export function looksLikeProject(dir) {
  return !!dir && path.resolve(dir) !== os.homedir() && hasMarker(dir);
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
function ok(project, via, detail, host, extra = {}) {
  return { ok: true, project, projectName: path.basename(project), via, detail, host, ...extra };
}
function fail(reason, host) { return { ok: false, reason, host }; }

function isLocalHost(h) {
  return h === "localhost" || h === "::1" || /^127\.\d+\.\d+\.\d+$/.test(h) || h.endsWith(".localhost") || h.endsWith(".test");
}

export function isSalesforceHost(h) {
  return /(^|\.)(force\.com|salesforce\.com|salesforce-setup\.com|site\.com|cloudforce\.com|visualforce\.com|force\.mil)$/.test(h);
}

function wildcard(pattern) {
  const body = pattern.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*");
  return new RegExp(`^${body}$`, "i");
}

function underRoots(dir, roots) {
  const d = path.resolve(dir) + path.sep;
  return roots.some((r) => d.startsWith(path.resolve(r) + path.sep) || path.resolve(dir) === path.resolve(r));
}

export function expand(p) {
  const s = String(p).trim();
  return path.resolve(s === "~" ? os.homedir() : s.replace(/^~(?=[\\/])/, os.homedir()));
}

function isInside(dir, parent) {
  const d = path.resolve(dir), p = path.resolve(parent);
  return d === p || d.startsWith(p + path.sep);
}

function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }

function readMap(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    return raw && typeof raw === "object" ? raw : {};
  } catch { return {}; }
}

function quote(s) { return /\s/.test(s) ? `"${s}"` : s; }

async function run(cmd, argv) {
  try {
    const { stdout } = await execFileP(cmd, argv, { timeout: 4000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
    return stdout;
  } catch (err) {
    return err.stdout ?? ""; // lsof exits 1 when nothing matches
  }
}
