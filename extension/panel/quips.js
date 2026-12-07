// Gentle ribbing for people trying to edit live sites (google.com and friends) that have no local code.

import { state } from "./state.js";

// Same rule as the bridge's isLocalHost (bridge/resolve.mjs).
function isLocalHost(h) {
  return h === "localhost" || h === "::1" || /^127\.\d+\.\d+\.\d+$/.test(h) || h.endsWith(".localhost") || h.endsWith(".test");
}

function webHost(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return null;
    return u.hostname.replace(/^\[|\]$/g, "");
  } catch { return null; }
}

// A public web page that nothing maps to a local folder: it was neither set by the user,
// found by Local Dev, nor detected from a local port.
export function isLiveSite(url = state.tab?.url, project = state.project) {
  const host = webHost(url);
  if (!host || isLocalHost(host)) return false;
  return !project?.ok || project.via === "default";
}

export function liveHost(url = state.tab?.url) {
  try { return new URL(url).host; } catch { return "this site"; }
}

const SITES = [
  [/(^|\.)google\.[a-z.]+$/, [
    "Bold move, editing Google. Their engineers might notice.",
    "Rearranging Google's homepage? It's one box and two buttons. They've thought about it.",
  ]],
  [/(^|\.)youtube\.com$/, ["Tweaking YouTube? The algorithm doesn't take pull requests from strangers."]],
  [/(^|\.)(facebook|fb)\.com$/, ["Moving Zuck's buttons around? Tempting, but that source lives in Menlo Park, not on your laptop."]],
  [/(^|\.)instagram\.com$/, ["No filter can fix this: Instagram's code isn't on your machine."]],
  [/(^|\.)(x|twitter)\.com$/, ["Editing X? Even its owner needs a deploy for that."]],
  [/(^|\.)linkedin\.com$/, ["Thrilled to announce… that DOMit can't edit LinkedIn. Agree?"]],
  [/(^|\.)amazon\.[a-z.]+$/, ["Adding \"Edit Amazon\" to cart… out of stock. Their code ships from their warehouse, not yours."]],
  [/(^|\.)github\.com$/, ["You can fork the repo, but not github.com itself."]],
  [/(^|\.)wikipedia\.org$/, ["Wikipedia already has an Edit button for this. DOMit is for code you actually own."]],
  [/(^|\.)reddit\.com$/, ["Redesigning Reddit? r/mildlyinfuriating will have opinions, and you won't have the repo."]],
  [/(^|\.)netflix\.com$/, ["Still watching? Because nothing's getting edited. Netflix's code isn't on your laptop."]],
  [/(^|\.)apple\.com$/, ["Apple doesn't let you change the battery, let alone their website."]],
  [/(^|\.)(microsoft|bing|live|office)\.com$/, ["It looks like you're trying to edit Microsoft. Would you like help with that? (You can't.)"]],
  [/(^|\.)(chatgpt|openai)\.com$/, ["Redecorating the neighbours' place? Cheeky. Their code isn't here either."]],
  [/(^|\.)(claude\.ai|anthropic\.com)$/, ["Nice try. Claude can't renovate its own house from your browser."]],
];

const GENERIC = [
  "{host} is live on the internet. DOMit can only edit code that lives on your machine.",
  "Unless {host}'s repo is hiding on your laptop, there's nothing here for Claude to edit.",
  "Editing {host} from here would be quite the hack. The polite kind needs its source code.",
  "Claude is good, but not \"edit a stranger's production site\" good. {host}'s code isn't local.",
  "That's {host}, live and in production. DOMit works on your copy, not theirs.",
];

// Stable per host, so the line doesn't change every time the panel re-renders.
function pick(list, key) {
  let n = 0;
  for (const c of key) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return list[n % list.length];
}

export function quip(host = liveHost()) {
  const name = String(host).replace(/:\d+$/, "").toLowerCase();
  const site = SITES.find(([re]) => re.test(name));
  return pick(site ? site[1] : GENERIC, name).replaceAll("{host}", host);
}
