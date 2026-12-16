/**
 * JavaScript executed inside page frames. It is kept as source text because
 * Main evaluates it through CDP in an isolated world.
 */
export const PAGE_SNAPSHOT_SOURCE = String.raw`
async function(options) {
  const normalize = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
  const hash64 = (value) => {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let index = 0; index < value.length; index += 1) {
      const ch = value.charCodeAt(index);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
  };
  const interactiveRoles = new Set([
    "button", "link", "checkbox", "radio", "switch", "menuitem", "option",
    "tab", "textbox", "combobox", "slider", "spinbutton", "searchbox"
  ]);
  const parentOf = (node) => {
    if (!node) return null;
    if (node.parentElement) return node.parentElement;
    const parent = node.parentNode;
    if (parent && parent.nodeType === 11 && parent.host) return parent.host;
    return null;
  };
  const stableMarker = (node) => {
    if (!node || !node.getAttribute) return "";
    const names = [
      "data-message-id", "data-testid", "data-id", "data-turn-id",
      "data-message-author-role", "data-page-id", "data-task-id"
    ];
    for (const name of names) {
      const value = node.getAttribute(name);
      if (value) return name + "=" + value;
    }
    return "";
  };
  const normalizeType = (el) => (el.getAttribute("type") || "text").toLowerCase();
  const roleOf = (el) => {
    const explicit = normalize(el.getAttribute("role") || "").toLowerCase();
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === "a" && el.hasAttribute("href")) return "link";
    if (tag === "button" || tag === "summary") return "button";
    if (tag === "textarea") return "textbox";
    if (tag === "select") return "combobox";
    if (tag === "input") {
      const type = normalizeType(el);
      if (["button", "submit", "reset", "image"].includes(type)) return "button";
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (type === "range") return "slider";
      if (type === "search") return "searchbox";
      return "textbox";
    }
    if (el.isContentEditable) return "textbox";
    return "generic";
  };
  const isInteractive = (el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === "html" || tag === "body") return false;
    if (["button", "input", "select", "textarea", "summary"].includes(tag)) return true;
    if (tag === "a" && el.hasAttribute("href")) return true;
    if (el.draggable === true || el.getAttribute("draggable") === "true") return true;
    if (el.isContentEditable) return true;
    if (el.hasAttribute("onclick")) return true;
    const role = (el.getAttribute("role") || "").toLowerCase();
    if (interactiveRoles.has(role)) return true;
    const tabIndex = el.getAttribute("tabindex");
    if (tabIndex !== null && Number(tabIndex) >= 0) return true;
    try {
      if (window.getComputedStyle(el).cursor === "pointer") return true;
    } catch (_) {
      // Ignore inaccessible inline style.
    }
    return false;
  };
  const isVisible = (el) => {
    if (!el.isConnected) return false;
    if (el.tagName.toLowerCase() === "input" && normalizeType(el) === "hidden") return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    let style;
    try {
      style = window.getComputedStyle(el);
    } catch (_) {
      return false;
    }
    return style.display !== "none" && style.visibility !== "hidden" &&
      style.visibility !== "collapse" && Number(style.opacity) !== 0;
  };
  const allElements = [];
  const collect = (root) => {
    for (const child of root.children) {
      allElements.push(child);
      if (child.shadowRoot) collect(child.shadowRoot);
      collect(child);
    }
  };
  collect(document);

  const interactiveSet = new Set();
  for (const el of allElements) {
    if (el.hasAttribute && el.hasAttribute("data-legion-ref")) {
      el.removeAttribute("data-legion-ref");
    }
    if (isInteractive(el)) interactiveSet.add(el);
  }

  const staticCache = new WeakMap();
  const staticTextFor = (node) => {
    if (!node) return "";
    if (staticCache.has(node)) return staticCache.get(node);
    const parts = [];
    const visit = (current) => {
      if (current.nodeType === 3) {
        const text = normalize(current.nodeValue);
        if (text) parts.push(text);
        return;
      }
      if (current.nodeType !== 1) return;
      if (interactiveSet.has(current)) return;
      const tag = current.tagName.toLowerCase();
      if (tag === "script" || tag === "style" || tag === "noscript" || tag === "template") {
        return;
      }
      for (const child of current.childNodes) visit(child);
      if (current.shadowRoot) {
        for (const child of current.shadowRoot.childNodes) visit(child);
      }
    };
    for (const child of node.childNodes) visit(child);
    if (node.nodeType === 1 && node.shadowRoot) {
      for (const child of node.shadowRoot.childNodes) visit(child);
    }
    const result = normalize(parts.join(" "));
    staticCache.set(node, result);
    return result;
  };

  const labelText = (el) => {
    const ariaLabel = el.getAttribute && el.getAttribute("aria-label");
    if (ariaLabel && normalize(ariaLabel)) return normalize(ariaLabel);
    const labelledBy = el.getAttribute && el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const root = el.getRootNode ? el.getRootNode() : document;
      const names = [];
      for (const id of labelledBy.split(/\s+/)) {
        const node = root && root.getElementById ? root.getElementById(id) : document.getElementById(id);
        if (node) names.push(node.innerText || node.textContent || "");
      }
      if (normalize(names.join(" "))) return normalize(names.join(" "));
    }
    if (el.labels && el.labels.length) {
      const text = Array.from(el.labels).map((label) => label.innerText || label.textContent || "").join(" ");
      if (normalize(text)) return normalize(text);
    }
    const direct = el.getAttribute && (el.getAttribute("title") || el.getAttribute("placeholder") || el.getAttribute("alt"));
    if (direct && normalize(direct)) return normalize(direct);
    const tag = el.tagName.toLowerCase();
    const type = tag === "input" ? normalizeType(el) : "";
    if (tag === "input" && ["button", "submit", "reset"].includes(type)) {
      return normalize(el.value || type);
    }
    if (tag === "select") {
      const selected = el.options ? el.options[el.selectedIndex] : null;
      if (selected && normalize(selected.textContent)) return normalize(selected.textContent);
    }
    return normalize(el.innerText || el.textContent || "").slice(0, 240);
  };

  const contextFor = (el) => {
    let node = parentOf(el);
    let marker = "";
    let text = "";
    for (let depth = 0; node && depth < 16; depth += 1) {
      if (!marker) marker = stableMarker(node);
      if (!text) {
        const current = staticTextFor(node);
        if (current.length >= 30) text = current;
      }
      if (marker && text) break;
      node = parentOf(node);
    }
    if (!text) {
      let fallback = parentOf(el);
      for (let depth = 0; fallback && depth < 8; depth += 1) {
        const current = staticTextFor(fallback);
        if (current.length > text.length) text = current;
        if (!marker) marker = stableMarker(fallback);
        if (text) break;
        fallback = parentOf(fallback);
      }
    }
    if (!text) text = normalize(document.title || "") + " " + location.href.split("#")[0];
    const context = (marker ? marker + "\n" : "") + text.slice(0, 4000);
    return { hash: hash64(context), preview: normalize(text).slice(0, 160) };
  };

  const matches = (match, ...values) => {
    if (match === undefined) return true;
    const needles = Array.isArray(match) ? match : [match];
    const haystack = values.filter(Boolean).join(" ").toLowerCase();
    return needles.some((needle) => haystack.includes(String(needle).toLowerCase()));
  };

  const allInteractive = [];
  const roleCounters = new Map();
  for (const el of allElements) {
    if (!interactiveSet.has(el)) continue;
    const role = roleOf(el);
    const name = labelText(el);
    const text = normalize(el.innerText || el.textContent || "").slice(0, 2000);
    const context = contextFor(el);
    const contextKey = context.hash + "|" + role;
    const within = (roleCounters.get(contextKey) || 0) + 1;
    roleCounters.set(contextKey, within);
    const base = hash64(
      location.href.split("#")[0] + "\n" + context.hash + "\n" + role + "\n" + String(within)
    );
    allInteractive.push({
      el, name, text, role, within, base, key: "",
      context: context.preview
    });
  }
  const occurrence = new Map();
  for (const item of allInteractive) {
    const count = (occurrence.get(item.base) || 0) + 1;
    occurrence.set(item.base, count);
    item.key = count > 1 ? item.base + ":" + count : item.base;
  }
  const candidates = [];
  const maxCandidates = typeof options.maxCandidates === "number" ? options.maxCandidates : 2000;
  for (const item of allInteractive) {
    const el = item.el;
    if (!options.includeHidden && !isVisible(el)) continue;
    if (el.tagName.toLowerCase() === "input" && normalizeType(el) === "hidden") continue;
    if (options.role && item.role !== options.role) continue;
    if (options.selector) {
      try {
        if (!el.matches(options.selector)) continue;
      } catch (_) {
        continue;
      }
    }
    if (!matches(options.match, item.name, item.text)) continue;
    candidates.push(item);
    if (candidates.length >= maxCandidates) break;
  }

  const elements = [];
  for (const item of candidates) {
    const key = item.key;
    const ref = options.refPrefix + "-" + String(elements.length);
    item.el.setAttribute("data-legion-ref", ref);
    const rect = item.el.getBoundingClientRect();
    const type = item.el.tagName.toLowerCase() === "input" ? normalizeType(item.el) : undefined;
    const value = (() => {
      if (type === "password") return "";
      if (item.el.tagName.toLowerCase() === "input") {
        if (type === "file" && item.el.files) {
          return Array.from(item.el.files).map((file) => file.name).join(", ");
        }
        return item.el.value ?? "";
      }
      if (item.el.tagName.toLowerCase() === "textarea" || item.el.tagName.toLowerCase() === "select") {
        return item.el.value ?? "";
      }
      if (item.el.isContentEditable) return normalize(item.el.innerText || item.el.textContent || "");
      return undefined;
    })();
    const labelTextValue = item.name;
    const placeholder = item.el.getAttribute && item.el.getAttribute("placeholder") || undefined;
    const href = item.el.tagName.toLowerCase() === "a" && item.el.href ? item.el.href : undefined;
    const state = {
      disabled: Boolean(item.el.disabled) || item.el.getAttribute("aria-disabled") === "true",
      checked: typeof item.el.checked === "boolean" ? item.el.checked :
        item.el.getAttribute("aria-checked") === "true" ? true :
          item.el.getAttribute("aria-checked") === "false" ? false : undefined,
      selected: typeof item.el.selected === "boolean" ? item.el.selected :
        item.el.getAttribute("aria-selected") === "true" ? true :
          item.el.getAttribute("aria-selected") === "false" ? false : undefined,
      focused: document.activeElement === item.el,
      required: Boolean(item.el.required) || item.el.getAttribute("aria-required") === "true",
      readonly: Boolean(item.el.readOnly)
    };
    elements.push({
      ref, key, role: item.role, name: labelTextValue, text: item.text,
      tag: item.el.tagName.toLowerCase(),
      type, value, placeholder, href,
      ...state,
      rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      inViewport: rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth,
      context: item.context
    });
  }
  const bodyText = document.body ? (document.body.innerText || document.body.textContent || "") : "";
  return {
    url: location.href,
    title: document.title,
    readyState: document.readyState,
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight,
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      devicePixelRatio: window.devicePixelRatio || 1
    },
    elements,
    text: bodyText.slice(0, 12000),
    truncated: candidates.length >= maxCandidates
  };
}
`;

export const PAGE_HELPERS_SOURCE = String.raw`
const pageNormalize = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const pageDeepFind = (root, predicate) => {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (node && node.nodeType === 1 && predicate(node)) return node;
    if (node && node.shadowRoot) stack.push(node.shadowRoot);
    if (node && node.children) {
      for (let index = node.children.length - 1; index >= 0; index -= 1) {
        stack.push(node.children[index]);
      }
    }
  }
  return null;
};
const pageFindByRef = (ref) => pageDeepFind(document, (el) =>
  el.getAttribute && el.getAttribute("data-legion-ref") === ref
);
const pageText = (el) => el ? pageNormalize(el.innerText || el.textContent || "") : "";
`;

export const PAGE_ROOT_META_SOURCE = String.raw`
function() {
  return {
    url: location.href,
    title: document.title,
    readyState: document.readyState,
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight,
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      devicePixelRatio: window.devicePixelRatio || 1
    },
    text: document.body ? (document.body.innerText || document.body.textContent || "").slice(0, 12000) : ""
  };
}
`;
