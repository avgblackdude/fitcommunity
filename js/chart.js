// Small SVG line charts for the Tracking tab: one series, recessive grid,
// crosshair + tooltip on hover/tap, drawn at the container's real width.
import { h, icon, fmtNum, todayISO } from "./ui.js";
import { parseISO, shortDate, daysAgoISO } from "./personal.js";

const SVG = "http://www.w3.org/2000/svg";
// [key, button label, long name, days back from today (inclusive: 1W = today + the 6 days before)]
export const RANGES = [["1w", "1W", "1 week", 6], ["1m", "1M", "1 month", 30], ["6m", "6M", "6 months", 182],
  ["1y", "1Y", "1 year", 365], ["all", "All", "All time", Infinity]];
// A saved range key if it still exists (old ones like "3m" fall back)
export const rangeKey = (k, fallback) => RANGES.some(r => r[0] === k) ? k : fallback;

function svg(tag, attrs = {}) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}
function niceStep(span, count) {
  const raw = span / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
}
const compact = v => Math.abs(v) >= 10000 ? fmtNum(Math.round(v / 100) / 10) + "k" : fmtNum(v);

// Points [{ d: "YYYY-MM-DD", v: number }] inside the chosen range
export function inRange(points, range) {
  const days = (RANGES.find(r => r[0] === range) || RANGES[RANGES.length - 1])[3];
  if (days === Infinity) return points;
  const from = daysAgoISO(days);
  return points.filter(p => p.d >= from);
}

// Segmented 1W / 1M / 6M / 1Y / All control
export function rangeToggle(current, onPick) {
  return h("div", { class: "seg", role: "tablist", "aria-label": "Time range" }, RANGES.map(([key, label]) => h("button", {
    type: "button", class: "seg-btn" + (current === key ? " on" : ""), role: "tab", "aria-selected": String(current === key),
    onclick: () => onPick(key)
  }, label)));
}

// "Wed, Dec 9" (+ year when it isn't this year)
export const longDay = iso => parseISO(iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric",
  year: iso.slice(0, 4) === todayISO().slice(0, 4) ? undefined : "numeric" });

