// Shared panel state, saved settings, and a tiny event bus between modules.

export const DEFAULTS = {
  bridgeUrl: "http://127.0.0.1:7777",
  token: "",
  reload: false,
  shot: false,
  askPermissions: true,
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
  plan: false,        // plan first
  attachments: [],    // { id, name, kind: "image"|"text", dataUrl?, text?, size }
  mentions: new Set(),
  // thread ({ project, sessionId }) and lastRun ({ runId, el }) are defined by chat.js:
  // they belong to the project pane on screen.
};

export async function loadSettings() {
  const saved = await chrome.storage.local.get(Object.keys(DEFAULTS));
  state.settings = { ...DEFAULTS, ...saved };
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
