// Weekly goal + streak: the ring card on Training and the goal picker (Settings).
import { h, icon, toast, errMsg, modal } from "./ui.js";
import * as api from "./api.js";

const NS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs) => { const el = document.createElementNS(NS, tag); for (const k in attrs) el.setAttribute(k, attrs[k]); return el; };
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

// Progress ring: `done` of `goal`
function ring(done, goal, size = 58) {
  const r = (size - 8) / 2, c = 2 * Math.PI * r, pct = Math.min(1, done / goal);
  const el = svg("svg", { width: size, height: size, viewBox: `0 0 ${size} ${size}`, class: "goal-ring", "aria-hidden": "true" });
  el.append(svg("circle", { cx: size / 2, cy: size / 2, r, class: "goal-ring-bg" }),
    svg("circle", { cx: size / 2, cy: size / 2, r, class: "goal-ring-fg" + (pct >= 1 ? " done" : ""),
      "stroke-dasharray": `${c * pct} ${c}`, transform: `rotate(-90 ${size / 2} ${size / 2})` }));
  const t = svg("text", { x: "50%", y: "50%", "dominant-baseline": "central", "text-anchor": "middle", class: "goal-ring-text" });
  t.textContent = `${done}/${goal}`;
  el.append(t);
  return el;
}

// Select with Off + 1-7 sessions; saves straight to the profile
export function goalSelect(current, onSaved) {
  return h("select", { class: "input", "aria-label": "Weekly goal", onchange: async e => {
    const v = Number(e.target.value) || null;
    try { await api.setWeeklyGoal(v); toast(v ? `Goal set: ${plural(v, "session")} a week` : "Weekly goal turned off"); onSaved && onSaved(v); }
    catch (err) { toast(/weekly_goal/.test(err.message || "") ? "Run migration 008_weekly_goal.sql in Supabase first." : errMsg(err), "error"); }
  } },
    h("option", { value: "", selected: !current }, "Off"),
    [1, 2, 3, 4, 5, 6, 7].map(n => h("option", { value: n, selected: current === n }, plural(n, "session") + " a week")));
}

// Card at the top of Training. el.refresh() reloads the numbers (after a save).
export function goalCard() {
  const el = h("section", { class: "card goal-card", hidden: true });
  function openPicker(goal) {
    const close = modal("Weekly goal", [
      h("p", { class: "muted small" }, "How many days a week do you want to train? Hit it week after week to build a streak."),
      h("label", { class: "field" }, h("span", null, "Goal"), goalSelect(goal, () => { close(); refresh(); }))]);
  }
  async function refresh() {
    let p;
    try { p = await api.weekProgress(); } catch { el.hidden = true; return; }   // migration 008 not run yet
    if (!p) { el.hidden = true; return; }
    el.hidden = false;
    if (!p.goal) {
      el.replaceChildren(
        h("div", { class: "grow" }, h("b", null, "Set a weekly goal"),
          h("p", { class: "muted small" }, p.this_week ? `You've trained ${plural(p.this_week, "day")} this week. A goal turns that into a streak.` : "Pick how many days a week you'll train and build a streak.")),
        h("button", { type: "button", class: "btn primary small", onclick: () => openPicker(null) }, "Set goal"));
      return;
    }
    const left = Math.max(0, p.goal - p.this_week);
    el.replaceChildren(ring(p.this_week, p.goal),
      h("div", { class: "grow" },
        h("b", null, left ? `${plural(left, "more day")} to hit your goal` : "Weekly goal hit! 🎉"),
        h("p", { class: "muted small" }, `${p.this_week} of ${p.goal} this week`,
          p.streak ? [" · ", h("span", { class: "streak" }, `🔥 ${p.streak}-week streak`)] : "")),
      h("button", { type: "button", class: "icon-btn small", "aria-label": "Change weekly goal", onclick: () => openPicker(p.goal) }, icon("edit", 18)));
  }
  el.refresh = refresh;
  refresh();
  return el;
}
