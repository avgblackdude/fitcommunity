// Workout builder (exercises, sets, cardio) used by the post composer.
import { h, icon } from "./ui.js";
import { allExercises, categoryOf } from "./exercises.js";

const CARDIO_WORDS = /run|cycl|bike|row(ing)?$|swim|walk|ellip|stair|jump rope|hiit|cardio|treadmill/i;
const looksCardio = name => categoryOf(name) === "Cardio" || CARDIO_WORDS.test(name);

export function blankExercise(name = "") {
  return { name, type: looksCardio(name) ? "cardio" : "strength", sets: [{ reps: "", weight: "" }], cardio: { minutes: "", distance: "" } };
}

export function newWorkoutState() {
  return {
    unit: localStorage.getItem("fc.unit") || "lb",
    distUnit: localStorage.getItem("fc.dist") || "mi",
    title: "", exercises: [blankExercise()]
  };
}

// Datalist of exercise names, yours included (add once per page)
export const exerciseDatalist = () => h("datalist", { id: "ex-names" }, allExercises().map(e => h("option", { value: e.name })));

export function workoutForm(st) {
  const root = h("div", { class: "builder" });

  function draw() {
    const list = h("div", { class: "ex-builder" });
    const drawList = () => list.replaceChildren(...st.exercises.map((ex, i) => exerciseBlock(ex, i, drawList)));
    drawList();
    const unitSel = h("select", { class: "input", "aria-label": "Weight unit",
      onchange: e => { st.unit = e.target.value; localStorage.setItem("fc.unit", st.unit); } },
      h("option", { value: "lb", selected: st.unit === "lb" }, "lb"), h("option", { value: "kg", selected: st.unit === "kg" }, "kg"));
    root.replaceChildren(
      h("div", { class: "row" },
        h("input", { class: "input grow", placeholder: "Workout name (e.g. Leg day)", maxlength: 60, value: st.title,
          "aria-label": "Workout name", oninput: e => { st.title = e.target.value; } }),
        unitSel),
      list,
      h("div", { class: "row wrap" },
        h("button", { type: "button", class: "btn ghost", onclick: () => { st.exercises.push(blankExercise()); drawList(); list.lastChild.querySelector("input").focus(); } },
          icon("plus", 18), "Add exercise")));
  }

  function exerciseBlock(ex, i, redraw) {
    const typeSel = h("select", { class: "input", "aria-label": "Exercise type",
      onchange: e => { ex.type = e.target.value; redraw(); } },
      h("option", { value: "strength", selected: ex.type === "strength" }, "Sets × reps"),
      h("option", { value: "cardio", selected: ex.type === "cardio" }, "Cardio"));
    const name = h("input", { class: "input grow", list: "ex-names", placeholder: "Exercise", maxlength: 60, value: ex.name,
      "aria-label": "Exercise name",
      oninput: e => { ex.name = e.target.value; },
      onchange: e => { if (looksCardio(e.target.value) && ex.type !== "cardio" && !ex.sets.some(s => s.reps || s.weight)) { ex.type = "cardio"; redraw(); } } });
    const remove = h("button", { type: "button", class: "icon-btn small", "aria-label": "Remove exercise",
      onclick: () => { st.exercises.splice(i, 1); if (!st.exercises.length) st.exercises.push(blankExercise()); redraw(); } }, icon("close", 18));

    let detail;
    if (ex.type === "cardio") {
      detail = h("div", { class: "row" },
        h("label", { class: "mini" }, h("span", null, "Minutes"),
          h("input", { class: "input", type: "number", min: 0, step: 1, inputmode: "decimal", value: ex.cardio.minutes, oninput: e => { ex.cardio.minutes = e.target.value; } })),
        h("label", { class: "mini" }, h("span", null, `Distance (${st.distUnit})`),
          h("input", { class: "input", type: "number", min: 0, step: 0.01, inputmode: "decimal", value: ex.cardio.distance, oninput: e => { ex.cardio.distance = e.target.value; } })));
    } else {
      detail = h("div", { class: "sets" },
        ex.sets.map((s, si) => h("div", { class: "set-row" },
          h("span", { class: "set-no" }, si + 1),
          h("input", { class: "input", type: "number", min: 0, step: 1, inputmode: "numeric", placeholder: "Reps", "aria-label": `Set ${si + 1} reps`,
            value: s.reps, oninput: e => { s.reps = e.target.value; } }),
          h("span", { class: "muted" }, "×"),
          h("input", { class: "input", type: "number", min: 0, step: 0.5, inputmode: "decimal", placeholder: "Weight", "aria-label": `Set ${si + 1} weight`,
            value: s.weight, oninput: e => { s.weight = e.target.value; } }),
          h("button", { type: "button", class: "icon-btn small", "aria-label": `Remove set ${si + 1}`,
            onclick: () => { ex.sets.splice(si, 1); if (!ex.sets.length) ex.sets.push({ reps: "", weight: "" }); redraw(); } }, icon("close", 16)))),
        h("button", { type: "button", class: "btn ghost small", onclick: () => {
          const last = ex.sets[ex.sets.length - 1] || {};
          ex.sets.push({ reps: last.reps || "", weight: last.weight || "" }); redraw();
        } }, icon("plus", 16), "Add set"));
    }
    return h("div", { class: "ex-block" }, h("div", { class: "row" }, name, typeSel, remove), detail);
  }

  // -> { workout } or { error }. Every exercise needs a name and real work
  // (a set with reps, or cardio minutes); completely blank rows are ignored.
  function serialize() {
    const exercises = [];
    for (const ex of st.exercises) {
      const name = ex.name.trim();
      if (ex.type === "cardio") {
        const m = Math.max(0, Number(ex.cardio.minutes) || 0), d = Math.max(0, Number(ex.cardio.distance) || 0);
        if (!name && !m && !d) continue;
        if (!name) return { error: "Give every exercise a name" };
        if (!m) return { error: `Enter how many minutes of ${name}` };
        exercises.push({ name: name.slice(0, 60), cardio: { minutes: m, distance: d || null, distUnit: st.distUnit } });
      } else {
        const sets = ex.sets.map(s => ({ reps: Math.max(0, Math.round(Number(s.reps) || 0)), weight: Math.max(0, Number(s.weight) || 0) }))
          .filter(s => s.reps || s.weight).slice(0, 30);
        if (!name && !sets.length) continue;
        if (!name) return { error: "Give every exercise a name" };
        if (!sets.some(s => s.reps > 0)) return { error: `Add at least one set with reps for ${name}` };
        exercises.push({ name: name.slice(0, 60), sets: sets.filter(s => s.reps > 0) });
      }
    }
    if (!exercises.length) return { error: "Add at least one exercise with its sets or minutes" };
    if (exercises.length > 30) return { error: "A workout can have up to 30 exercises" };
    return { workout: { title: st.title.trim().slice(0, 60) || null, unit: st.unit, distUnit: st.distUnit, exercises } };
  }

  draw();
  return { el: root, serialize, redraw: draw };
}
