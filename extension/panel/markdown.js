// Markdown for assistant replies: marked for parsing, DOMPurify for safety.
// Both are vendored (MV3 extensions can't load remote code).

import { Marked } from "../vendor/marked.esm.js";
import DOMPurify from "../vendor/purify.es.mjs";

const md = new Marked({ gfm: true, breaks: false });

export function renderMarkdown(target, text) {
  const html = DOMPurify.sanitize(md.parse(String(text ?? "")), {
    USE_PROFILES: { html: true }, // no SVG or MathML: replies don't need them, sanitizer bypasses usually do
    FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select", "iframe"],
    FORBID_ATTR: ["style"],
  });
  target.innerHTML = html;
  enhance(target);
}

function enhance(root) {
  // A remote image is a request to someone else's server, and its URL can carry data out
  // ("![](https://example.com/?q=<file contents>)"). Show a link instead; the user decides.
  for (const img of root.querySelectorAll("img")) {
    const src = img.getAttribute("src") || "";
    if (/^(data:image\/|blob:)/i.test(src)) continue;
    const label = img.getAttribute("alt") || src || "image";
    if (/^https?:\/\//i.test(src)) {
      const a = document.createElement("a");
      a.href = src;
      a.textContent = `🖼 ${label}`;
      a.title = src;
      img.replaceWith(a);
    } else {
      img.replaceWith(document.createTextNode(label));
    }
  }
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
