// Personal › Calendar: month grid of training days; tap a day for an overview popup.
import { h, icon, spinner, toast, errMsg, modal, fmtNum, todayISO } from "../ui.js";
import { navigate, currentQuery } from "../router.js";
import * as api from "../api.js";
import { CATEGORIES, catColor, entryCategory } from "../exercises.js";
import { ALL_CATS, isoOf, parseISO, longDate, plural, dayTotals, isEditableDay, exerciseLine, groupedExercises } from "../personal.js";

export function calendarView() {
  const today = todayISO();
  const q = currentQuery();
  const qMonth = q.get("month");
  let month = parseISO((qMonth && /^\d{4}-\d{2}$/.test(qMonth) && qMonth <= today.slice(0, 7) ? qMonth : today.slice(0, 7)) + "-01");
  const rows = new Map();          // date -> workout row
  const weights = new Map();       // date -> bodyweight row
  const loadedMonths = new Set();

  const calBox = h("section", { class: "card cal" }, spinner());

  async function loadMonth(m) {
    const key = isoOf(m).slice(0, 7);
    if (loadedMonths.has(key)) return;
    const last = new Date(m.getFullYear(), m.getMonth() + 1, 0);
    (await api.workoutsInRange(isoOf(m), isoOf(last))).forEach(r => rows.set(r.performed_on, r));
    loadedMonths.add(key);
  }

  function draw() {
    const y = month.getFullYear(), mo = month.getMonth();
    const daysIn = new Date(y, mo + 1, 0).getDate();
    const startDow = new Date(y, mo, 1).getDay();
    const isCurrent = isoOf(month).slice(0, 7) === today.slice(0, 7);
    const cells = ["S", "M", "T", "W", "T", "F", "S"].map(d => h("span", { class: "cal-dow", "aria-hidden": "true" }, d));
    for (let i = 0; i < startDow; i++) cells.push(h("span", { class: "cal-pad" }));
    let trained = 0;
    for (let d = 1; d <= daysIn; d++) {
      const iso = isoOf(new Date(y, mo, d));
      const row = rows.get(iso), bw = weights.get(iso);
      if (row) trained++;
      const cats = row ? ALL_CATS.filter(c => row.exercises.some(ex => entryCategory(ex) === c)) : [];
      const label = parseISO(iso).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })
        + (cats.length ? ": " + cats.join(", ") : "") + (bw ? `, weighed ${fmtNum(bw.weight)} ${bw.unit}` : "");
      cells.push(h("button", {
        type: "button", class: "cal-day" + (row ? " has" : "") + (iso === today ? " today" : ""),
        disabled: iso > today, "aria-label": label, title: cats.join(", "), onclick: () => openDay(iso)
      }, h("span", { class: "cal-num" }, d),
        h("span", { class: "cal-dots" }, cats.map(c => h("i", { style: { background: catColor(c) } }))),
        bw ? h("span", { class: "cal-bw", "aria-hidden": "true" }) : null));
    }
    calBox.replaceChildren(
      h("div", { class: "cal-head" },
        h("button", { type: "button", class: "icon-btn small", "aria-label": "Previous month", onclick: () => changeMonth(-1) }, icon("back", 18)),
        h("div", { class: "center" }, h("h2", null, month.toLocaleDateString(undefined, { month: "long", year: "numeric" })),
          h("span", { class: "muted small" }, plural(trained, "training day"))),
        h("button", { type: "button", class: "icon-btn small cal-next", "aria-label": "Next month", disabled: isCurrent, onclick: () => changeMonth(1) }, icon("back", 18))),
      h("div", { class: "cal-grid" }, cells),
      h("div", { class: "cal-legend" }, CATEGORIES.map(c => h("span", null, h("i", { style: { background: catColor(c) } }), c)),
        h("span", null, h("i", { class: "cal-bw-key" }), "Weigh-in")));
  }

  async function changeMonth(delta) {
    month = new Date(month.getFullYear(), month.getMonth() + delta, 1);
    history.replaceState(null, "", "#/calendar?month=" + isoOf(month).slice(0, 7));
    draw();
    try { await loadMonth(month); draw(); } catch (e) { toast(errMsg(e), "error"); }
  }

  // ---------------- Day overview popup ----------------
  function openDay(iso) {
    const row = rows.get(iso), bw = weights.get(iso);
    const unit = (row && row.unit) || "lb";
    const body = [];

    // Workout
    const workout = [h("h3", { class: "ov-title" }, icon("dumbbell", 18), "Workout")];
    if (row && row.exercises.length) {
      const { sets, volume, minutes } = dayTotals(row.exercises);
      const tile = (v, l) => h("div", { class: "ov-stat" }, h("b", null, v), h("span", null, l));
      workout.push(h("div", { class: "ov-stats" },
        tile(row.exercises.length, row.exercises.length === 1 ? "exercise" : "exercises"),
        sets ? tile(sets, sets === 1 ? "set" : "sets") : null,
        volume ? tile(`${fmtNum(Math.round(volume))}`, `${unit} total volume`) : null,
        minutes ? tile(fmtNum(minutes), "min cardio") : null));
      workout.push(groupedExercises(row.exercises, ex => exerciseLine(ex, row.dist_unit)));
      if (row.notes) workout.push(h("p", { class: "pre muted ov-notes" }, row.notes));
    } else {
      workout.push(h("p", { class: "muted" }, "No workout logged. Rest day."));
    }
    body.push(h("section", { class: "ov-section" }, workout));

    // Bodyweight
    body.push(h("section", { class: "ov-section" },
      h("h3", { class: "ov-title" }, icon("scale", 18), "Bodyweight"),
      bw ? h("p", { class: "ov-bw" }, h("b", null, `${fmtNum(bw.weight)} ${bw.unit}`)) : h("p", { class: "muted" }, "No weigh-in on this day.")));

    // Button to the Training tab for this day
    const canEdit = isEditableDay(iso);
    let close = null;
    body.push(h("button", { type: "button", class: "btn primary block", onclick: () => { close(); navigate("/train?day=" + iso); } },
      icon(canEdit ? "edit" : "dumbbell", 18), canEdit ? (row ? "Edit workout in Training" : "Update") : "Open in Training"));
    if (!canEdit) body.push(h("p", { class: "muted small center" }, "Days older than 7 days can be viewed but not edited."));

    close = modal(longDate(iso), body);
  }

  const page = h("div", { class: "page" }, h("div", { class: "page-head" }, h("h1", null, "Calendar")), calBox);
  (async () => {
    try {
      await loadMonth(month);
      draw();
    } catch (e) { calBox.replaceChildren(h("p", { class: "error-text" }, errMsg(e))); return; }
    try { (await api.bodyweights()).forEach(r => weights.set(r.measured_on, r)); draw(); }
    catch { /* calendar still works without weigh-ins (e.g. migration 006 not run yet) */ }
    const open = q.get("day");
    if (open && /^\d{4}-\d{2}-\d{2}$/.test(open) && open <= today && open.slice(0, 7) === isoOf(month).slice(0, 7)) openDay(open);
  })();
  return page;
}
