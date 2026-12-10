// Personal › Training: log one day's workout (exercises grouped by body part) and that day's bodyweight.
import { h, icon, spinner, toast, errMsg, modal, confirmDialog, fmtNum, todayISO } from "../ui.js";
import { navigate, currentQuery, onLeave } from "../router.js";
import { session } from "../auth.js";
import { startRest } from "../restTimer.js";
import { goalCard } from "../goal.js";
import { recapCard } from "../recap.js";
import * as api from "../api.js";
import { CATEGORIES, catColor, entryCategory, isCardio, allExercises, myExercises, loadMyExercises, rememberMyExercise, forgetMyExercise, onMyExercisesChange } from "../exercises.js";
import { EDIT_DAYS, ALL_CATS, parseISO, daysAgoISO, addDaysISO, dayLabel, plural, num, toUnit, summaryChips, catTag, exerciseLine, bestsFrom, markPRs } from "../personal.js";

const SAVE_DELAY = 700;
const whenText = iso => { const l = dayLabel(iso); return l === "Today" || l === "Yesterday" ? l.toLowerCase() : l; };

// Turn the editable day state into what is stored. Only exercises with real work
// are saved: a set with reps, or cardio minutes ("detailed exercises required").
function serialize(day) {
  const out = [];
  for (const ex of day.exercises) {
    const category = entryCategory(ex);
    if (isCardio(ex)) {
      const minutes = num(ex.cardio.minutes), distance = num(ex.cardio.distance);
      if (minutes > 0) out.push({ name: ex.name, category, cardio: { minutes, distance: distance || null, distUnit: day.dist_unit } });
    } else {
      const sets = ex.sets.map(s => ({ reps: Math.round(num(s.reps)), weight: num(s.weight), ...(s.pr ? { pr: true } : {}) })).filter(s => s.reps > 0).slice(0, 30);
      if (sets.length) out.push({ name: ex.name, category, sets });
    }
  }
  return out.slice(0, 60);
}
// The entry row of a strength exercise (UI only, never saved). A set is logged — and
// counted — only when "Add set" is pressed. Pre-filled from the last logged set.
function withDraft(ex, from) {
  const src = from || ex.sets[ex.sets.length - 1] || {};
  ex.draft = { weight: src.weight || "", reps: src.reps || "" };
  return ex;
}
const isComplete = ex =>isCardio(ex) ? num(ex.cardio.minutes) > 0 : ex.sets.some(s => num(s.reps) > 0);

// Editable copy of a stored row (or a blank day)
function dayState(date, row) {
  const unit = (row && row.unit) || localStorage.getItem("fc.unit") || "lb";
  const dist_unit = (row && row.dist_unit) || localStorage.getItem("fc.dist") || "mi";
  const exercises = row ? row.exercises.map(ex => ex.cardio
    ? { name: ex.name, category: entryCategory(ex), cardio: { minutes: ex.cardio.minutes ?? "", distance: ex.cardio.distance ?? "" } }
    : withDraft({ name: ex.name, category: entryCategory(ex), sets: (ex.sets || []).map(s => ({ reps: s.reps || "", weight: s.weight || "", ...(s.pr ? { pr: true } : {}) })) })) : [];
  return { date, id: row ? row.id : null, exercises, notes: (row && row.notes) || "", unit, dist_unit };
}

