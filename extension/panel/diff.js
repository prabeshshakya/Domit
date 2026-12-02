// Changed files after an edit: expandable unified diffs with Revert per file.

import { bridgeJson } from "./bridge.js";
import { h } from "./util.js";
import { pageKey } from "./page.js";

const STATUS = { A: "Added", M: "Modified", D: "Deleted", T: "Type changed" };

// files: [{ status, file }]. onRevert(fileList) → Promise<{ restored, removed, remaining }|null>
export function renderChanges({ runId, files, onRevert }) {
  const root = h("div", { class: "changes" });
  const list = h("ul", { class: "change-list" });
  let diffs = null; // fetched once, on first expand

  const head = h("div", { class: "changes-head" },
    h("span", { text: `Changed ${files.length} file${files.length === 1 ? "" : "s"}` }));
  if (runId && onRevert && files.length > 1) {
    head.append(h("button", { type: "button", class: "link", text: "Revert all", onclick: async () => {
      const r = await onRevert(null);
      if (r) markReverted(files.map((f) => f.file));
    } }));
  }
  root.append(head, list);

  const rows = new Map();
  for (const f of files) {
    const body = h("div", { class: "diff-body" });
    const det = h("details", { class: "change" },
      h("summary", {},
        h("span", { class: `st st-${f.status}`, text: f.status, title: STATUS[f.status] ?? f.status }),
        h("span", { class: "fname", text: f.file, title: f.file }),
        h("span", { class: "counts" })),
      body);
    det.addEventListener("toggle", async () => {
      if (!det.open || body.dataset.loaded) return;
      body.dataset.loaded = "1";
      body.replaceChildren(h("p", { class: "muted", text: "Loading diff…" }));
      try {
        diffs ??= runId ? (await bridgeJson(`/diff?origin=${encodeURIComponent(pageKey())}&runId=${encodeURIComponent(runId)}`)).files : [];
        const d = diffs.find((x) => x.file === f.file);
        body.replaceChildren(d ? renderPatch(d) : h("p", { class: "muted", text: "No diff available (the edit may have been reverted)." }));
        if (d) det.querySelector(".counts").replaceChildren(...counts(d.patch));
      } catch (err) {
        body.replaceChildren(h("p", { class: "bad", text: String(err.message || err) }));
        delete body.dataset.loaded;
      }
    });
    const actions = h("div", { class: "change-actions" });
    if (runId && onRevert) {
      actions.append(h("button", { type: "button", class: "mini", text: "Revert", title: `Restore ${f.file} to how it was before this edit`, onclick: async (e) => {
        e.target.disabled = true;
        const r = await onRevert([f.file]);
        e.target.disabled = false;
        if (r) markReverted([f.file]);
      } }));
    }
    const li = h("li", {}, det, actions);
    rows.set(f.file, li);
    list.append(li);
  }

  function markReverted(names) {
    for (const n of names) {
      const li = rows.get(n);
      if (!li) continue;
      li.classList.add("reverted");
      li.querySelector(".change-actions").replaceChildren(h("span", { class: "muted", text: "Reverted" }));
    }
    if ([...rows.values()].every((li) => li.classList.contains("reverted"))) head.querySelector("button")?.remove();
  }

  // Open the first diff programmatically (for /diff).
  root.expand = () => { const d = root.querySelector("details.change"); if (d) d.open = true; root.scrollIntoView({ block: "nearest" }); };
  return root;
}

function counts(patch) {
  let add = 0, del = 0;
  for (const line of patch.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) add++;
    else if (line.startsWith("-") && !line.startsWith("---")) del++;
  }
  return [h("span", { class: "add", text: `+${add}` }), h("span", { class: "del", text: `−${del}` })];
}

export function renderPatch(d) {
  if (d.binary) return h("p", { class: "muted", text: "Binary file changed." });
  if (!d.patch.trim()) return h("p", { class: "muted", text: "No textual changes." });
  const table = h("table", { class: "diff" });
  let oldNo = 0, newNo = 0;
  for (const line of d.patch.split("\n")) {
    if (/^(diff --git|index |--- |\+\+\+ |new file mode|deleted file mode|similarity|rename )/.test(line)) continue;
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (hunk) {
      oldNo = Number(hunk[1]); newNo = Number(hunk[2]);
      table.append(h("tr", { class: "hunk" }, h("td", { colspan: 3, text: line })));
      continue;
    }
    if (line === "" || line.startsWith("\\")) continue; // trailing newline, "\ No newline at end of file"
    const kind = line[0] === "+" ? "add" : line[0] === "-" ? "del" : "ctx";
    const text = line.slice(1);
    table.append(h("tr", { class: kind },
      h("td", { class: "ln", text: kind === "add" ? "" : String(oldNo) }),
      h("td", { class: "ln", text: kind === "del" ? "" : String(newNo) }),
      h("td", { class: "code-line", text: text || " " })));
    if (kind !== "add") oldNo++;
    if (kind !== "del") newNo++;
  }
  const wrap = h("div", { class: "diff-scroll" }, table);
  if (d.truncated) wrap.append(h("p", { class: "muted", text: "Diff truncated." }));
  return wrap;
}
