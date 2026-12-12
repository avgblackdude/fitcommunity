// Shared helpers for the Personal tabs (Training · Calendar · Tracking).
import { h, fmtNum, todayISO } from "./ui.js";
import { CATEGORIES, catColor, entryCategory, isCardio } from "./exercises.js";

export const EDIT_DAYS = 7;          // days that can still be edited (matches the database rule)
export const ALL_CATS = [...CATEGORIES, "Other"];
export const LB_PER_KG = 2.20462;

export const isoOf = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
export const parseISO = s => new Date(s + "T00:00:00");
export function daysAgoISO(n) { const d = new Date(); d.setDate(d.getDate() - n); return isoOf(d); }
export function addDaysISO(iso, n) { const d = parseISO(iso); d.setDate(d.getDate() + n); return isoOf(d); }
export const isEditableDay = iso => iso >= daysAgoISO(EDIT_DAYS) && iso <= todayISO();

export function dayLabel(iso) {
  if (iso === todayISO()) return "Today";
  if (iso === daysAgoISO(1)) return "Yesterday";
  return parseISO(iso).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric", year: iso.slice(0, 4) === todayISO().slice(0, 4) ? undefined : "numeric" });
}
export const longDate = iso => parseISO(iso).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
export const shortDate = iso => parseISO(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: iso.slice(0, 4) === todayISO().slice(0, 4) ? undefined : "numeric" });

export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const num = v => (v === "" || v == null ? 0 : Math.max(0, Number(v) || 0));
export const signed = n => (n > 0 ? "+" : n < 0 ? "−" : "±") + fmtNum(Math.abs(n));

// Convert a weight between lb and kg
export function toUnit(w, from, to) {
  w = Number(w) || 0;
  if (!from || from === to) return w;
  return to === "lb" ? w * LB_PER_KG : w / LB_PER_KG;
}
export const displayUnit = () => localStorage.getItem("fc.unit") || "lb";

// Totals for a list of stored/serialized exercises
export function dayTotals(exercises) {
  let sets = 0, volume = 0, minutes = 0;
  exercises.forEach(ex => {
    if (ex.cardio) minutes += num(ex.cardio.minutes);
    else (ex.sets || []).forEach(s => { if (num(s.reps) > 0) { sets++; volume += num(s.reps) * num(s.weight); } });
  });
  return { sets, volume, minutes };
}

export function summaryChips(exercises, unit) {
  const { sets, volume, minutes } = dayTotals(exercises);
  return h("div", { class: "chips" },
    h("span", { class: "chip" }, plural(exercises.length, "exercise")),
    sets ? h("span", { class: "chip" }, plural(sets, "set")) : null,
    volume ? h("span", { class: "chip" }, `${fmtNum(Math.round(volume))} ${unit} volume`) : null,
    minutes ? h("span", { class: "chip" }, `${fmtNum(minutes)} min cardio`) : null);
}

// Group every logged (non-cardio) exercise by name -> per-day stats in `unit`
// (used by Tracking's charts and Training's PR detection)
export function buildLifts(workouts, unit) {
  const map = new Map();
  for (const w of workouts) {
    for (const ex of w.exercises || []) {
      if (isCardio(ex) || !ex.sets || !ex.sets.length) continue;
      const key = ex.name.trim().toLowerCase();
      if (!map.has(key)) map.set(key, { key, name: ex.name.trim(), category: entryCategory(ex), byDay: new Map() });
      const lift = map.get(key);
      const day = lift.byDay.get(w.performed_on) || { d: w.performed_on, top: 0, volume: 0, reps: 0 };
      for (const s of ex.sets) {
        const reps = num(s.reps), wt = toUnit(num(s.weight), w.unit || "lb", unit);
        if (!reps) continue;
        day.top = Math.max(day.top, wt);
        day.volume += reps * wt;
        day.reps = Math.max(day.reps, reps);
      }
      lift.byDay.set(w.performed_on, day);
    }
  }
  return [...map.values()].map(l => {
    const days = [...l.byDay.values()].filter(d => d.reps > 0).sort((a, b) => a.d < b.d ? -1 : 1)
      .map(d => ({ ...d, top: Math.round(d.top * 10) / 10, volume: Math.round(d.volume) }));
    const bodyweightOnly = days.every(d => d.top === 0);
    return { ...l, days, bodyweightOnly, last: days.length ? days[days.length - 1].d : "" };
  }).filter(l => l.days.length).sort((a, b) => b.days.length - a.days.length || (a.last < b.last ? 1 : -1));
}

