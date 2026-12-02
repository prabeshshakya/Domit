// Opens the operating system's own folder dialog and returns the chosen path.
// Browsers can't reveal real folder paths, so the bridge does this for the panel.
//
//   macOS    osascript "choose folder"
//   Linux    zenity, then kdialog
//   Windows  PowerShell FolderBrowserDialog
//
// Resolves { path } or { cancelled: true }, or rejects when no dialog is available.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";

export async function pickFolder({ prompt = "Choose the project folder", start } = {}) {
  const from = start && isDir(start) ? start : os.homedir();
  if (process.platform === "darwin") return mac(prompt, from);
  if (process.platform === "win32") return windows(prompt, from);
  return linux(prompt, from);
}

async function mac(prompt, start) {
  // Values travel through argv, never through the script text.
  const script = `on run argv
  tell application "System Events" to activate
  set p to POSIX path of (choose folder with prompt (item 1 of argv) default location (POSIX file (item 2 of argv)))
  return p
end run`;
  const r = await run("osascript", ["-e", script, prompt, start]);
  if (r.code !== 0) {
    if (/-128|User canceled/i.test(r.stderr)) return { cancelled: true };
    throw new Error(r.stderr.trim() || "The folder dialog failed.");
  }
  return { path: trimSlash(r.stdout.trim()) };
}

async function linux(prompt, start) {
  const attempts = [
    ["zenity", ["--file-selection", "--directory", `--title=${prompt}`, `--filename=${start.replace(/\/?$/, "/")}`]],
    ["kdialog", ["--getexistingdirectory", start, "--title", prompt]],
  ];
  for (const [cmd, argv] of attempts) {
    const r = await run(cmd, argv);
    if (r.missing) continue;
    if (r.code === 0 && r.stdout.trim()) return { path: trimSlash(r.stdout.trim()) };
    return { cancelled: true }; // both exit 1 on Cancel
  }
  throw new Error("No folder dialog is available (install zenity or kdialog). Paste the path instead.");
}

async function windows(prompt, start) {
  const ps = `Add-Type -AssemblyName System.Windows.Forms
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = $env:DOMIT_PROMPT
$d.SelectedPath = $env:DOMIT_START
$d.ShowNewFolderButton = $false
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
if ($d.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }`;
  const r = await run("powershell", ["-NoProfile", "-NonInteractive", "-STA", "-Command", ps], {
    env: { ...process.env, DOMIT_PROMPT: prompt, DOMIT_START: start },
  });
  if (r.missing) throw new Error("PowerShell isn't available. Paste the path instead.");
  if (r.code !== 0) throw new Error(r.stderr.trim() || "The folder dialog failed.");
  return r.stdout.trim() ? { path: r.stdout.trim() } : { cancelled: true };
}

function run(cmd, argv, opts = {}) {
  return new Promise((resolve) => {
    let stdout = "", stderr = "";
    const child = spawn(cmd, argv, { windowsHide: false, ...opts });
    const timer = setTimeout(() => child.kill(), 10 * 60 * 1000);
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", (err) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: String(err.message), missing: err.code === "ENOENT" }); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

function trimSlash(p) { return p.length > 1 ? p.replace(/[\\/]+$/, "") : p; }
function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }
