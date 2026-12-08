// Shared panel state, saved settings, and a tiny event bus between modules.

export const DEFAULTS = {
  bridgeUrl: "http://127.0.0.1:7777",
  token: "",
  reload: false,
  shot: false,
  askPermissions: true,
  mode: "acceptEdits", // permission mode, see MODES
  lastMode: "acceptEdits", // the mode to go back to after a plan is approved
  sessions: {},      // project path -> current conversation id
  handedOff: {},     // session id -> true once opened in the editor
  sessionInfo: {},   // project path -> { contextTokens, model, at }
  modelFamily: "",
  modelVersion: "latest",
  modelCustom: "",
  planModel: "",     // model for plan runs; "" = same as the model above
  effort: "",
  budget: "",
  mcp: false,
};

export const FALLBACK_CATALOG = {
  claudeCodeVersion: null,
  efforts: ["low", "medium", "high", "xhigh", "max"],
  families: [
    { family: "fable", label: "Fable", versions: [] },
    { family: "opus", label: "Opus", versions: [] },
    { family: "sonnet", label: "Sonnet", versions: [] },
    { family: "haiku", label: "Haiku", versions: [] },
  ],
};

export const state = {
  settings: { ...DEFAULTS },
  catalog: FALLBACK_CATALOG,
  tab: null,          // current browser tab
  items: [],          // serialized selection from the page
  connected: false,   // content script reachable
  bridge: null,       // /health payload
  project: null,      // /resolve payload for the current tab's page
  runs: new Map(),     // project path -> run context, for every request this panel is following
  view: "chat",
  attachments: [],    // { id, name, kind: "image"|"text", dataUrl?, text?, size }
  mentions: new Set(),
  // thread ({ project, sessionId }) and lastRun ({ runId, el }) are defined by chat.js:
  // they belong to the project pane on screen.
};

// Permission modes, the same ones Claude Code cycles through with Shift+Tab.
export const MODES = [
  { id: "ask", label: "Ask", title: "Ask before edits", hint: "Claude asks before every edit and every command." },
  { id: "acceptEdits", label: "Accept edits", title: "Accept edits", hint: "Claude edits files on its own and asks before commands." },
  { id: "plan", label: "Plan", title: "Plan first", hint: "Claude proposes a plan and changes nothing until you approve it." },
  { id: "auto", label: "Auto", title: "Auto", hint: "Claude Code's safety check approves routine actions and blocks risky ones. Your Ask and Deny rules still apply." },
];
export const modeInfo = (id) => MODES.find((m) => m.id === id) ?? MODES[1];

// Switch mode (and remember it). Leaving Plan remembers where to come back to.
export function setMode(id) {
  const m = modeInfo(id);
  if (m.id !== "plan") state.settings.lastMode = m.id;
  state.settings.mode = m.id;
  persist();
  emit("mode");
  return m;
}

// "/mode edits", "auto", "plan", "ask", "default"…
export function parseMode(word) {
  const w = String(word ?? "").toLowerCase().replace(/[\s_-]/g, "");
  if (!w) return null;
  if (["edits", "accept", "acceptedits", "default", "normal"].includes(w)) return "acceptEdits";
  return MODES.find((m) => m.id.toLowerCase() === w || m.label.toLowerCase().replace(/\s/g, "") === w)?.id ?? null;
}

export async function loadSettings() {
  const saved = await chrome.storage.local.get(Object.keys(DEFAULTS));
  state.settings = { ...DEFAULTS, ...saved };
  if (!MODES.some((m) => m.id === state.settings.mode)) state.settings.mode = "acceptEdits";
}

export function persist() { return chrome.storage.local.set(state.settings); }

const bus = new EventTarget();
export const emit = (name, detail) => bus.dispatchEvent(new CustomEvent(name, { detail }));
export const on = (name, fn) => bus.addEventListener(name, (e) => fn(e.detail));

export const EDITOR_NAMES = { vscode: "VS Code", insiders: "VS Code Insiders", cursor: "Cursor", windsurf: "Windsurf" };
export const editorName = () => EDITOR_NAMES[state.project?.editor] ?? "VS Code";
export const currentSession = () => (state.project?.ok ? state.settings.sessions?.[state.project.project] : undefined);

// Is a request running in this project (by default the current page's)?
export const isRunning = (project = state.project?.ok ? state.project.project : null) => !!project && state.runs.has(project);
