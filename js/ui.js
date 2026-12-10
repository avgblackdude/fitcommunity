// Small DOM helpers. All user-provided text goes through text nodes
// (never innerHTML), so posts and comments can't inject HTML or scripts.

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "style" && typeof v === "object") {
        for (const [sk, sv] of Object.entries(v)) sk.startsWith("--") ? el.style.setProperty(sk, sv) : (el.style[sk] = sv);
      }
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k === "value") el.value = v;
      else if (k === "checked" || k === "disabled" || k === "selected" || k === "hidden") el[k] = !!v;
      else if (k === "dataset") Object.assign(el.dataset, v);
      else el.setAttribute(k, v === true ? "" : String(v));
    }
  }
  appendKids(el, kids);
  return el;
}

export function appendKids(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false || k === true) continue;
    el.append(k instanceof Node ? k : String(k));
  }
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);

export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

// ---- Icons (fixed SVG markup, no user data) ----
const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  groups: '<circle cx="9" cy="8" r="3.2"/><circle cx="17" cy="9.5" r="2.5"/><path d="M3 19c.6-3.3 3-5 6-5s5.4 1.7 6 5"/><path d="M15 14.2c2.6-.3 4.9 1 5.6 4.3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
  thumb: '<path d="M7 10v11"/><path d="M7 10l4-7c1.7 0 2.7 1.3 2.4 3L13 9h5.5a2 2 0 0 1 2 2.4l-1.4 7.2A2 2 0 0 1 17.1 20H7"/><path d="M3 10h4v11H3z"/>',
  bell: '<path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  shield: '<path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  comment: '<path d="M21 12a8 8 0 0 1-11.8 7L4 20l1.2-4.4A8 8 0 1 1 21 12z"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  dumbbell: '<path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/>',
  trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  logout: '<path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l5-5-5-5M15 12H3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  scale: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M8.5 9.5a5 5 0 0 1 7 0L13 12"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>'
};
export function icon(name, size = 22) {
  const span = document.createElement("span");
  span.className = "ico";
  span.setAttribute("aria-hidden", "true");
  span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ""}</svg>`;
  return span;
}

// ---- Avatars: the person's photo, or a hand-drawn stick figure ----
const STICK = '<svg viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">'
  + '<circle cx="20" cy="11.5" r="5.2"/><path d="M20 16.8v11"/><path d="M11.5 21.5l8.5-2.6 8.5 2.6"/><path d="M20 27.8l-6 8M20 27.8l6 8"/></svg>';
const photoOk = url => typeof url === "string" && /^https:\/\/[^/]+\/storage\/v1\/object\/public\/avatars\//.test(url);
export function avatar(user, size = 40) {
  const box = h("span", { class: "avatar", "aria-hidden": "true", style: { width: size + "px", height: size + "px" } });
  const stick = () => { box.classList.remove("has-photo"); box.innerHTML = STICK; };
  if (user && photoOk(user.avatar_url)) {
    box.classList.add("has-photo");
    box.append(h("img", { src: user.avatar_url, alt: "", loading: "lazy", decoding: "async", onerror: stick }));
  } else stick();
  return box;
}

export const displayName = u => (u && (u.display_name || u.username)) || "Unknown";

// ---- Time ----
export function timeAgo(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return Math.round(s / 60) + "m";
  if (s < 86400) return Math.round(s / 3600) + "h";
  if (s < 86400 * 7) return Math.round(s / 86400) + "d";
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: s > 86400 * 300 ? "numeric" : undefined });
}
export const fmtDate = d => new Date(d + (d.length === 10 ? "T00:00:00" : "")).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
export const fmtNum = n => (n == null || n === "" ? "" : (Math.round(Number(n) * 10) / 10).toLocaleString());
export const todayISO = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };

// ---- Errors: show friendly text for database messages ----
export function errMsg(e) {
  const m = (e && (e.message || e.error_description || e.msg)) || String(e || "Something went wrong");
  if (m.includes("RATE_LIMIT:")) return m.split("RATE_LIMIT:")[1].trim();
  if (/row-level security|violates row-level/i.test(m)) return "You don't have permission to do that.";
  if (/duplicate key/i.test(m)) return "That already exists.";
  if (/Failed to fetch|NetworkError/i.test(m)) return "Can't reach the server. Check your connection.";
  return m;
}

// ---- Toast ----
let toastTimer;
export function toast(msg, kind = "") {
  let t = $("#toast");
  if (!t) { t = h("div", { id: "toast", role: "status", "aria-live": "polite" }); document.body.append(t); }
  t.className = "toast show " + kind;
  t.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = "toast"; }, 3200);
}

// ---- Modal ----
export function modal(title, body, { onClose, wide } = {}) {
  const prevFocus = document.activeElement;
  const close = () => {
    overlay.remove();
    document.removeEventListener("keydown", onKey);
    onClose && onClose();
    prevFocus && prevFocus.focus && prevFocus.focus();
  };
  const onKey = e => { if (e.key === "Escape") close(); };
  const box = h("div", { class: "modal" + (wide ? " wide" : ""), role: "dialog", "aria-modal": "true", "aria-label": title },
    h("div", { class: "modal-head" },
      h("h2", null, title),
      h("button", { class: "icon-btn", "aria-label": "Close", onclick: close }, icon("close"))),
    h("div", { class: "modal-body" }, body));
  const overlay = h("div", { class: "overlay", onclick: e => { if (e.target === overlay) close(); } }, box);
  document.body.append(overlay);
  document.addEventListener("keydown", onKey);
  const first = box.querySelector("input, textarea, select, button.primary");
  (first || box).focus && setTimeout(() => (first || box).focus(), 30);
  return close;
}

export function confirmDialog(message, { ok = "Confirm", danger = false } = {}) {
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); close(); } };
    const close = modal("Are you sure?", [
      h("p", null, message),
      h("div", { class: "row end" },
        h("button", { class: "btn ghost", onclick: () => finish(false) }, "Cancel"),
        h("button", { class: "btn " + (danger ? "danger" : "primary"), onclick: () => finish(true) }, ok))
    ], { onClose: () => { if (!done) { done = true; resolve(false); } } });
  });
}

export function promptDialog(title, label, { placeholder = "", ok = "Send", maxLength = 500 } = {}) {
  return new Promise(resolve => {
    let done = false;
    const ta = h("textarea", { class: "input", rows: 3, placeholder, maxlength: maxLength });
    const finish = v => { if (!done) { done = true; resolve(v); close(); } };
    const close = modal(title, [
      h("label", { class: "field" }, h("span", null, label), ta),
      h("div", { class: "row end" },
        h("button", { class: "btn ghost", onclick: () => finish(null) }, "Cancel"),
        h("button", { class: "btn primary", onclick: () => { const v = ta.value.trim(); if (v) finish(v); else ta.focus(); } }, ok))
    ], { onClose: () => { if (!done) { done = true; resolve(null); } } });
  });
}

// ---- Popup menu (for ⋯ buttons) ----
export function popupMenu(anchor, items) {
  document.querySelectorAll(".menu").forEach(m => m.remove());
  const menu = h("div", { class: "menu", role: "menu" },
    items.filter(Boolean).map(it => h("button", {
      class: "menu-item" + (it.danger ? " danger" : ""), role: "menuitem",
      onclick: e => { e.stopPropagation(); menu.remove(); it.action(); }
    }, it.label)));
  document.body.append(menu);
  const r = anchor.getBoundingClientRect();
  const left = Math.min(window.innerWidth - menu.offsetWidth - 8, r.right - menu.offsetWidth);
  menu.style.left = Math.max(8, left) + "px";
  const below = r.bottom + 6 + menu.offsetHeight < window.innerHeight;
  menu.style.top = (below ? r.bottom + 6 : r.top - menu.offsetHeight - 6) + window.scrollY + "px";
  const away = e => { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener("click", away, true); } };
  setTimeout(() => document.addEventListener("click", away, true));
  menu.querySelector("button") && menu.querySelector("button").focus();
}

export function spinner() { return h("div", { class: "spinner", role: "status", "aria-label": "Loading" }); }
export function empty(title, text, action) {
  return h("div", { class: "empty" }, h("h3", null, title), text && h("p", null, text), action);
}

export function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

export function slugify(s) {
  return s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 40);
}
