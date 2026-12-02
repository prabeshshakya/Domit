// DOMit picker. Runs in the extension's isolated world.
(() => {
  if (window.__domitPicker) return;
  window.__domitPicker = true;

  const state = {
    active: false,
    textMode: false,
    hover: null,          // Element under the cursor or reached with arrow keys
    hoverWord: null,      // Range when Alt is held
    keyboardLock: false,  // arrow keys own the hover until the mouse moves
    lastMouse: { x: 0, y: 0 },
    items: [],            // { id, kind, el?, range?, selector, desc }
    nextId: 1,
  };

  // ---------------------------------------------------------------------------
  // Overlay (closed shadow root so page CSS can't touch it, pointer-events: none)
  // ---------------------------------------------------------------------------
  const host = document.createElement("domit-overlay");
  host.style.cssText = "all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
  const ui = host.attachShadow({ mode: "closed" });
  ui.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; }
      .box { position: fixed; pointer-events: none; border-radius: 2px; }
      .hover { outline: 1.5px solid #2E6BFF; background: rgba(46,107,255,.08); }
      .hover.text { outline-style: dashed; }
      .pad { position: fixed; pointer-events: none; background: rgba(46,107,255,.12); }
      .margin { position: fixed; pointer-events: none; background: rgba(255,163,46,.16); }
      .sel { outline: 2px solid #8A3FFC; background: rgba(138,63,252,.06); }
      .sel.text { background: rgba(138,63,252,.22); outline-width: 1px; }
      .sel.stale { outline-style: dashed; opacity: .5; }
      .badge {
        position: fixed; pointer-events: none; min-width: 18px; height: 18px; padding: 0 5px;
        border-radius: 9px; background: #8A3FFC; color: #fff;
        font: 600 11px/18px ui-sans-serif, -apple-system, "Segoe UI", sans-serif; text-align: center;
      }
      .tag {
        position: fixed; pointer-events: none; max-width: 420px; padding: 3px 7px; border-radius: 4px;
        background: #14161F; color: #E8EAF2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        font: 500 11px/16px ui-monospace, "SF Mono", Menlo, Consolas, monospace;
        box-shadow: 0 2px 8px rgba(0,0,0,.25);
      }
      .tag b { color: #9DB8FF; font-weight: 600; }
      .tag i { color: #A1A6B8; font-style: normal; }
      .hud {
        position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); pointer-events: none;
        display: flex; gap: 14px; padding: 7px 12px; border-radius: 8px; background: #14161F; color: #C9CDDB; white-space: nowrap;
        font: 12px/16px ui-sans-serif, -apple-system, "Segoe UI", sans-serif; box-shadow: 0 4px 16px rgba(0,0,0,.3);
      }
      .hud kbd {
        display: inline-block; min-width: 16px; padding: 0 4px; margin-right: 4px; border-radius: 3px;
        background: #2A2E3D; color: #fff; font: 600 11px/16px ui-monospace, Menlo, monospace; text-align: center;
      }
      .hud .mode { color: #fff; font-weight: 600; }
      [hidden] { display: none !important; }
    </style>
    <div class="margin" hidden></div><div class="margin" hidden></div><div class="margin" hidden></div><div class="margin" hidden></div>
    <div class="pad" hidden></div><div class="pad" hidden></div><div class="pad" hidden></div><div class="pad" hidden></div>
    <div class="box hover" hidden></div>
    <div class="tag" hidden></div>
    <div class="layer"></div>
    <div class="hud" hidden></div>
  `;
  const $ = (s) => ui.querySelector(s);
  const hoverBox = $(".hover"), tagEl = $(".tag"), layer = $(".layer"), hud = $(".hud");
  const pads = [...ui.querySelectorAll(".pad")], margins = [...ui.querySelectorAll(".margin")];
  let mounted = false;
  function mount() {
    if (!mounted || !host.isConnected) { document.documentElement.appendChild(host); mounted = true; }
  }

  // ---------------------------------------------------------------------------
  // Messaging with the side panel
  // ---------------------------------------------------------------------------
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    switch (msg?.type) {
      case "domit:ping": reply({ ok: true, active: state.active, textMode: state.textMode, items: serialize(), page: pageInfo() }); break;
      case "domit:toggle": setActive(!state.active); reply({ active: state.active }); break;
      case "domit:set-active": setActive(!!msg.active); reply({ active: state.active }); break;
      case "domit:set-text-mode": state.textMode = !!msg.on; renderHud(); notify(); reply({ ok: true }); break;
      case "domit:clear": state.items = []; changed(); reply({ ok: true }); break;
      case "domit:remove": state.items = state.items.filter((i) => i.id !== msg.id); changed(); reply({ ok: true }); break;
      case "domit:refresh": refreshItems(); reply({ items: serialize(), page: pageInfo() }); break;
      case "domit:get-selection": reply({ items: serialize(), active: state.active }); break;
      case "domit:restore": {
        // After a full page reload (file:// pages, stacks without hot reload) the panel
        // hands back the selectors it had, so the selection survives the reload.
        if (!state.items.length) {
          for (const sel of (msg.selectors || []).slice(0, 20)) {
            const el = typeof sel === "string" ? resolveSelector(sel) : null;
            if (el && !state.items.some((i) => i.el === el)) state.items.push(makeElementItem(el));
          }
          if (state.items.length) { mount(); changed(); }
        }
        reply({ items: serialize() });
        break;
      }
      case "domit:capture-prep":
        host.style.visibility = "hidden";
        requestAnimationFrame(() => requestAnimationFrame(() => reply({ rects: captureRects(), dpr: devicePixelRatio, vw: innerWidth })));
        return true;
      case "domit:capture-done": host.style.visibility = ""; reply({ ok: true }); break;
      default: return;
    }
  });

  function notify() {
    chrome.runtime.sendMessage({ type: "domit:selection", items: serialize(), active: state.active, textMode: state.textMode }).catch(() => {});
  }
  function changed() { notify(); draw(); }
  function pageInfo() {
    return { url: location.href, title: document.title, viewport: `${innerWidth}×${innerHeight} at ${devicePixelRatio}x` };
  }

  // ---------------------------------------------------------------------------
  // Activation and input
  // ---------------------------------------------------------------------------
  function setActive(on) {
    if (state.active === on) return;
    state.active = on;
    const opts = { capture: true, passive: false };
    const method = on ? "addEventListener" : "removeEventListener";
    for (const [type, fn] of listeners) window[method](type, fn, opts);
    if (on) { mount(); loop(); } else { state.hover = null; state.hoverWord = null; }
    renderHud();
    draw();
    notify();
  }

  const swallow = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };

  const listeners = [
    ["pointermove", onMove],
    ["pointerdown", (e) => { if (!state.textMode) swallow(e); }],
    ["mousedown", (e) => { if (!state.textMode) swallow(e); }],
    ["pointerup", (e) => { if (!state.textMode) swallow(e); }],
    ["mouseup", onMouseUp],
    ["click", onClick],
    ["dblclick", (e) => { if (!state.textMode) swallow(e); }],
    ["contextmenu", (e) => { if (state.hover) swallow(e); }],
    ["keydown", onKey],
    ["keyup", (e) => { if (e.key === "Alt") { state.hoverWord = null; draw(); } }],
  ];

  function onMove(e) {
    const dx = Math.abs(e.clientX - state.lastMouse.x), dy = Math.abs(e.clientY - state.lastMouse.y);
    state.lastMouse = { x: e.clientX, y: e.clientY };
    if (state.keyboardLock && dx + dy < 6) return;
    state.keyboardLock = false;
    const target = deepTarget(e);
    if (target && !host.contains(target)) state.hover = target;
    state.hoverWord = e.altKey && !state.textMode ? wordRangeAt(e.clientX, e.clientY) : null;
  }

  function onClick(e) {
    swallow(e);
    if (state.textMode) return; // text mode selects on mouseup
    if (e.altKey) {
      const range = wordRangeAt(e.clientX, e.clientY);
      if (range) return addText(range, e.shiftKey);
    }
    const el = state.keyboardLock ? state.hover : deepTarget(e) || state.hover;
    if (el) pick(el, e.shiftKey || e.metaKey || e.ctrlKey);
  }

  function onMouseUp(e) {
    if (!state.textMode) return swallow(e);
    const sel = getSelectionDeep();
    if (sel && !sel.isCollapsed && sel.rangeCount) {
      const range = sel.getRangeAt(0).cloneRange();
      if (range.toString().trim()) {
        addText(range, true);
        sel.removeAllRanges();
      }
    }
  }

  function onKey(e) {
    const k = e.key;
    const handled = () => swallow(e);
    if (k === "Escape") { handled(); setActive(false); return; }
    if (k === "t" || k === "T") {
      if (e.metaKey || e.ctrlKey || isTyping(e)) return;
      handled(); state.textMode = !state.textMode; renderHud(); notify(); return;
    }
    const cur = state.hover;
    if (!cur) return;
    let next = null;
    if (k === "ArrowUp") next = parentOf(cur);
    else if (k === "ArrowDown") next = firstChildOf(cur);
    else if (k === "ArrowLeft") next = cur.previousElementSibling;
    else if (k === "ArrowRight") next = cur.nextElementSibling;
    else if (k === "Enter" || k === " ") { handled(); pick(cur, e.shiftKey || e.metaKey || e.ctrlKey); return; }
    else return;
    handled();
    if (next && next !== document.documentElement) {
      state.hover = next;
      state.keyboardLock = true;
      next.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
  }

  function isTyping(e) {
    const t = e.composedPath()[0];
    return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  }

  // ---------------------------------------------------------------------------
  // Picking
  // ---------------------------------------------------------------------------
  function pick(el, additive) {
    const existing = state.items.find((i) => i.kind === "element" && i.el === el);
    if (additive) {
      if (existing) state.items = state.items.filter((i) => i !== existing);
      else state.items.push(makeElementItem(el));
    } else {
      state.items = existing && state.items.length === 1 ? [] : [makeElementItem(el)];
    }
    changed();
  }

  function addText(range, additive) {
    const item = makeTextItem(range);
    if (!item) return;
    state.items = additive ? [...state.items, item] : [item];
    changed();
  }

  function makeElementItem(el) {
    return { id: state.nextId++, kind: "element", el, selector: selectorFor(el), desc: describeElement(el) };
  }

  function makeTextItem(range) {
    const text = range.toString();
    let container = range.commonAncestorContainer;
    if (container.nodeType !== 1) container = container.parentElement;
    if (!container) return null;
    const full = container.textContent || "";
    const beforeFull = textBefore(range, container);
    const after = full.slice(beforeFull.length + text.length, beforeFull.length + text.length + 80);
    return {
      id: state.nextId++,
      kind: "text",
      range,
      el: container,
      selector: selectorFor(container),
      desc: {
        text,
        before: beforeFull.replace(/\s+/g, " ").trimStart().slice(-60),
        after: after.replace(/\s+/g, " ").trimEnd().slice(0, 60),
        container: describeElement(container, { light: true }),
      },
    };
  }

  function textBefore(range, container) {
    const r = document.createRange();
    r.selectNodeContents(container);
    try { r.setEnd(range.startContainer, range.startOffset); } catch { return ""; }
    return r.toString();
  }

  function refreshItems() {
    // After hot reload the DOM nodes may have been replaced. Re-find them by selector.
    for (const item of state.items) {
      if (item.el?.isConnected) {
        if (item.kind === "element") item.desc = describeElement(item.el);
        continue;
      }
      const found = resolveSelector(item.selector);
      if (found && item.kind === "element") { item.el = found; item.desc = describeElement(found); item.stale = false; }
      else item.stale = true;
    }
    changed();
  }

  function serialize() {
    return state.items.map((item, index) => ({
      id: item.id,
      ref: index + 1,
      kind: item.kind,
      selector: item.selector,
      stale: !!item.stale || !(item.el?.isConnected),
      desc: item.desc,
    }));
  }

  function captureRects() {
    return state.items.map((item, index) => {
      const r = rectOf(item);
      return { ref: index + 1, x: r.left, y: r.top, w: r.width, h: r.height };
    });
  }

  // ---------------------------------------------------------------------------
  // Drawing
  // ---------------------------------------------------------------------------
  let raf = 0;
  function loop() {
    cancelAnimationFrame(raf);
    const tick = () => {
      draw();
      raf = state.active || state.items.length ? requestAnimationFrame(tick) : 0;
    };
    raf = requestAnimationFrame(tick);
  }

  function draw() {
    if (!mounted) mount();
    if (state.items.length && !raf) loop();
    // Hover
    const hoverTarget = state.active ? (state.hoverWord || state.hover) : null;
    if (hoverTarget && (hoverTarget instanceof Range || hoverTarget.isConnected)) {
      const r = hoverTarget.getBoundingClientRect();
      place(hoverBox, r);
      hoverBox.classList.toggle("text", hoverTarget instanceof Range);
      if (hoverTarget instanceof Element) drawBoxModel(hoverTarget, r); else hideBoxModel();
      tagEl.innerHTML = hoverTarget instanceof Range ? `<b>word</b> “${esc(hoverTarget.toString())}”` : tagHtml(hoverTarget, r);
      tagEl.hidden = false;
      const ty = r.top > 26 ? r.top - 24 : Math.min(r.bottom + 4, innerHeight - 22);
      tagEl.style.left = Math.max(4, Math.min(r.left, innerWidth - 300)) + "px";
      tagEl.style.top = ty + "px";
    } else {
      hoverBox.hidden = true; tagEl.hidden = true; hideBoxModel();
    }
    // Selection
    const needed = state.items.length;
    while (layer.children.length < needed * 2) {
      const b = document.createElement("div"); b.className = "box sel"; layer.appendChild(b);
      const n = document.createElement("div"); n.className = "badge"; layer.appendChild(n);
    }
    [...layer.children].forEach((c, i) => { c.hidden = i >= needed * 2; });
    const spots = [];
    state.items.forEach((item, i) => {
      const box = layer.children[i * 2], badge = layer.children[i * 2 + 1];
      const r = rectOf(item);
      let bx = Math.max(2, r.left - 9);
      const by = Math.max(2, r.top - 9);
      while (spots.some(([x, y]) => Math.abs(x - bx) < 18 && Math.abs(y - by) < 14)) bx += 20;
      spots.push([bx, by]);
      place(box, r);
      box.className = "box sel" + (item.kind === "text" ? " text" : "") + (item.stale || !item.el?.isConnected ? " stale" : "");
      badge.textContent = i + 1;
      badge.style.left = bx + "px";
      badge.style.top = by + "px";
      badge.hidden = !r.width && !r.height;
    });
  }

  function rectOf(item) {
    if (item.kind === "text" && item.range) return item.range.getBoundingClientRect();
    return item.el?.isConnected ? item.el.getBoundingClientRect() : new DOMRect();
  }

  function place(node, r) {
    node.hidden = !r.width && !r.height;
    Object.assign(node.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
  }

  function drawBoxModel(el, r) {
    const cs = getComputedStyle(el);
    const p = ["Top", "Right", "Bottom", "Left"].map((s) => parseFloat(cs["padding" + s]) || 0);
    const m = ["Top", "Right", "Bottom", "Left"].map((s) => parseFloat(cs["margin" + s]) || 0);
    const bw = ["Top", "Right", "Bottom", "Left"].map((s) => parseFloat(cs[`border${s}Width`]) || 0);
    const inner = { l: r.left + bw[3], t: r.top + bw[0], r: r.right - bw[1], b: r.bottom - bw[2] };
    strips(pads, inner, p, true);
    strips(margins, { l: r.left, t: r.top, r: r.right, b: r.bottom }, m, false);
  }
  function strips(nodes, box, [t, rt, b, l], inside) {
    const w = box.r - box.l, h = box.b - box.t;
    const rects = inside
      ? [[box.l, box.t, w, t], [box.r - rt, box.t + t, rt, h - t - b], [box.l, box.b - b, w, b], [box.l, box.t + t, l, h - t - b]]
      : [[box.l - l, box.t - t, w + l + rt, t], [box.r, box.t, rt, h], [box.l - l, box.b, w + l + rt, b], [box.l - l, box.t, l, h]];
    nodes.forEach((n, i) => {
      const [x, y, ww, hh] = rects[i];
      n.hidden = ww <= 0 || hh <= 0;
      Object.assign(n.style, { left: x + "px", top: y + "px", width: Math.max(0, ww) + "px", height: Math.max(0, hh) + "px" });
    });
  }
  function hideBoxModel() { [...pads, ...margins].forEach((n) => { n.hidden = true; }); }

  function tagHtml(el, r) {
    const id = el.id ? `#${el.id}` : "";
    const cls = authoredClasses(el).slice(0, 2).map((c) => "." + c).join("");
    const comp = el.getRootNode() instanceof ShadowRoot ? " <i>in shadow DOM</i>" : "";
    return `<b>${esc(el.localName)}</b>${esc(id + cls)} <i>${Math.round(r.width)}×${Math.round(r.height)}</i>${comp}`;
  }

  function renderHud() {
    if (!state.active) { hud.hidden = true; return; }
    hud.hidden = false;
    hud.innerHTML = state.textMode
      ? `<span class="mode">Text</span><span>Drag to select text</span><span><kbd>T</kbd>Elements</span><span><kbd>Esc</kbd>Done</span>`
      : `<span class="mode">Elements</span><span><kbd>⇧</kbd>Add</span><span><kbd>⌥</kbd>Word</span><span><kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd>Move</span><span><kbd>T</kbd>Text</span><span><kbd>Esc</kbd>Done</span>`;
  }

  // ---------------------------------------------------------------------------
  // DOM traversal (shadow-DOM aware)
  // ---------------------------------------------------------------------------
  function deepTarget(e) {
    // composedPath stops at closed shadow roots, so keep descending from there.
    const t = e.composedPath?.()[0];
    const start = t instanceof Element ? t : document.elementFromPoint(e.clientX, e.clientY);
    return start && deepFromPoint(start, e.clientX, e.clientY);
  }
  function deepFromPoint(el, x, y) {
    let root;
    while (el && (root = shadowOf(el))) {
      const inner = root.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  }
  // Open or closed shadow root. Closed roots (LWC native shadow, some design systems)
  // are only reachable through this extension API.
  function shadowOf(el) {
    try { return chrome.dom?.openOrClosedShadowRoot?.(el) || el.shadowRoot || null; } catch { return el.shadowRoot || null; }
  }
  function parentOf(el) {
    return el.parentElement || (el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null);
  }
  function firstChildOf(el) {
    return shadowOf(el)?.firstElementChild || el.firstElementChild || null;
  }
  function getSelectionDeep() {
    let sel = document.getSelection();
    const a = sel?.anchorNode;
    const root = a && (a.nodeType === 1 ? a : a.parentElement)?.getRootNode();
    if (root instanceof ShadowRoot && root.getSelection) sel = root.getSelection();
    return sel;
  }

  function wordRangeAt(x, y) {
    let range = null;
    if (document.caretRangeFromPoint) range = document.caretRangeFromPoint(x, y);
    else if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      if (p) { range = document.createRange(); range.setStart(p.offsetNode, p.offset); }
    }
    const node = range?.startContainer;
    if (!node || node.nodeType !== 3) return null;
    const text = node.data, isWord = (c) => /[\p{L}\p{N}_’'-]/u.test(c);
    let s = range.startOffset, e = s;
    while (s > 0 && isWord(text[s - 1])) s--;
    while (e < text.length && isWord(text[e])) e++;
    if (s === e) return null;
    const r = document.createRange();
    r.setStart(node, s); r.setEnd(node, e);
    const box = r.getBoundingClientRect();
    if (x < box.left - 2 || x > box.right + 2 || y < box.top - 2 || y > box.bottom + 2) return null;
    return r;
  }

  // ---------------------------------------------------------------------------
  // Selectors
  // ---------------------------------------------------------------------------
  const STABLE_ATTRS = ["data-testid", "data-test", "data-cy", "data-qa", "aria-label", "name", "role", "for", "href"];

  function selectorFor(el) {
    const segments = [];
    let node = el;
    while (node) {
      const { path, root } = selectorInRoot(node);
      segments.unshift(path);
      node = root instanceof ShadowRoot ? root.host : null;
    }
    return segments.join(" >>> ");
  }

  function selectorInRoot(el) {
    const root = el.getRootNode();
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      if (node.id && !/^\d|[:.]|\d{4,}|-\d+$/.test(node.id) && root.querySelectorAll(`#${CSS.escape(node.id)}`).length === 1) {
        parts.unshift(`#${CSS.escape(node.id)}`);
        break;
      }
      let part = node.localName;
      const attr = STABLE_ATTRS.find((a) => node.hasAttribute(a) && node.getAttribute(a).length < 80);
      if (attr) part += `[${attr}=${JSON.stringify(node.getAttribute(attr))}]`;
      const parent = node.parentElement;
      if (parent) {
        const twins = [...parent.children].filter((c) => c.localName === node.localName && (!attr || c.getAttribute(attr) === node.getAttribute(attr)));
        if (twins.length > 1) part += `:nth-of-type(${[...parent.children].filter((c) => c.localName === node.localName).indexOf(node) + 1})`;
      }
      parts.unshift(part);
      node = parent;
    }
    return { path: parts.join(" > "), root };
  }

  function resolveSelector(sel) {
    let scope = document;
    let el = null;
    for (const seg of sel.split(" >>> ")) {
      try { el = scope.querySelector(seg); } catch { return null; }
      if (!el) return null;
      scope = shadowOf(el) || el;
    }
    return el;
  }

  // ---------------------------------------------------------------------------
  // Context capture: everything a coding agent needs to find and change the source
  // ---------------------------------------------------------------------------
  function describeElement(el, { light = false } = {}) {
    const r = el.getBoundingClientRect();
    const base = {
      tag: el.localName,
      label: labelFor(el),
      selector: selectorFor(el),
      ancestors: ancestorTrail(el),
      text: squash(el.innerText ?? el.textContent ?? "").slice(0, 240),
      classes: classifyClasses(el),
      attributes: interestingAttributes(el),
      box: { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) },
      sourceHints: sourceHints(el),
      shadowHost: el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host.localName : null,
    };
    if (light) return base;
    return {
      ...base,
      styles: keyStyles(el),
      pseudo: pseudoElements(el),
      cssRules: matchedRules(el),
      markup: shallowHtml(el, 3, 2200),
      children: el.children.length,
    };
  }

  function labelFor(el) {
    const id = el.id ? `#${el.id}` : "";
    const cls = authoredClasses(el).slice(0, 2).map((c) => "." + c).join("");
    const text = squash(el.innerText ?? "").slice(0, 40);
    return `${el.localName}${id}${cls}${text ? ` “${text}${text.length >= 40 ? "…" : ""}”` : ""}`;
  }

  function ancestorTrail(el) {
    const trail = [];
    let node = parentOf(el);
    while (node && node !== document.documentElement && trail.length < 8) {
      trail.unshift(node.localName + (node.id ? `#${node.id}` : "") + authoredClasses(node).slice(0, 2).map((c) => "." + c).join(""));
      node = parentOf(node);
    }
    return trail;
  }

  // Generated vs authored classes. Hashed classes are useless to grep for, but
  // some encode the source (CSS Modules, Emotion labels).
  function classifyClasses(el) {
    const authored = [], generated = [];
    const list = typeof el.className === "string" ? el.className.split(/\s+/) : [...el.classList];
    for (const c of list.filter(Boolean)) {
      let m;
      if ((m = /^([A-Za-z][\w-]*?)(?:-module)?_([\w-]+)__([\w-]{5})$/.exec(c))) generated.push({ cls: c, note: `CSS Module: class "${m[2]}" in ${m[1]}.module.(css|scss)` });
      else if ((m = /^_([\w-]+)_([a-z0-9]{5,6})_\d+$/.exec(c))) generated.push({ cls: c, note: `CSS Module: class "${m[1]}"` });
      else if ((m = /^css-[a-z0-9]{5,}-(\w+)$/.exec(c))) generated.push({ cls: c, note: `Emotion style, label "${m[1]}"` });
      else if (/^css-[a-z0-9]{5,}$/.test(c)) generated.push({ cls: c, note: "Emotion/CSS-in-JS hash" });
      else if (/^sc-[a-zA-Z0-9]+$/.test(c)) generated.push({ cls: c, note: "styled-components id" });
      else if (/^svelte-[a-z0-9]+$/.test(c)) generated.push({ cls: c, note: "Svelte scoped-style hash" });
      else if (/^(jsx|astro)-[a-zA-Z0-9]+$/.test(c)) generated.push({ cls: c, note: "scoped-style hash" });
      else if (/^[a-zA-Z]{1,3}[A-Z0-9_-]{5,}$/.test(c) && /\d/.test(c) && !/[:[]/.test(c)) generated.push({ cls: c, note: "looks hashed" });
      else authored.push(c);
    }
    return { authored, generated };
  }

  function authoredClasses(el) { return classifyClasses(el).authored; }

  function interestingAttributes(el) {
    const out = {};
    for (const a of el.attributes) {
      if (a.name === "class" || a.name === "style" && a.value.length > 300) continue;
      if (/^(_ngcontent|_nghost|data-v-[0-9a-f]{6,}|data-reactroot|data-domit-|data-ve-|data-aura-rendered-by)/.test(a.name)) continue;
      if (isLwcScopeAttr(a.name)) continue;
      out[a.name] = a.value.length > 160 ? a.value.slice(0, 160) + "…" : a.value;
    }
    return out;
  }

  // Source hints that work without any framework: dev-time attributes added by
  // build plugins, and template comments from server-rendered stacks.
  function sourceHints(el) {
    const hints = { frameworks: [], components: [], sources: [], templateComments: [], scoped: [] };

    // 1) Framework internals via the main-world probe (React, Vue, Svelte, Angular, Preact, custom elements)
    const probed = probeMainWorld(el);
    if (probed) {
      hints.frameworks.push(...(probed.frameworks || []));
      hints.components.push(...(probed.components || []));
      hints.sources.push(...(probed.sources || []));
    }

    // 2) Dev attributes on the element or its ancestors
    let node = el, depth = 0;
    while (node && node.nodeType === 1 && depth < 25) {
      const at = (n) => node.getAttribute(n);
      if (at("data-astro-source-file")) {
        const [line, col] = String(at("data-astro-source-loc") || "").split(":");
        hints.sources.push({ via: "Astro dev attribute", file: at("data-astro-source-file"), line: +line || undefined, col: +col || undefined, exact: depth === 0, depth });
        hints.frameworks.push("Astro");
      }
      if (at("data-inspector-relative-path")) {
        hints.sources.push({ via: "react-dev-inspector", file: at("data-inspector-relative-path"), line: +at("data-inspector-line") || undefined, col: +at("data-inspector-column") || undefined, exact: depth === 0, depth });
      }
      if (at("data-v-inspector")) {
        const [file, line, col] = parseLoc(at("data-v-inspector"));
        hints.sources.push({ via: "vite-plugin-vue-inspector", file, line, col, exact: depth === 0, depth });
      }
      for (const a of node.attributes) {
        if (/^data-(src|source|source-file|source-loc|locator|loc|file|component-file|debug-source)$/.test(a.name)) {
          const [file, line, col] = parseLoc(a.value);
          if (file && FILE_RE.test(file)) hints.sources.push({ via: `${a.name} attribute`, file, line, col, exact: depth === 0, depth });
        }
        if (/^data-v-[0-9a-f]{6,}$/.test(a.name) && depth === 0) hints.scoped.push(`Vue scoped style (${a.name})`);
        if (/^_ngcontent-/.test(a.name) && depth === 0) hints.scoped.push("Angular emulated encapsulation");
      }
      node = parentOf(node);
      depth++;
    }

    // 3) Salesforce Lightning: LWC tags map to folders by convention; Aura marks its components.
    salesforceHints(el, hints);

    // 4) Template comments (Rails annotate_rendered_view_with_filenames, Phoenix debug_heex_annotations, etc.)
    node = el; depth = 0;
    const closed = new Set(); // "END x" seen at this level means "BEGIN x" above it doesn't wrap us
    outer: while (node && depth < 25) {
      let sib = node.previousSibling, steps = 0;
      closed.clear();
      while (sib && steps++ < 40) {
        if (sib.nodeType === Node.COMMENT_NODE) {
          const text = sib.data.trim();
          const end = /^END\s+(\S+)/.exec(text);
          if (end) { closed.add(end[1]); sib = sib.previousSibling; continue; }
          const begin = /^BEGIN\s+(\S+)/.exec(text);
          if (begin && closed.has(begin[1])) { closed.delete(begin[1]); sib = sib.previousSibling; continue; }
          const m = /([\w@.~/-]+\.(?:erb|haml|slim|php|twig|html?|jinja2?|j2|njk|hbs|handlebars|mustache|liquid|cshtml|razor|jsp|ex|exs|heex|eex|leex|py|rb|go|tmpl|gohtml|blade\.php))(?::(\d+))?/.exec(text);
          if (m) {
            hints.templateComments.push({ file: m[1], line: m[2] ? +m[2] : undefined, comment: text.slice(0, 160), depth });
            if (hints.templateComments.length >= 4) break outer;
          }
        }
        sib = sib.previousSibling;
      }
      node = node.parentNode instanceof ShadowRoot ? node.parentNode.host : node.parentNode;
      depth++;
    }

    hints.frameworks = [...new Set(hints.frameworks)];
    const seen = new Set();
    hints.sources = hints.sources.filter((s) => { const k = `${s.file}:${s.line}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8);
    return hints;
  }

  // LWC: <c-request-list> is the component "requestList" in lwc/requestList/.
  // Platform namespaces belong to Salesforce and can't be edited.
  const SF_PLATFORM_TAG = /^(lightning|force|forcegenerated|one|flexipage|records|runtime_[a-z_]+|laf|ui|community_[a-z_]+|builder_[a-z_]+|support|sfa|omni|lst|interop|slds|setup|forcechatter|instrumentation|dxp_[a-z_]+|webruntime[a-z_]*)-/;
  const isSalesforcePage = /(^|\.)(force\.com|salesforce\.com|site\.com|salesforce-setup\.com|cloudforce\.com|visualforce\.com)$/.test(location.hostname);
  function isLwcScopeAttr(name) { return /^[a-z][a-z0-9_]*-[a-z0-9_-]+_[a-z0-9_-]+(-host)?$/i.test(name) && !name.startsWith("data-") && !name.startsWith("aria-"); }

  function salesforceHints(el, hints) {
    const lwcPage = isSalesforcePage || [...el.attributes].some((a) => isLwcScopeAttr(a.name)) || !!document.querySelector("[lwc\\:host], [data-aura-rendered-by]");
    if (!lwcPage) return;
    const chain = [];
    let node = el, guard = 0;
    while (node && node !== document.documentElement && guard++ < 60) {
      const tag = node.localName;
      const m = /^([a-z][a-z0-9_]*)-([a-z0-9_-]+)$/.exec(tag);
      if (m) {
        const name = m[2].replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
        chain.push({ tag, ns: m[1], name, platform: SF_PLATFORM_TAG.test(tag) });
      }
      const auraClass = node.getAttribute?.("data-aura-class");
      if (auraClass) {
        for (const cls of auraClass.split(/\s+/)) {
          const a = /^([a-z][a-z0-9]*)([A-Z]\w*)$/.exec(cls);
          if (a && a[1] !== "force" && a[1] !== "ui" && a[1] !== "one") chain.push({ aura: true, ns: a[1], name: a[2], platform: false });
        }
      }
      node = parentOf(node);
    }
    if (!chain.length) return;
    hints.frameworks.push(chain.some((c) => c.aura) ? "Salesforce Lightning (LWC/Aura)" : "Lightning Web Components");
    const own = chain.filter((c) => !c.platform);
    for (const c of own.slice(0, 6)) {
      if (c.aura) {
        hints.components.push({ name: `${c.ns}:${c.name}`, file: `aura/${c.name[0].toLowerCase() + c.name.slice(1)}/ (first letter may be upper case)`, framework: "Aura" });
      } else {
        hints.components.push({ name: `<${c.tag}>`, file: `lwc/${c.name}/${c.name}.html`, framework: "LWC" });
      }
    }
    const first = own[0];
    if (first && !first.aura) {
      hints.sources.unshift({ via: "LWC naming convention", file: `lwc/${first.name}/${first.name}.html`, exact: false, note: `template of <${first.tag}>; its .js and .css are in the same folder, usually under force-app/main/default` });
    }
    // Picked something inside a base component's internals (e.g. the <button> inside <lightning-button>)?
    const firstPlatform = chain.find((c) => c.platform);
    if (firstPlatform && chain.indexOf(firstPlatform) < (first ? chain.indexOf(first) : Infinity)) {
      hints.notes = hints.notes || [];
      const where = first ? `<${first.tag}>'s template` : "your component's template";
      hints.notes.push(el.localName === firstPlatform.tag
        ? `This is the Salesforce base component <${firstPlatform.tag}>. Change its attributes in ${where}, or style it with SLDS styling hooks (--slds-c-* custom properties).`
        : `This is part of the Salesforce base component <${firstPlatform.tag}>, whose internals can't be edited. Change its attributes in ${where}, or style it with SLDS styling hooks (--slds-c-* custom properties).`);
    }
  }

  const FILE_RE = /\.(jsx?|tsx?|mjs|cjs|vue|svelte|astro|html?|php|erb|haml|slim|py|rb|ex|heex|cshtml|razor|twig|hbs|njk|liquid|jinja2?|mdx?|elm|res|gleam|go|templ)$/;
  function parseLoc(v) {
    const m = /^(.*?)(?::(\d+))?(?::(\d+))?$/.exec(String(v));
    return m ? [m[1], m[2] ? +m[2] : undefined, m[3] ? +m[3] : undefined] : [v];
  }

  function probeMainWorld(el) {
    let result = null;
    const onResult = (e) => { try { result = JSON.parse(e.detail); } catch {} };
    el.addEventListener("domit:probe-result", onResult, { once: true });
    el.dispatchEvent(new CustomEvent("domit:probe", { composed: true }));
    el.removeEventListener("domit:probe-result", onResult);
    return result;
  }

  const STYLE_PROPS = [
    "display", "position", "top", "left", "width", "height", "min-width", "max-width",
    "margin", "padding", "gap", "flex-direction", "flex-wrap", "justify-content", "align-items", "flex",
    "grid-template-columns", "grid-template-rows",
    "font-family", "font-size", "font-weight", "line-height", "letter-spacing", "text-align", "text-transform", "text-decoration-line",
    "color", "background-color", "background-image", "border", "border-radius", "outline", "box-shadow",
    "opacity", "overflow", "z-index", "transform", "transition", "cursor",
  ];
  const BORING = new Set(["none", "normal", "auto", "0px", "static", "visible", "rgba(0, 0, 0, 0)", "0", "start", "stretch", "row", "nowrap", "0px none", "all 0s ease 0s", "0 1 auto", "1"]);

  function keyStyles(el) {
    const cs = getComputedStyle(el);
    const out = {};
    for (const p of STYLE_PROPS) {
      let v = cs.getPropertyValue(p).trim();
      if (!v || BORING.has(v) || /^0px none\b/.test(v) || /^0px 0px 0px 0px$/.test(v)) continue;
      if (p === "border" && /^0px/.test(v)) continue;
      if (p === "outline" && /\bnone\b/.test(v)) continue;
      if (p === "transition" && /^all( 0s ease 0s)?$/.test(v)) continue;
      out[p] = v.length > 140 ? v.slice(0, 140) + "…" : v;
    }
    return out;
  }

  function pseudoElements(el) {
    const out = {};
    for (const p of ["::before", "::after", "::marker", "::placeholder"]) {
      let cs;
      try { cs = getComputedStyle(el, p); } catch { continue; }
      const content = cs.getPropertyValue("content");
      if (p === "::marker" && el.localName !== "li") continue;
      if (p === "::placeholder" && !el.hasAttribute("placeholder")) continue;
      if ((p === "::before" || p === "::after") && (!content || content === "none" || content === "normal")) continue;
      out[p] = { content, color: cs.color, "font-size": cs.fontSize, display: cs.display };
    }
    return Object.keys(out).length ? out : undefined;
  }

  function matchedRules(el) {
    const found = [];
    const root = el.getRootNode();
    const sheets = [...document.styleSheets, ...(document.adoptedStyleSheets || [])];
    if (root instanceof ShadowRoot) sheets.push(...root.styleSheets, ...(root.adoptedStyleSheets || []));

    const sourceOf = (sheet) => {
      const owner = sheet.ownerNode;
      return sheet.href
        || owner?.getAttribute?.("data-vite-dev-id")
        || owner?.getAttribute?.("data-href")
        || (owner?.getAttribute?.("data-emotion") ? `<style data-emotion="${owner.getAttribute("data-emotion")}">` : null)
        || (owner?.hasAttribute?.("data-styled") ? "<style data-styled> (styled-components)" : null)
        || (owner ? "inline <style>" : "constructed stylesheet");
    };

    const visit = (rules, sheet, cond) => {
      for (const rule of rules) {
        if (rule.selectorText !== undefined) {
          let ok = false;
          try { ok = el.matches(rule.selectorText); } catch {}
          if (ok && !/^\*(,|$)|^(html|body|:root)$/.test(rule.selectorText.trim())) {
            found.push({ selector: rule.selectorText.slice(0, 200), source: sourceOf(sheet), when: cond, declarations: rule.style.cssText.slice(0, 320) });
          }
          if (rule.cssRules?.length) visit(rule.cssRules, sheet, cond);
        } else if (rule.cssRules) {
          if (rule.media && !matchMedia(rule.media.mediaText).matches) continue;
          const c = rule.media ? `@media ${rule.media.mediaText}` : rule.conditionText ? `@supports ${rule.conditionText}` : rule.name !== undefined ? `@layer ${rule.name}` : null;
          visit(rule.cssRules, sheet, [cond, c].filter(Boolean).join(" ") || undefined);
        }
      }
    };

    for (const sheet of sheets) {
      let rules;
      try { rules = sheet.cssRules; } catch { continue; } // cross-origin sheet
      if (rules) visit(rules, sheet);
    }
    return found.slice(-14); // later rules usually win and are more specific
  }

  function shallowHtml(el, depth, max) {
    const attrs = (n) => [...n.attributes]
      .filter((a) => !/^(_ngcontent|_nghost|data-domit-|data-ve-|data-aura-rendered-by)/.test(a.name) && !isLwcScopeAttr(a.name))
      .map((a) => {
        let v = a.value;
        const limit = a.name === "d" || a.name === "points" ? 40 : a.name === "class" ? 200 : 100;
        if (v.length > limit) v = v.slice(0, limit) + "…";
        return v === "" ? ` ${a.name}` : ` ${a.name}="${v.replace(/"/g, "&quot;")}"`;
      }).join("");
    const walk = (n, d) => {
      if (n.nodeType === 3) { const t = squash(n.data); return t ? (t.length > 120 ? t.slice(0, 120) + "…" : t) : ""; }
      if (n.nodeType !== 1) return "";
      if (/^(script|style|noscript)$/.test(n.localName)) return `<${n.localName}>…</${n.localName}>`;
      const open = `<${n.localName}${attrs(n)}>`;
      if (/^(img|br|hr|input|meta|link|source|area|col|wbr)$/.test(n.localName)) return open;
      const kids = [...n.childNodes];
      if (!kids.length) return `${open}</${n.localName}>`;
      if (d <= 0) return `${open}…${kids.filter((k) => k.nodeType === 1).length} children…</${n.localName}>`;
      return `${open}${kids.slice(0, 12).map((k) => walk(k, d - 1)).join("")}${kids.length > 12 ? "…" : ""}</${n.localName}>`;
    };
    const html = walk(el, depth);
    return html.length > max ? html.slice(0, max) + "\n<!-- truncated -->" : html;
  }

  function squash(s) { return String(s).replace(/\s+/g, " ").trim(); }
  function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

  // Restore selection highlights after a full reload is not possible, but after
  // HMR the panel asks us to refresh. Announce that we're here.
  notify();
})();
