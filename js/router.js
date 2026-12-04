// Minimal hash router: #/feed, #/post/123, #/u/name?tab=x ...
const routes = [];
let cleanups = [];
let renderFn = null;

export function route(pattern, handler, opts = {}) {
  const keys = [];
  const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return "([^/]+)"; }) + "/?$");
  routes.push({ re, keys, handler, opts });
}

export function navigate(path, { replace = false } = {}) {
  const target = "#" + path;
  if (location.hash === target) { resolve(); return; }
  if (replace) { history.replaceState(null, "", target); resolve(); }
  else location.hash = target;
}

export function currentPath() {
  const raw = location.hash.slice(1) || "/";
  return raw.split("?")[0] || "/";
}
export function currentQuery() {
  const raw = location.hash.slice(1);
  const i = raw.indexOf("?");
  return new URLSearchParams(i >= 0 ? raw.slice(i + 1) : "");
}

// Run a function when the user leaves the current page (e.g. stop live updates)
export function onLeave(fn) { cleanups.push(fn); }

export function resolve() {
  cleanups.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
  cleanups = [];
  const path = currentPath();
  for (const r of routes) {
    const m = path.match(r.re);
    if (m) {
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return renderFn(r, params, currentQuery(), path);
    }
  }
  return renderFn(null, {}, currentQuery(), path);
}

export function startRouter(render) {
  renderFn = render;
  window.addEventListener("hashchange", resolve);
  resolve();
}