// ======================================================================
export function trainView() {
  const q = currentQuery();
  const today = todayISO();
  const qDay = q.get("day");
  let selected = qDay && /^\d{4}-\d{2}-\d{2}$/.test(qDay) && qDay <= today ? qDay : today;
  const rows = new Map();            // date -> stored workout row
  const weights = new Map();         // date -> stored bodyweight row
  let day = null;                    // editable state of the selected day

  const dayBox = h("section", { class: "card day-log" });
  const bwBox = h("section", { class: "card bw-day" });
  const saveState = h("span", { class: "save-state muted small", role: "status", "aria-live": "polite" });

  const editable = () => selected >= daysAgoISO(EDIT_DAYS) && selected <= today;

  // All logged days (for the editable days, "last time" sets and PR detection)
  async function loadRecent() {
    const list = await api.workoutsInRange("2000-01-01", today);
    list.forEach(r => rows.set(r.performed_on, r));
    if (selected < daysAgoISO(60)) { const r = await api.getDay(selected); if (r) rows.set(selected, r); }
  }
  async function selectDay(iso) {
    await flush();
    selected = iso;
    history.replaceState(null, "", "#/train?day=" + iso);
    day = dayState(iso, rows.get(iso));
    drawDay(); drawBodyweight();
  }

  // ---------------- Day log ----------------
  function drawDay() {
    const canEdit = editable();
    const saved = rows.get(selected);
    const shown = canEdit ? day.exercises : (saved ? saved.exercises : []);
    const oldest = daysAgoISO(EDIT_DAYS);
    const prevDay = addDaysISO(selected, -1), nextDay = addDaysISO(selected, 1);
    const head = h("div", { class: "day-head" },
      h("div", { class: "day-nav" },
        h("button", { type: "button", class: "icon-btn small", "aria-label": "Previous day", disabled: selected <= oldest,
          onclick: () => selectDay(prevDay < oldest ? oldest : prevDay) }, icon("back", 18)),
        h("div", null, h("h2", null, dayLabel(selected)),
          h("span", { class: "muted small" }, parseISO(selected).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" }))),
        h("button", { type: "button", class: "icon-btn small day-next", "aria-label": "Next day", disabled: selected >= today,
          onclick: () => selectDay(nextDay < oldest ? oldest : nextDay) }, icon("back", 18))),
      canEdit ? h("div", { class: "day-tools" }, saveState,
        h("select", { class: "input unit-sel", "aria-label": "Weight unit", onchange: e => {
          day.unit = e.target.value; localStorage.setItem("fc.unit", day.unit);
          day.exercises.forEach(x => { if (!isCardio(x)) markPRs(x, priorBest(x.name)); });
          drawDay(); scheduleSave();
        } }, h("option", { value: "lb", selected: day.unit === "lb" }, "lb"), h("option", { value: "kg", selected: day.unit === "kg" }, "kg"))) : null);

    const body = [];
    if (!shown.length) {
      body.push(canEdit
        ? h("button", { type: "button", class: "btn primary block start-workout", onclick: openPicker }, icon("dumbbell", 22), "Start new workout")
        : h("div", { class: "empty day-empty" }, h("h3", null, "Rest day"), h("p", null, "Nothing was logged on this day.")));
    } else {
      body.push(summaryChips(canEdit ? serialize(day) : shown, day.unit));
      // In the order they were done (each tagged with its body part)
      body.push(h("div", { class: "ex-order-list" }, shown.map((ex, i) => canEdit ? entryEditor(ex, i) : orderedLine(ex, i))));
    }

    if (canEdit) {
      if (day.exercises.length) {
        body.push(h("button", { type: "button", class: "btn primary block add-ex", onclick: openPicker }, icon("plus", 18), "Add exercise"));
        body.push(h("label", { class: "field day-notes" }, h("span", null, "Notes"),
          h("textarea", { class: "input", rows: 2, maxlength: 1000, value: day.notes, placeholder: "How did it feel? (optional)",
            oninput: e => { day.notes = e.target.value; scheduleSave(); } })));
      }
      if (saved && !(session.profile && session.profile.is_private)) body.push(h("button", { type: "button", class: "btn ghost block", onclick: shareDay }, icon("upload", 18), "Share this workout to the feed"));
    } else {
      if (saved && saved.notes) body.push(h("p", { class: "pre muted day-notes-ro" }, saved.notes));
      body.push(h("p", { class: "muted small center" }, `Days older than ${EDIT_DAYS} days can't be edited.`));
    }
    dayBox.replaceChildren(head, ...body);
  }

  // ---------------- Bodyweight for the selected day ----------------
  function drawBodyweight() {
    const saved = weights.get(selected);
    const head = h("div", { class: "bw-day-head" }, h("h2", null, "Bodyweight"),
      h("a", { href: "#/tracking", class: "small" }, "See progress"));
    if (!editable()) {
      bwBox.replaceChildren(head, h("p", { class: "muted" }, saved
        ? `${fmtNum(saved.weight)} ${saved.unit} on this day.` : "No weigh-in on this day."));
      return;
    }
    let unit = saved ? saved.unit : (localStorage.getItem("fc.unit") || "lb");
    const input = h("input", { class: "input", type: "number", inputmode: "decimal", min: 20, max: 1000, step: 0.1,
      value: saved ? String(saved.weight) : "", placeholder: unit === "kg" ? "e.g. 80.5" : "e.g. 180.5", "aria-label": `Bodyweight for ${dayLabel(selected)}` });
    const unitSel = h("select", { class: "input unit-sel", "aria-label": "Bodyweight unit", onchange: e => {
      const v = Number(input.value);
      if (v > 0) input.value = String(Math.round(toUnit(v, unit, e.target.value) * 10) / 10);
      unit = e.target.value;
    } }, h("option", { value: "lb", selected: unit === "lb" }, "lb"), h("option", { value: "kg", selected: unit === "kg" }, "kg"));
    const save = h("button", { class: "btn primary", type: "submit" }, saved ? "Update" : "Save");
    const date = selected;
    const form = h("form", { class: "bw-form", onsubmit: async e => {
      e.preventDefault();
      const w = Number(input.value);
      if (!(w >= 20 && w <= 1000)) { toast("Enter a weight between 20 and 1000.", "error"); input.focus(); return; }
      save.disabled = true;
      try {
        const row = await api.saveBodyweight({ measured_on: date, weight: Math.round(w * 10) / 10, unit });
        weights.set(date, row);
        toast("Bodyweight saved ✓");
        if (date === selected) drawBodyweight();
      } catch (err) { toast(errMsg(err), "error"); save.disabled = false; }
    } }, input, unitSel, save);
    bwBox.replaceChildren(head,
      h("p", { class: "muted small" }, saved ? `Logged for ${whenText(selected)}. You can change it any time.` : `Log your weight for ${whenText(selected)}.`),
      form);
  }

  function entryEditor(ex, i) {
    const remove = h("button", { type: "button", class: "icon-btn small", "aria-label": `Remove ${ex.name}`, onclick: async () => {
      if (isComplete(ex) && !(await confirmDialog(`Remove ${ex.name} from ${dayLabel(selected).toLowerCase()}?`, { ok: "Remove", danger: true }))) return;
      day.exercises.splice(i, 1); drawDay(); scheduleSave();
    } }, icon("close", 18));
    const field = (label, value, set, attrs = {}) => h("input", { class: "input", type: "number", min: 0, inputmode: "decimal", "aria-label": label, placeholder: attrs.placeholder || "",
      step: attrs.step || 1, value: value === 0 ? "" : value, oninput: e => { set(e.target.value); markIncomplete(); scheduleSave(); } });
    const hint = h("p", { class: "hint entry-hint", hidden: isComplete(ex) }, isCardio(ex) ? "Enter the minutes to save this exercise." : "Add a set to save this exercise.");
    const markIncomplete = () => { hint.hidden = isComplete(ex); };

    let detail;
    if (isCardio(ex)) {
      detail = h("div", { class: "row" },
        h("label", { class: "mini grow" }, h("span", null, "Minutes"), field(`${ex.name} minutes`, ex.cardio.minutes, v => { ex.cardio.minutes = v; })),
        h("label", { class: "mini grow" }, h("span", null, `Distance (${day.dist_unit})`), field(`${ex.name} distance`, ex.cardio.distance, v => { ex.cardio.distance = v; }, { step: 0.01 })));
    } else {
      detail = h("div", { class: "sets" },
        h("div", { class: "set-row set-head", "aria-hidden": "true" }, h("span", null, "Set"), h("span", null, `Weight (${day.unit})`), h("span"), h("span", null, "Reps"), h("span")),
        ex.sets.map((s, si) => h("div", { class: "set-row" + (s.pr ? " pr-set" : "") + (s === justPR ? " pr-pop" : "") },
          s.pr ? h("span", { class: "set-no", title: `Set ${si + 1}: personal record` }, h("span", { class: "pr-chip" }, "PR")) : h("span", { class: "set-no" }, si + 1),
          // Arrow keys / spinners step 5 lb (2.5 kg); any value can still be typed
          field(`${ex.name} set ${si + 1} weight`, s.weight, v => { s.weight = v; }, { step: day.unit === "kg" ? 2.5 : 5, placeholder: "Bodyweight" }),
          h("span", { class: "muted" }, "×"),
          field(`${ex.name} set ${si + 1} reps`, s.reps, v => { s.reps = v; }, { placeholder: "Reps" }),
          h("button", { type: "button", class: "icon-btn small", "aria-label": `Remove set ${si + 1}`, onclick: () => {
            ex.sets.splice(si, 1); markPRs(ex, priorBest(ex.name)); drawDay(); scheduleSave();
          } }, icon("close", 16)))),
        entryRow(ex, i));
    }
    const cat = entryCategory(ex);
    return h("div", { class: "entry-card ordered", dataset: { idx: i }, style: { "--cat": catColor(cat) } },
      h("div", { class: "entry-head" },
        h("div", { class: "entry-title" }, h("span", { class: "ex-no" }, i + 1), h("b", null, ex.name), catTag(cat)), remove),
      detail, hint);
  }
  // The not-yet-logged set: typing here counts nothing until "Add set" (or Enter) is pressed
  function entryRow(ex, i) {
    const d = ex.draft || withDraft(ex).draft;
    const n = ex.sets.length + 1;
    const addSet = () => {
      const reps = Math.round(num(d.reps)), weight = num(d.weight);
      if (!(reps > 0)) { toast("Enter your reps, then press Add set.", "error"); repsIn.focus(); return; }
      const set = { reps, weight: weight || "" };
      ex.sets.push(set);
      const pr = markPRs(ex, priorBest(ex.name)) === set;
      if (pr) celebratePR(ex.name, set);
      drawDay(); justPR = null; scheduleSave(); startRest();
      focusEntry(i, "reps");
    };
    const input = (label, key, attrs) => h("input", { class: "input", type: "number", min: 0, inputmode: "decimal", "aria-label": label,
      value: d[key] === 0 ? "" : d[key], oninput: e => { d[key] = e.target.value; },
      onkeydown: e => { if (e.key === "Enter") { e.preventDefault(); addSet(); } }, ...attrs });
    const repsIn = input(`${ex.name} set ${n} reps`, "reps", { placeholder: "Reps", step: 1 });
    return h("div", { class: "set-row set-entry" },
      h("span", { class: "set-no" }, n),
      input(`${ex.name} set ${n} weight`, "weight", { placeholder: "Bodyweight", step: day.unit === "kg" ? 2.5 : 5 }),
      h("span", { class: "muted" }, "×"),
      repsIn,
      h("button", { type: "button", class: "btn primary small add-set", onclick: addSet }, icon("plus", 16), "Add set"));
  }
  // Read-only line (days older than 7) with its number and body part
  function orderedLine(ex, i) {
    const cat = entryCategory(ex);
    const el = exerciseLine(ex, day.dist_unit);
    el.classList.add("ordered");
    el.style.setProperty("--cat", catColor(cat));
    el.firstChild.replaceChildren(h("span", { class: "entry-title" }, h("span", { class: "ex-no" }, i + 1), h("b", null, ex.name), catTag(cat)));
    return el;
  }
  function focusEntry(i, which) {
    const card = dayBox.querySelector(`.entry-card[data-idx="${i}"]`);
    if (!card) return;
    card.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const entry = card.querySelector(".set-entry");
    const target = entry || card.querySelector(".row");
    const inputs = target ? target.querySelectorAll("input") : [];
    // weight first for a fresh exercise; reps after logging a set (same weight is likely)
    const input = which === "reps" && entry ? inputs[1] : (entry && !inputs[0].value ? inputs[0] : entry ? inputs[1] : inputs[0]);
    if (input) input.focus({ preventScroll: true });
  }

  // ---------------- Personal records ----------------
  let justPR = null;   // the set to animate on the next draw
  // Best before the selected day for one lift (null = never logged = no PR possible)
  function priorBest(name) {
    const key = name.trim().toLowerCase();
    const prior = [...rows.values()].filter(r => r.performed_on < selected)
      .map(r => ({ ...r, exercises: r.exercises.filter(e => e.name && e.name.trim().toLowerCase() === key) }));
    return bestsFrom(prior, day.unit).get(key) || null;
  }
  function celebratePR(name, set) {
    justPR = set;
    const w = num(set.weight);
    toast(`🏆 New PR! ${name}: ${w > 0 ? `${fmtNum(w)} ${day.unit} × ${set.reps}` : `${set.reps} reps`}`);
    if (navigator.vibrate) navigator.vibrate([40, 60, 40]);
  }

  // ---------------- Exercise picker ----------------
  function lastSetsFor(name) {
    const dates = [...rows.keys()].filter(d => d < selected).sort().reverse();
    for (const d of dates) {
      const ex = rows.get(d).exercises.find(e => e.name.toLowerCase() === name.toLowerCase() && e.sets);
      if (ex) return ex.sets.map(s => ({ reps: s.reps || "", weight: s.weight || "" }));
    }
    return null;
  }
  function addExercise(name, category) {
    const ex = category === "Cardio"
      ? { name, category, cardio: { minutes: "", distance: "" } }
      : withDraft({ name, category, sets: [] }, (lastSetsFor(name) || [])[0]);
    day.exercises.push(ex);
    drawDay();
    focusEntry(day.exercises.length - 1, "first");
    if (ex.draft && num(ex.draft.reps) > 0) {
      const w = num(ex.draft.weight);
      toast(`Last time: ${Math.round(num(ex.draft.reps))} × ${w > 0 ? `${fmtNum(w)} ${day.unit}` : "bodyweight"}`);
    }
  }
  // Built-in exercises plus the person's own. Typing a new name saves it to "Mine"
  // (with a body part) so it's in the list next time; ✕ removes one of yours.
  function openPicker() {
    if (!editable()) return;
    let cat = "All", term = "", busy = false, confirming = null, choosing = false;
    const list = h("div", { class: "picker-list" });
    const chips = h("div", { class: "picker-chips", role: "tablist" });
    const search = h("input", { class: "input", type: "search", placeholder: "Search or add an exercise", "aria-label": "Search exercises",
      maxlength: 60, oninput: e => { term = e.target.value; confirming = null; choosing = false; draw(); } });
    let close = null;
    const pick = (name, category) => { close(); addExercise(name, category); };

    async function create(name, category) {
      if (busy) return;
      busy = true; draw();
      try {
        const row = await api.addMyExercise({ name, category });
        rememberMyExercise(row);
        toast(`Saved “${row.name}” to your exercises`);
        pick(row.name, row.category);
      } catch (e) {
        // Still add it to today's workout, even if it couldn't be saved for next time
        toast(api.isMissingTable(e)
          ? "Added to today. Your exercises can't be saved yet: run migration 015 in Supabase."
          : `Added to today, but not saved to your exercises: ${errMsg(e)}`, "error");
        pick(name, category);
      } finally { busy = false; }
    }
    async function remove(ex) {
      if (busy) return;
      busy = true; draw();
      try {
        await api.deleteMyExercise(ex.id);
        forgetMyExercise(ex.id);
        toast(`Removed “${ex.name}” from your exercises`);
      } catch (e) { toast(errMsg(e), "error"); }
      busy = false; confirming = null; draw();
    }

    function item(e) {
      const btn = h("button", { type: "button", class: "picker-item", disabled: busy, onclick: () => pick(e.name, e.category) },
        h("span", null, e.name, e.custom ? h("span", { class: "mine-tag" }, "Yours") : null),
        h("span", { class: "muted small" }, e.category === "Cardio" ? "min · distance" : "sets × reps"));
      if (!e.custom) return btn;
      if (confirming === e.id) return h("div", { class: "picker-row confirm" },
        h("span", { class: "grow" }, `Remove “${e.name}” from your exercises? Workouts you logged with it stay.`),
        h("button", { type: "button", class: "btn ghost small", disabled: busy, onclick: () => { confirming = null; draw(); } }, "Keep"),
        h("button", { type: "button", class: "btn danger small", disabled: busy, onclick: () => remove(e) }, "Remove"));
      return h("div", { class: "picker-row" }, btn,
        h("button", { type: "button", class: "icon-btn small", disabled: busy, "aria-label": `Remove ${e.name} from your exercises`, title: "Remove from your exercises",
          onclick: () => { confirming = e.id; draw(); } }, icon("close", 16)));
    }

    function draw() {
      chips.replaceChildren(...["All", "Mine", ...CATEGORIES].map(c => h("button", {
        type: "button", class: "picker-chip" + (cat === c ? " on" : ""), role: "tab", "aria-selected": String(cat === c),
        style: c === "All" || c === "Mine" ? null : { "--cat": catColor(c) }, onclick: () => { cat = c; confirming = null; draw(); }
      }, c)));
      const t = term.trim().toLowerCase();
      const pool = allExercises();
      const matches = pool.filter(e => (cat === "All" || (cat === "Mine" ? e.custom : e.category === cat)) && (!t || e.name.toLowerCase().includes(t)));
      const groups = ALL_CATS.map(c => [c, matches.filter(e => e.category === c)]).filter(([, l]) => l.length);
      const kids = groups.map(([c, l]) => h("div", { class: "picker-group" },
        cat === "All" || cat === "Mine" ? h("h3", null, catTag(c)) : null,
        l.map(item)));

      const name = term.trim().replace(/\s+/g, " ").slice(0, 60);
      if (t && !pool.some(e => e.name.toLowerCase() === name.toLowerCase())) {
        if (CATEGORIES.includes(cat)) {
          kids.push(h("button", { type: "button", class: "picker-item picker-custom", disabled: busy, onclick: () => create(name, cat) },
            h("span", null, icon("plus", 16), ` Add “${name}” to your exercises`), catTag(cat)));
        } else if (kids.length && !choosing) {
          // Other exercises match: offer it as a small button so the matches stay in view
          kids.push(h("button", { type: "button", class: "picker-item picker-custom", disabled: busy, onclick: () => { choosing = true; draw(); } },
            h("span", null, icon("plus", 16), ` Add “${name}” as a new exercise`)));
        } else {
          // Ask which body part it trains, so it lands in the right group and gets its color
          kids.push(h("div", { class: "picker-new" },
            h("p", null, `Add “${name}” to your exercises. Which body part?`),
            h("div", { class: "picker-chips wrap" }, ALL_CATS.map(c => h("button", {
              type: "button", class: "picker-chip", disabled: busy, style: { "--cat": catColor(c) }, onclick: () => create(name, c)
            }, c)))));
        }
      }
      if (!kids.length) kids.push(h("p", { class: "muted center" }, cat === "Mine"
        ? "You haven't added any exercises yet. Type a name above to add your own."
        : "Type a name to add your own exercise."));
      list.replaceChildren(...kids);
    }
    draw();
    close = modal("Add exercise", [search, chips, list], { wide: true });
    // Your exercises may still be loading (e.g. right after logging in)
    if (!myExercises().length) loadMyExercises(session.user && session.user.id, api.myExercises,
      { logged: api.loggedExercises, addMany: api.addMyExercises }).then(() => { if (list.isConnected) draw(); });
    // ...and the ones from past workouts may arrive a moment later
    const off = onMyExercisesChange(() => { if (list.isConnected) draw(); else off(); });
    setTimeout(() => search.focus(), 40);
  }

  // ---------------- Saving ----------------
  let timer = null, dirty = false, chain = Promise.resolve();
  function setSave(text) { saveState.textContent = text; }
  function scheduleSave() {
    dirty = true; setSave("Saving…");
    clearTimeout(timer);
    timer = setTimeout(flush, SAVE_DELAY);
  }
  function flush() {
    clearTimeout(timer);
    if (!dirty || !day) return chain;
    dirty = false;
    const d = day;
    chain = chain.then(async () => {
      const exercises = serialize(d);
      const hadRow = !!d.id;
      if (!hadRow && !exercises.length) { setSave(""); return; }
      try {
        const row = await api.saveDay({ id: d.id, performed_on: d.date, exercises, notes: d.notes.trim().slice(0, 1000), unit: d.unit, dist_unit: d.dist_unit });
        d.id = row ? row.id : null;
        if (row) rows.set(d.date, row); else rows.delete(d.date);
        if (d === day) setSave(row ? "Saved ✓" : "");
        if (d === day && hadRow !== !!row) drawDay();   // show/hide the share button
        if (hadRow !== !!row) goal.refresh();             // a day was added/removed
      } catch (e) {
        if (d === day) { setSave("Not saved"); dirty = true; }
        toast(errMsg(e), "error");
      }
    });
    return chain;
  }
  const onHide = () => { flush(); };
  window.addEventListener("pagehide", onHide);
  onLeave(() => { window.removeEventListener("pagehide", onHide); flush(); });

  // ---------------- Share to feed ----------------
  async function shareDay() {
    await flush();
    const row = rows.get(selected);
    if (!row) return;
    const caption = h("textarea", { class: "input", rows: 3, maxlength: 2000, placeholder: "Add a caption (optional)", value: row.notes || "" });
    const dest = h("div", { class: "row wrap" }, spinner());
    let groupId = "", challengeId = "";
    const post = h("button", { class: "btn primary block", type: "button", onclick: async () => {
      post.disabled = true;
      const cats = ALL_CATS.filter(c => row.exercises.some(ex => entryCategory(ex) === c && c !== "Other"));
      try {
        const { id } = await api.createPost({
          kind: "workout", body: caption.value.trim(), group_id: groupId || null, challenge_id: challengeId || null,
          workout: { title: (cats.slice(0, 3).join(" + ") || "Workout") + " · " + parseISO(selected).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
            unit: row.unit, distUnit: row.dist_unit, exercises: row.exercises }
        });
        close();
        toast("Shared to the feed! 🎉");
        navigate("/post/" + id);
      } catch (e) { toast(errMsg(e), "error"); post.disabled = false; }
    } }, "Share");
    const close = modal("Share workout", [
      h("p", { class: "muted small" }, `${dayLabel(selected)} · ${plural(row.exercises.length, "exercise")}`),
      h("label", { class: "field" }, h("span", null, "Caption"), caption), dest, post]);
    try {
      const [groups, challenges] = await Promise.all([api.myGroups(), api.myActiveChallenges()]);
      dest.replaceChildren(
        h("label", { class: "mini grow" }, h("span", null, "Post to"),
          h("select", { class: "input", onchange: e => { groupId = e.target.value; } },
            h("option", { value: "" }, "Everyone"), groups.map(g => h("option", { value: g.id }, "Group: " + g.name)))),
        challenges.length ? h("label", { class: "mini grow" }, h("span", null, "Counts toward challenge"),
          h("select", { class: "input", onchange: e => { challengeId = e.target.value; } },
            h("option", { value: "" }, "None"), challenges.map(c => h("option", { value: c.id }, c.title)))) : null);
    } catch { dest.replaceChildren(); }
  }

  // ---------------- "Do this workout" (exercises copied from a feed post) ----------------
  // Added as empty entries: only the ones you add sets / minutes to get saved.
  function applyCopy() {
    let data = null;
    try { data = JSON.parse(sessionStorage.getItem("fc.copyWorkout") || "null"); } catch { /* ignore */ }
    sessionStorage.removeItem("fc.copyWorkout");
    if (!data || !Array.isArray(data.exercises) || !editable()) return;
    const have = new Set(day.exercises.map(e => e.name.toLowerCase()));
    let added = 0;
    for (const ex of data.exercises) {
      if (day.exercises.length >= 60) break;
      if (!ex || typeof ex.name !== "string" || have.has(ex.name.toLowerCase())) continue;
      have.add(ex.name.toLowerCase());
      day.exercises.push(ex.cardio
        ? { name: ex.name, category: ex.category || "Cardio", cardio: { minutes: "", distance: "" } }
        : withDraft({ name: ex.name, category: ex.category || "Other", sets: [] }, (lastSetsFor(ex.name) || [])[0]));
      added++;
    }
    drawDay();
    toast(added ? `Added ${added} exercise${added === 1 ? "" : "s"}${data.from ? ` from @${data.from}` : ""}. Log sets as you go.`
      : "Those exercises are already in today's log.");
  }

  // ---------------- Boot ----------------
  const goal = goalCard();
  const page = h("div", { class: "page" },
    h("div", { class: "page-head" }, h("h1", null, "Training")),
    goal, dayBox, bwBox);

  dayBox.append(spinner());
  (async () => {
    try { await loadRecent(); }
    catch (e) { dayBox.replaceChildren(h("p", { class: "error-text" }, errMsg(e))); return; }
    day = dayState(selected, rows.get(selected));
    drawDay();
    bwBox.append(spinner());
    try { (await api.bodyweights()).forEach(r => weights.set(r.measured_on, r)); drawBodyweight(); }
    catch (e) { bwBox.replaceChildren(h("h2", null, "Bodyweight"), h("p", { class: "error-text" }, errMsg(e))); }
    // Last week's recap (until dismissed)
    const byDate = (a, b) => a < b ? -1 : a > b ? 1 : 0;
    page.insertBefore(recapCard([...rows.values()].sort((a, b) => byDate(a.performed_on, b.performed_on)),
      [...weights.values()].sort((a, b) => byDate(a.measured_on, b.measured_on)), day.unit), goal);
    if (q.get("copy") === "1") { history.replaceState(null, "", "#/train?day=" + selected); applyCopy(); }
    if (q.get("add") === "1" && editable()) {
      history.replaceState(null, "", "#/train?day=" + selected);
      openPicker();
    }
  })();
  if (session.profile && session.profile.is_banned) toast("Your account is restricted; workouts can't be saved right now.", "error");
  return page;
}
