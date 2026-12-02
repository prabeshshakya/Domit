// Talking to the local bridge.

import { state } from "./state.js";

export function bridgeFetch(path, init = {}) {
  return fetch(state.settings.bridgeUrl + path, {
    ...init,
    headers: { "content-type": "application/json", "x-domit-token": state.settings.token, ...(init.headers || {}) },
  });
}

// JSON request that throws on HTTP errors. err.status and err.body carry the details.
export async function bridgeJson(path, init = {}) {
  const res = await bridgeFetch(path, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error || `Bridge answered ${res.status}`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

export const post = (path, body) => bridgeJson(path, { method: "POST", body: JSON.stringify(body ?? {}) });

// Reads an NDJSON stream, calling onEvent for each line. Returns the "done" event.
export async function streamNdjson(res, onEvent) {
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "", done = null;
  while (true) {
    const { value, done: end } = await reader.read();
    if (end) break;
    buf += value;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      if (ev.type === "done") done = ev; else onEvent(ev);
    }
  }
  return done;
}

export const has = (feature) => !!state.bridge?.features?.includes(feature);
