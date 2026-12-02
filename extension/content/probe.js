// Runs in the page's own JS world so it can see framework internals that the
// isolated content script cannot. It answers one synchronous event:
//   element.dispatchEvent(new CustomEvent("domit:probe", { composed: true }))
// and replies on the same element with "domit:probe-result" (detail = JSON string).
(() => {
  if (window.__domitProbe) return;
  window.__domitProbe = true;

  window.addEventListener("domit:probe", (e) => {
    const el = e.composedPath()[0];
    if (!(el instanceof Element)) return;
    let result;
    try { result = probe(el); } catch (err) { result = { frameworks: [], error: String(err) }; }
    el.dispatchEvent(new CustomEvent("domit:probe-result", {
      detail: JSON.stringify(result),
      composed: true,
    }));
  }, true);

  function probe(el) {
    const out = { frameworks: [], components: [], sources: [] };
    react(el, out);
    vue(el, out);
    svelte(el, out);
    angular(el, out);
    preact(el, out);
    webComponent(el, out);
    out.frameworks = [...new Set(out.frameworks)];
    out.components = dedupe(out.components, (c) => c.name + (c.file || "")).slice(0, 8);
    out.sources = dedupe(out.sources, (s) => `${s.file}:${s.line}`).slice(0, 6);
    return out;
  }

  // ---------- React (16–19, incl. Next.js, Remix, Gatsby, React Native Web) ----------
  function react(el, out) {
    let node = el, fiber = null;
    for (let i = 0; node && i < 30 && !fiber; i++, node = node.parentElement) {
      const key = Object.keys(node).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
      if (key) fiber = node[key];
    }
    if (!fiber) return;
    out.frameworks.push("React");
    let f = fiber, depth = 0;
    while (f && depth < 60) {
      const src = f._debugSource;
      if (src?.fileName) out.sources.push({ via: "React _debugSource", file: src.fileName, line: src.lineNumber, col: src.columnNumber, exact: true });
      if (!src && f._debugStack && out.sources.length < 2) {
        const frame = stackFrame(f._debugStack.stack);
        if (frame) out.sources.push({ via: "React debug stack", ...frame, exact: false });
      }
      const t = f.type;
      if (typeof t === "function" || (t && typeof t === "object" && (t.render || t.type))) {
        const name = t.displayName || t.name || t.render?.displayName || t.render?.name || t.type?.displayName || t.type?.name;
        if (name && !/^(Anonymous|_c\d*|Fragment)$/.test(name)) out.components.push({ name, framework: "React" });
      }
      f = f.return;
      depth++;
    }
  }

  // ---------- Vue 3 / Vue 2 (incl. Nuxt) ----------
  function vue(el, out) {
    let node = el;
    for (let i = 0; node && i < 30; i++, node = node.parentElement) {
      const inst = node.__vueParentComponent;
      if (inst) {
        out.frameworks.push("Vue 3");
        let c = inst;
        while (c) {
          const t = c.type || {};
          const name = t.__name || t.name || (t.__file ? basename(t.__file) : null);
          if (name) out.components.push({ name, file: t.__file, framework: "Vue" });
          if (t.__file) out.sources.push({ via: "Vue component __file", file: t.__file, exact: false });
          c = c.parent;
        }
        return;
      }
      const vm = node.__vue__;
      if (vm) {
        out.frameworks.push("Vue 2");
        let c = vm;
        while (c) {
          const o = c.$options || {};
          const name = o.name || o._componentTag || (o.__file ? basename(o.__file) : null);
          if (name) out.components.push({ name, file: o.__file, framework: "Vue" });
          if (o.__file) out.sources.push({ via: "Vue component __file", file: o.__file, exact: false });
          c = c.$parent;
        }
        return;
      }
    }
  }

  // ---------- Svelte (dev builds annotate elements) ----------
  function svelte(el, out) {
    let node = el;
    for (let i = 0; node && i < 30; i++, node = node.parentElement) {
      const meta = node.__svelte_meta;
      if (meta?.loc) {
        out.frameworks.push("Svelte");
        const { file, line, column } = meta.loc;
        // Svelte lines are 0-based in some versions; report as given and mark it.
        out.sources.push({ via: "Svelte __svelte_meta", file, line, col: column, exact: i === 0, note: i ? "nearest annotated ancestor" : undefined });
        return;
      }
    }
  }

  // ---------- Angular (dev mode exposes window.ng) ----------
  function angular(el, out) {
    const ng = window.ng;
    if (!ng?.getOwningComponent) return;
    try {
      let comp = ng.getComponent?.(el) || ng.getOwningComponent(el);
      if (!comp) return;
      out.frameworks.push("Angular");
      let guard = 0;
      let host = el;
      while (comp && guard++ < 8) {
        const name = comp.constructor?.name;
        const selector = comp.constructor?.ɵcmp?.selectors?.[0]?.join?.("");
        if (name) out.components.push({ name, selector, framework: "Angular" });
        host = ng.getHostElement?.(comp)?.parentElement;
        comp = host ? ng.getOwningComponent(host) : null;
      }
    } catch {}
  }

  // ---------- Preact ----------
  function preact(el, out) {
    let node = el;
    for (let i = 0; node && i < 30; i++, node = node.parentElement) {
      const v = node.__k || node._prevVNode || node.__preactattr_;
      if (v && !out.frameworks.includes("React")) {
        out.frameworks.push("Preact");
        let vnode = node.__v || null, guard = 0;
        while (vnode && guard++ < 40) {
          if (typeof vnode.type === "function") {
            const name = vnode.type.displayName || vnode.type.name;
            if (name) out.components.push({ name, framework: "Preact" });
          }
          const src = vnode.__source;
          if (src?.fileName) out.sources.push({ via: "Preact __source", file: src.fileName, line: src.lineNumber, exact: false });
          vnode = vnode.__ || vnode._parent;
        }
        return;
      }
    }
  }

  // ---------- Custom elements (Lit, Stencil, vanilla web components) ----------
  function webComponent(el, out) {
    let node = el, guard = 0;
    while (node && guard++ < 30) {
      if (node.localName?.includes("-")) {
        const ctor = customElements.get(node.localName);
        if (ctor) out.components.push({ name: ctor.name || node.localName, tag: node.localName, framework: "Custom element" });
      }
      node = node.parentElement || node.getRootNode?.().host;
    }
  }

  // ---------- helpers ----------
  function stackFrame(stack) {
    if (!stack) return null;
    for (const line of String(stack).split("\n")) {
      const m = /(https?:\/\/[^\s)]+?):(\d+):(\d+)/.exec(line);
      if (!m) continue;
      const url = m[1];
      if (/node_modules|react-dom|react\.development|scheduler|\/@react-refresh|chunk-|\/_next\/static\/chunks\/(framework|main|webpack)/.test(url)) continue;
      let file = url;
      try { const u = new URL(url); file = decodeURIComponent(u.pathname).replace(/^\/@fs/, ""); } catch {}
      return { file, line: Number(m[2]), col: Number(m[3]), note: "line refers to transformed code; search near it" };
    }
    return null;
  }

  function basename(p) { return String(p).split(/[\\/]/).pop(); }
  function dedupe(list, key) {
    const seen = new Set();
    return list.filter((x) => { const k = key(x); if (seen.has(k)) return false; seen.add(k); return true; });
  }
})();
