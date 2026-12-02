// Builds the request sent to the coding agent. Plain Markdown, so the same text
// works when copied into any agent (Claude Code, Cursor, Copilot, …).

export const CONTEXT_MARKER = "<!-- domit-context -->";

// A chat message for the bridge: what the user typed first, then (after the marker)
// the context the panel adds. History shows only the part before the marker.
export function buildMessage({ request, items, page, mentions = [], firstInChat = false }) {
  const ctx = [];
  if (items.length || firstInChat) {
    ctx.push("## Page");
    ctx.push(`- URL: ${page.url}`);
    if (page.title) ctx.push(`- Title: ${page.title}`);
    if (page.viewport) ctx.push(`- Viewport: ${page.viewport}`);
    ctx.push("");
  }
  if (items.length) {
    ctx.push(`## Selected in the page (${items.length})`);
    ctx.push("The message may refer to these as [1], [2] and so on.");
    ctx.push("");
    for (const item of items) ctx.push(...(item.kind === "text" ? textItem(item) : elementItem(item, false)), "");
  }
  if (mentions.length) {
    ctx.push("## Referenced files");
    ctx.push("The user mentioned these project files with @. Read them.");
    for (const m of mentions) ctx.push(`- \`${m}\``);
    ctx.push("");
  }
  if (items.length) ctx.push(...findingSource(items));
  if (!ctx.length) return request.trim();
  return `${request.trim()}\n\n${CONTEXT_MARKER}\n${ctx.join("\n").trim()}\n`;
}

export function buildPrompt({ request, items, page, compact = false }) {
  const out = [];
  out.push("# Change request from the browser");
  out.push("");
  out.push("## What to change");
  out.push(request.trim());
  out.push("");
  out.push("## Page");
  out.push(`- URL: ${page.url}`);
  if (page.title) out.push(`- Title: ${page.title}`);
  if (page.viewport) out.push(`- Viewport: ${page.viewport}`);
  out.push("");

  if (!items.length) {
    out.push("No elements were selected; the request applies to the page above.");
  } else {
    out.push(`## Selected in the page (${items.length})`);
    out.push("The request may refer to these as [1], [2] and so on.");
    out.push("");
    for (const item of items) out.push(...(item.kind === "text" ? textItem(item) : elementItem(item, compact)), "");
  }

  out.push(...findingSource(items));
  return out.join("\n");
}

function findingSource(items) {
  const out = [];
  const lightning = items.some((i) => ((i.kind === "text" ? i.desc.container : i.desc).sourceHints?.frameworks ?? []).some((f) => /Lightning|LWC/.test(f)));
  out.push("## Finding the source");
  if (lightning) {
    out.push("This is a Salesforce Lightning page. An LWC tag like <c-request-list> is the component folder lwc/requestList/ (namespace prefix, then the name in kebab case). Tags starting with lightning-, force-, records- and similar are Salesforce base components and can't be edited: change how your component uses them, or use SLDS styling hooks. Style LWC with the component's own .css file, SLDS utility classes or styling hooks; styles can't reach into child components.");
    out.push("");
  }
  out.push([
    "1. Use exact source hints first (file and line). Hints marked approximate point near the right place.",
    "2. Otherwise search the codebase for distinctive text, authored class names, ids, data-testid, aria-label or other attribute values shown above. Ignore hashed or generated class names.",
    "3. The markup may come from a component, a template, a CMS or CMS-like content file, or a loop over data. If the text lives in data (JSON, i18n/locale files, Markdown), edit it there.",
    "4. For style changes, edit wherever the project defines that style: utility classes in markup, a stylesheet, CSS Modules, CSS-in-JS, or design tokens. Prefer existing tokens and variables over new hard-coded values.",
  ].join("\n"));
  return out;
}

