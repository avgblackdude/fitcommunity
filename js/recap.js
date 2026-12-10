// Weekly recap: last week's summary card on Training (shareable) + its feed card.
import { h, icon, toast, errMsg, modal, fmtNum, todayISO } from "./ui.js";
import { navigate } from "./router.js";
import * as api from "./api.js";
import { session } from "./auth.js";
import { entryCategory } from "./exercises.js";
import { addDaysISO, parseISO, num, toUnit, plural, signed, ALL_CATS, catTag } from "./personal.js";

// Monday of the week `iso` is in
export function weekStartISO(iso) {
  const d = parseISO(iso);
  return addDaysISO(iso, -((d.getDay() + 6) % 7));
}
const rangeLabel = (a, b) => {
  const f = iso => parseISO(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${f(a)} – ${f(b)}`;
};

// Summary of one Monday-Sunday week from the stored day rows and weigh-ins
export function buildRecap(rows, weights, unit, goal, start) {
  const end = addDaysISO(start, 6);
  const days = rows.filter(r => r.performed_on >= start && r.performed_on <= end);
  let sets = 0, volume = 0, minutes = 0;
  const prs = [], catCount = new Map();
  for (const r of days) {
    for (const ex of r.exercises || []) {
      const cat = entryCategory(ex);
      catCount.set(cat, (catCount.get(cat) || 0) + 1);
      if (ex.cardio) { minutes += num(ex.cardio.minutes); continue; }
      for (const s of ex.sets || []) {
        const reps = num(s.reps), wt = toUnit(num(s.weight), r.unit || "lb", unit);
        if (!reps) continue;
        sets++; volume += reps * wt;
        if (s.pr) {   // keep the best PR per lift
          const k = ex.name.trim().toLowerCase(), cur = prs.find(p => p.key === k);
          const pr = { key: k, exercise: ex.name, weight: wt ? Math.round(wt * 10) / 10 : null, reps, unit };
          if (!cur) prs.push(pr);
          else if ((pr.weight || 0) > (cur.weight || 0) || (!pr.weight && !cur.weight && pr.reps > cur.reps)) Object.assign(cur, pr);
        }
      }
    }
  }
  // Bodyweight change: last weigh-in of the week vs the one before the week (or the week's first)
  const bw = w => toUnit(w.weight, w.unit, unit);
  const inWeek = weights.filter(w => w.measured_on >= start && w.measured_on <= end);
  const before = weights.filter(w => w.measured_on < start).pop();
  let bw_change = null;
  if (inWeek.length && (before || inWeek.length > 1)) bw_change = Math.round((bw(inWeek[inWeek.length - 1]) - bw(before || inWeek[0])) * 10) / 10;
  const cats = ALL_CATS.filter(c => catCount.has(c) && c !== "Other").sort((a, b) => catCount.get(b) - catCount.get(a)).slice(0, 4);
  return { week_start: start, week_end: end, sessions: days.length, sets, volume: Math.round(volume), minutes, unit,
    prs: prs.slice(0, 12).map(({ key, ...p }) => p), bw_change, cats, goal: goal || null, goal_met: goal ? days.length >= goal : null };
}

const tile = (n, label, cls = "") => h("div", { class: "stat-tile" + cls }, h("b", null, n), h("span", null, label));
function recapBody(r) {
  return [
    h("div", { class: "stat-tiles" },
      tile(r.sessions, r.sessions === 1 ? "session" : "sessions", r.goal_met ? " pr-tile" : ""),
      r.volume ? tile(fmtNum(r.volume), `${r.unit} volume`) : null,
      r.sets ? tile(r.sets, r.sets === 1 ? "set" : "sets") : null,
      r.prs && r.prs.length ? tile([icon("trophy", 16), " ", r.prs.length], r.prs.length === 1 ? "new PR" : "new PRs", " pr-tile") : null),
    r.goal ? h("p", { class: "recap-goal" + (r.goal_met ? " good" : " muted") },
      r.goal_met ? `✓ Weekly goal hit (${r.sessions}/${r.goal})` : `Weekly goal: ${r.sessions}/${r.goal}`) : null,
    r.cats && r.cats.length ? h("div", { class: "chips" }, r.cats.map(c => catTag(c))) : null,
    r.prs && r.prs.length ? h("ul", { class: "ex-list recap-prs" }, r.prs.map(p => h("li", null,
      h("span", { class: "ex-name" }, p.exercise),
      h("b", { class: "pr-mark" }, p.weight ? `${fmtNum(p.weight)} ${p.unit} × ${p.reps}` : `${p.reps} reps`, h("span", { class: "pr-chip" }, "PR"))))) : null,
    r.bw_change != null ? h("p", { class: "muted small" }, `Bodyweight ${signed(r.bw_change)} ${r.unit}`) : null];
}

// Feed card content for a recap post
export function recapView(r) {
  if (!r) return null;
  return h("div", { class: "recap" },
    h("div", { class: "recap-head" }, icon("calendar", 18), h("b", null, "Weekly recap"),
      h("span", { class: "muted small" }, rangeLabel(r.week_start, r.week_end))),
    recapBody(r));
}

// Training: last week's recap until dismissed (once per week). Hidden if nothing was logged.
export function recapCard(rows, weights, unit) {
  const el = h("section", { class: "card recap-card", hidden: true });
  const start = addDaysISO(weekStartISO(todayISO()), -7);
  if (localStorage.getItem("fc.recapSeen") === start) return el;
  (async () => {
    let goal = null;
    try { const p = await api.weekProgress(); goal = p && p.goal; } catch { /* migration 008 not run */ }
    const r = buildRecap(rows, weights, unit, goal, start);
    if (!r.sessions) return;
    const dismiss = () => { localStorage.setItem("fc.recapSeen", start); el.remove(); };
    el.replaceChildren(
      h("div", { class: "recap-head" }, icon("calendar", 18), h("b", null, "Your week"),
        h("span", { class: "muted small grow" }, rangeLabel(r.week_start, r.week_end)),
        h("button", { type: "button", class: "icon-btn small", "aria-label": "Dismiss recap", onclick: dismiss }, icon("close", 18))),
      ...recapBody(r).filter(Boolean),
      ...(session.profile && session.profile.is_private ? []   // private profiles don't post
        : [h("button", { type: "button", class: "btn primary block", onclick: () => share(r, dismiss) }, icon("upload", 18), "Share to feed")]));
    el.hidden = false;
  })();
  return el;
}

function share(recap, done) {
  const caption = h("textarea", { class: "input", rows: 3, maxlength: 2000, placeholder: "How did the week go? (optional)" });
  const post = h("button", { class: "btn primary block", type: "button", onclick: async () => {
    post.disabled = true;
    try {
      const { id } = await api.createPost({ kind: "recap", body: caption.value.trim(), recap });
      close(); done(); toast("Recap shared! 🎉"); navigate("/post/" + id);
    } catch (e) {
      toast(/recap/.test(e.message || "") ? "Run migration 009_recap.sql in Supabase first." : errMsg(e), "error");
      post.disabled = false;
    }
  } }, "Share");
  const close = modal("Share your week", [
    h("p", { class: "muted small" }, `${rangeLabel(recap.week_start, recap.week_end)} · ${plural(recap.sessions, "session")}`),
    h("label", { class: "field" }, h("span", null, "Caption"), caption), post]);
}
