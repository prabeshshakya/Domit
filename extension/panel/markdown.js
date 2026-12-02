// Markdown for assistant replies: marked for parsing, DOMPurify for safety.
// Both are vendored (MV3 extensions can't load remote code).

import { Marked } from "../vendor/marked.esm.js";
import DOMPurify from "../vendor/purify.es.mjs";

const md = new Marked({ gfm: true, breaks: false });

export function renderMarkdown(target, text) {
  const html = DOMPurify.sanitize(md.parse(String(text ?? "")), {
    FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select", "iframe"],
    FORBID_ATTR: ["style"],
  });
  target.innerHTML = html;
  enhance(target);
}

function enhance(root) {
  for (const a of root.querySelectorAll("a[href]")) {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  }
  for (const pre of root.querySelectorAll("pre")) {
    if (pre.parentElement?.classList.contains("code")) continue;
    const wrap = document.createElement("div");
    wrap.className = "code";
    const lang = /language-([\w+-]+)/.exec(pre.querySelector("code")?.className || "")?.[1];
    const head = document.createElement("div");
    head.className = "code-head";
    head.append(Object.assign(document.createElement("span"), { textContent: lang || "" }));
    const copy = Object.assign(document.createElement("button"), { type: "button", className: "copy", textContent: "Copy" });
    copy.onclick = async () => {
      await navigator.clipboard.writeText(pre.innerText);
      copy.textContent = "Copied";
      setTimeout(() => { copy.textContent = "Copy"; }, 1200);
    };
    head.append(copy);
    pre.replaceWith(wrap);
    wrap.append(head, pre);
  }
}