// Full chart. width = pixels available (pass the parent's clientWidth).
// Tapping a point selects it (shown in the readout under the chart); ‹ › step through the points.
// selected = date to start on, onSelect(date) = told when the selection changes (to keep it across redraws).
export function lineChart(points, { width = 600, unit = "", label = "Value", name = label, fmt = fmtNum, selected = null, onSelect = null } = {}) {
  const W = Math.max(260, Math.min(900, Math.round(width))), H = W < 500 ? 200 : 220, L = 46, R = 12, T = 12, B = 26;
  const pts = points.map(p => ({ ...p, t: parseISO(p.d).getTime() }));
  let lo = Math.min(...pts.map(p => p.v)), hi = Math.max(...pts.map(p => p.v));
  const pad = Math.max(1, (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1);
  lo -= pad; hi += pad;
  const step = niceStep(hi - lo, 4);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  if (lo < 0 && Math.min(...pts.map(p => p.v)) >= 0) lo = 0;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const x = t => L + (t1 === t0 ? (W - L - R) / 2 : ((t - t0) / (t1 - t0)) * (W - L - R));
  const y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);

  const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img",
    "aria-label": `${label} from ${shortDate(pts[0].d)} to ${shortDate(pts[pts.length - 1].d)}: ${fmt(pts[0].v)} to ${fmt(pts[pts.length - 1].v)} ${unit}` });
  for (let v = lo; v <= hi + step / 2; v += step) {
    root.append(svg("line", { class: "grid", x1: L, x2: W - R, y1: y(v), y2: y(v) }));
    const t = svg("text", { class: "axis", x: L - 8, y: y(v) + 4, "text-anchor": "end" }); t.textContent = compact(v); root.append(t);
  }
  const xl = (p, anchor) => { const t = svg("text", { class: "axis", x: x(p.t), y: H - 6, "text-anchor": anchor }); t.textContent = shortDate(p.d); root.append(t); };
  xl(pts[0], "start"); if (pts.length > 1) xl(pts[pts.length - 1], "end");

  const line = pts.map((p, i) => (i ? "L" : "M") + x(p.t).toFixed(1) + " " + y(p.v).toFixed(1)).join(" ");
  if (pts.length > 1) {
    root.append(svg("path", { class: "area", d: `${line} L${x(t1).toFixed(1)} ${H - B} L${x(t0).toFixed(1)} ${H - B} Z` }));
    root.append(svg("path", { class: "line", d: line }));
  }
  if (pts.length <= 40) pts.forEach(p => root.append(svg("circle", { class: "dot", cx: x(p.t), cy: y(p.v), r: 3.5 })));

  const cross = svg("line", { class: "grid cross", y1: T, y2: H - B, visibility: "hidden" });
  const focus = svg("circle", { class: "dot", r: 5.5, visibility: "hidden" });
  const hit = svg("rect", { class: "hit", x: L, y: 0, width: W - L - R, height: H });
  root.append(cross, focus, hit);
  const tip = h("div", { class: "chart-tip", hidden: true });
  const valText = p => `${fmt(p.v)}${unit ? " " + unit : ""}`;

  // Crosshair + big dot on one point (or hidden)
  const mark = p => {
    const vis = p ? "visible" : "hidden";
    cross.setAttribute("visibility", vis); focus.setAttribute("visibility", vis);
    if (!p) return;
    const px = x(p.t), py = y(p.v);
    cross.setAttribute("x1", px); cross.setAttribute("x2", px);
    focus.setAttribute("cx", px); focus.setAttribute("cy", py);
  };
  const nearest = ev => {
    const box = root.getBoundingClientRect();
    const sx = (ev.clientX - box.left) * (W / box.width);
    return pts.reduce((bi, q, i) => Math.abs(x(q.t) - sx) < Math.abs(x(pts[bi].t) - sx) ? i : bi, 0);
  };

  // ---- Selected point + readout with ‹ › ----
  let sel = selected ? pts.findIndex(p => p.d === selected) : -1;
  const prev = h("button", { type: "button", class: "icon-btn small", "aria-label": "Previous entry", onclick: () => pick(sel - 1) }, icon("back", 18));
  const next = h("button", { type: "button", class: "icon-btn small chart-next", "aria-label": "Next entry", onclick: () => pick(sel + 1) }, icon("back", 18));
  const info = h("div", { class: "chart-read-info", "aria-live": "polite" });
  const readout = h("div", { class: "chart-readout", tabindex: "0", "aria-label": `${name}: selected entry. Use the left and right arrow keys to move.`,
    onkeydown: e => {
      if (e.key === "ArrowLeft") { e.preventDefault(); pick(sel < 0 ? pts.length - 1 : sel - 1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); pick(sel < 0 ? 0 : sel + 1); }
    } }, prev, info, next);
  function drawReadout() {
    if (sel < 0) {
      info.replaceChildren(h("span", { class: "muted small" }, "Tap a point to see its value"));
    } else {
      const p = pts[sel];
      info.replaceChildren(h("b", null, valText(p)), h("span", { class: "muted small" }, `${name} · ${longDay(p.d)}`));
    }
    prev.disabled = sel <= 0;
    next.disabled = sel < 0 || sel >= pts.length - 1;
    mark(sel >= 0 ? pts[sel] : null);
  }
  function pick(i) {
    if (i < 0 || i >= pts.length || i === sel) return;
    sel = i; tip.hidden = true; drawReadout();
    if (onSelect) onSelect(pts[i].d);
  }

  // Hover (mouse) = preview tooltip; tap/click = select
  hit.addEventListener("pointermove", ev => {
    if (ev.pointerType !== "mouse") return;
    const p = pts[nearest(ev)], box = root.getBoundingClientRect();
    mark(p);
    tip.textContent = `${valText(p)} · ${shortDate(p.d)}`;
    tip.style.left = Math.min(Math.max(x(p.t) * box.width / W, 70), box.width - 70) + "px";
    tip.style.top = (y(p.v) * box.height / H) + "px";
    tip.hidden = false;
  });
  hit.addEventListener("pointerleave", () => { tip.hidden = true; mark(sel >= 0 ? pts[sel] : null); });
  hit.addEventListener("click", ev => pick(nearest(ev)));
  drawReadout();
  return h("div", { class: "chart" }, root, tip, readout);
}

// Tiny trend line for list rows (decorative; the row text carries the numbers)
export function sparkline(points, { width = 96, height = 28 } = {}) {
  const root = svg("svg", { class: "spark", viewBox: `0 0 ${width} ${height}`, width, height, "aria-hidden": "true" });
  if (points.length < 2) return root;
  const vs = points.map(p => p.v), lo = Math.min(...vs), hi = Math.max(...vs);
  const ts = points.map(p => parseISO(p.d).getTime()), t0 = ts[0], t1 = ts[ts.length - 1];
  const x = t => 2 + (t1 === t0 ? 0 : ((t - t0) / (t1 - t0)) * (width - 4));
  const y = v => hi === lo ? height / 2 : 3 + (1 - (v - lo) / (hi - lo)) * (height - 6);
  root.append(svg("path", { class: "line", d: points.map((p, i) => (i ? "L" : "M") + x(ts[i]).toFixed(1) + " " + y(p.v).toFixed(1)).join(" ") }));
  root.append(svg("circle", { class: "end", cx: x(t1), cy: y(vs[vs.length - 1]), r: 2.5 }));
  return root;
}