function elementItem(item, compact) {
  const d = item.desc;
  const lines = [`### [${item.ref}] ${d.label}`];
  lines.push(...hintLines(d.sourceHints));
  lines.push(`- Selector: \`${d.selector}\``);
  if (d.shadowHost) lines.push(`- Inside the shadow DOM of <${d.shadowHost}>`);
  if (d.ancestors?.length) lines.push(`- Ancestors: ${d.ancestors.join(" > ")}`);
  if (d.classes?.authored?.length) lines.push(`- Classes: ${d.classes.authored.map((c) => `\`${c}\``).join(" ")}`);
  for (const g of d.classes?.generated ?? []) lines.push(`- Generated class \`${g.cls}\`: ${g.note}`);
  const attrs = Object.entries(d.attributes ?? {}).filter(([k]) => k !== "id");
  if (attrs.length) lines.push(`- Attributes: ${attrs.map(([k, v]) => `${k}="${v}"`).join(", ")}`);
  if (d.text) lines.push(`- Text: "${d.text}"`);
  lines.push(`- Size: ${d.box.w}×${d.box.h}px at (${d.box.x}, ${d.box.y}) in the page`);
  if (compact) return lines; // links have a length limit: keep what finds the source, drop styling detail
  if (d.styles && Object.keys(d.styles).length) {
    lines.push(`- Computed styles: ${Object.entries(d.styles).map(([k, v]) => `${k}: ${v}`).join("; ")}`);
  }
  if (d.pseudo) {
    for (const [p, v] of Object.entries(d.pseudo)) lines.push(`- ${p}: content ${v.content}, color ${v.color}, font-size ${v["font-size"]}`);
  }
  if (d.cssRules?.length) {
    lines.push("- Matching CSS rules (later ones usually win):");
    for (const r of d.cssRules) {
      lines.push(`  - \`${r.selector}\`${r.when ? ` (${r.when})` : ""} from ${shortSource(r.source)}: ${r.declarations || "(no declarations)"}`);
    }
  }
  if (d.markup) {
    lines.push("- Rendered markup:");
    lines.push("```html", d.markup, "```");
  }
  return lines;
}

function textItem(item) {
  const d = item.desc;
  const c = d.container;
  const lines = [`### [${item.ref}] Text "${d.text}" inside ${c.label}`];
  lines.push(`- Selected text: "${d.text}"`);
  lines.push(`- In context: …${d.before}[${d.text}]${d.after}…`);
  lines.push(...hintLines(c.sourceHints));
  lines.push(`- Containing element: \`${c.selector}\``);
  if (c.ancestors?.length) lines.push(`- Ancestors: ${c.ancestors.join(" > ")}`);
  if (c.classes?.authored?.length) lines.push(`- Classes: ${c.classes.authored.map((x) => `\`${x}\``).join(" ")}`);
  return lines;
}

function hintLines(h) {
  if (!h) return [];
  const lines = [];
  if (h.frameworks?.length) lines.push(`- Rendered by: ${h.frameworks.join(", ")}`);
  for (const s of h.sources ?? []) {
    const loc = s.line ? `${s.file}:${s.line}${s.col ? ":" + s.col : ""}` : s.file;
    const quality = s.exact ? "exact" : "approximate";
    const extra = [s.depth ? `from an ancestor ${s.depth} level${s.depth > 1 ? "s" : ""} up` : null, s.note].filter(Boolean).join("; ");
    lines.push(`- Source hint (${quality}, ${s.via}): \`${loc}\`${extra ? ` (${extra})` : ""}`);
  }
  const comps = (h.components ?? []).map((c) => c.name + (c.file ? ` (${c.file})` : "")).slice(0, 6);
  // (LWC entries carry their folder in .file, so this line doubles as a map from tags to folders.)
  if (comps.length) lines.push(`- Component chain, innermost first: ${comps.join(" < ")}`);
  for (const t of h.templateComments ?? []) {
    lines.push(`- Template comment${t.depth ? " on an ancestor" : ""}: \`${t.file}${t.line ? ":" + t.line : ""}\``);
  }
  for (const s of h.scoped ?? []) lines.push(`- ${s}`);
  for (const n of h.notes ?? []) lines.push(`- Note: ${n}`);
  if (!lines.length) lines.push("- No source hints; search by text, classes and attributes.");
  return lines;
}

function shortSource(src) {
  if (!src) return "unknown";
  try {
    const u = new URL(src);
    return u.pathname.replace(/^\/@fs/, "");
  } catch { return src; }
}