// Weight key for PRs: in the chosen unit, rounded to 0.1 (0 = bodyweight only)
const weightKey = wt => Math.round(wt * 10) / 10;

// Every weight done per lift and the most reps at it:
// Map(lift name lowercased → Map(weight → max reps)), weights in `unit`. Cardio is skipped.
export function repsByWeight(workouts, unit) {
  const out = new Map();
  for (const w of workouts) {
    for (const ex of w.exercises || []) {
      if (isCardio(ex) || !ex.sets || !ex.name) continue;
      const key = ex.name.trim().toLowerCase();
      const m = out.get(key) || new Map();
      for (const s of ex.sets) {
        const reps = num(s.reps);
        if (!(reps > 0)) continue;
        const wk = weightKey(toUnit(num(s.weight), w.unit || "lb", unit));
        m.set(wk, Math.max(m.get(wk) || 0, reps));
      }
      if (m.size) out.set(key, m);
    }
  }
  return out;
}

// PR rule (user's design): a set is a PR when it's a weight never done before on this
// exercise, or that weight for more reps than ever. Sets are checked in order against
// earlier days AND earlier sets the same day, so several sets can be PRs. The first
// time an exercise is ever done (no history) has no PRs. Flags them with pr: true,
// clears the rest, and returns the PR sets. Weights are in the day's unit.
export function markPRs(ex, history) {
  const prs = [];
  if (history && history.size && ex.sets) {
    const seen = new Map(history);
    for (const s of ex.sets) {
      const reps = num(s.reps);
      if (!(reps > 0)) continue;
      const wk = weightKey(num(s.weight));
      if (!seen.has(wk) || reps > seen.get(wk)) prs.push(s);
      seen.set(wk, Math.max(seen.get(wk) || 0, reps));
    }
  }
  (ex.sets || []).forEach(s => { if (prs.includes(s)) s.pr = true; else delete s.pr; });
  return prs;
}

export const catTag = cat => h("span", { class: "cat-tag", style: { "--cat": catColor(cat) } }, cat);

// One read-only exercise line: name + sets (or minutes · distance)
export function exerciseLine(ex, distUnit = "mi") {
  const detail = ex.cardio
    ? [ex.cardio.minutes ? fmtNum(ex.cardio.minutes) + " min" : "", ex.cardio.distance ? fmtNum(ex.cardio.distance) + " " + (ex.cardio.distUnit || distUnit) : ""].filter(Boolean).join(" · ")
    : setsText(ex.sets);
  return h("div", { class: "entry-card ro" }, h("span", { class: "ex-name" }, ex.name), h("span", { class: "ex-sets" }, detail || "—"));
}

// "8×135, 5×155 PR" with the PR set highlighted (returns nodes)
export function setsText(sets) {
  const out = [];
  (sets || []).filter(s => s && (s.reps || s.weight)).forEach((s, i) => {
    if (i) out.push(", ");
    const t = s.weight ? `${s.reps || 0}×${fmtNum(s.weight)}` : `${s.reps || 0} reps`;
    out.push(s.pr ? h("b", { class: "pr-mark", title: "Personal record" }, t, h("span", { class: "pr-chip" }, "PR")) : t);
  });
  return out.length ? out : "";
}

// Exercises grouped by body part, each group with its colored tag
export function groupedExercises(exercises, render) {
  return ALL_CATS.map(cat => {
    const items = exercises.map((ex, i) => [ex, i]).filter(([ex]) => entryCategory(ex) === cat);
    if (!items.length) return null;
    return h("div", { class: "cat-section", style: { "--cat": catColor(cat) } },
      h("h3", { class: "cat-head" }, catTag(cat), h("span", { class: "muted small" }, plural(items.length, "exercise"))),
      items.map(([ex, i]) => render(ex, i)));
  }).filter(Boolean);
}
