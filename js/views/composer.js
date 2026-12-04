import { h, icon, toast, errMsg, fmtNum, modal, fmtDate } from "../ui.js";
import { navigate, currentQuery } from "../router.js";
import { session } from "../auth.js";
import * as api from "../api.js";
import { e1rm } from "../components.js";

const COMMON = ["Back Squat", "Front Squat", "Deadlift", "Romanian Deadlift", "Bench Press", "Incline Bench Press",
  "Overhead Press", "Barbell Row", "Pull-up", "Chin-up", "Lat Pulldown", "Dip", "Push-up", "Hip Thrust", "Leg Press",
  "Lunge", "Bicep Curl", "Tricep Extension", "Lateral Raise", "Plank", "Running", "Cycling", "Rowing", "Swimming", "Walking"];
const CARDIO_WORDS = /run|cycl|bike|row(ing)?$|swim|walk|ellip|stair|jump rope|hiit|cardio|treadmill/i;

const prefUnit = () => localStorage.getItem("fc.unit") || "lb";

export function composerView() {
  const q = currentQuery();
  const st = {
    kind: q.get("kind") || (q.get("challenge") ? "workout" : "text"),
    unit: prefUnit(), distUnit: localStorage.getItem("fc.dist") || "mi",
    title: "", exercises: [blankExercise()],
    pr: { exercise: "", weight: "", reps: "" },
    groupId: q.get("group") || "", challengeId: q.get("challenge") || ""
  };
  if (session.profile && session.profile.is_banned) {
    return h("div", { class: "page" }, h("div", { class: "card notice" }, h("h3", null, "Posting is disabled"),
      h("p", null, "A moderator has restricted your account from posting.")));
  }

  const datalist = h("datalist", { id: "ex-names" }, COMMON.map(n => h("option", { value: n })));
  const body = h("textarea", { class: "input", rows: 4, maxlength: 2000 });
  const kindArea = h("div");
  const counter = h("small", { class: "hint right" }, "0 / 2000");
  body.addEventListener("input", () => { counter.textContent = `${body.value.length} / 2000`; });

  // ---- kind switcher ----
  const seg = h("div", { class: "seg", role: "tablist" });
  const kinds = [["text", "Text"], ["workout", "Workout"], ["pr", "PR"]];
  function drawSeg() {
    seg.replaceChildren(...kinds.map(([k, label]) => h("button", {
      type: "button", class: "seg-btn" + (st.kind === k ? " on" : ""), role: "tab", "aria-selected": String(st.kind === k),
      onclick: () => { st.kind = k; drawSeg(); drawKind(); drawDest(); }
    }, label)));
    body.placeholder = st.kind === "text" ? "What's on your mind? Ask a question, share a tip…" : "Add a caption (optional)";
  }

  // ---- workout builder ----
  function blankExercise(name = "") {
    return { name, type: CARDIO_WORDS.test(name) ? "cardio" : "strength", sets: [{ reps: "", weight: "" }], cardio: { minutes: "", distance: "" } };
  }
  function drawKind() {
    if (st.kind === "workout") kindArea.replaceChildren(workoutBuilder());
    else if (st.kind === "pr") kindArea.replaceChildren(prBuilder());
    else kindArea.replaceChildren();
  }

  function workoutBuilder() {
    const list = h("div", { class: "ex-builder" });
    const drawList = () => list.replaceChildren(...st.exercises.map((ex, i) => exerciseBlock(ex, i, drawList)));
    drawList();
    const unitSel = h("select", { class: "input", "aria-label": "Weight unit",
      onchange: e => { st.unit = e.target.value; localStorage.setItem("fc.unit", st.unit); } },
      h("option", { value: "lb", selected: st.unit === "lb" }, "lb"), h("option", { value: "kg", selected: st.unit === "kg" }, "kg"));
    const fileIn = h("input", { type: "file", accept: "application/json,.json", hidden: true, onchange: e => importFQ(e.target.files[0], drawList, e.target) });
    return h("div", { class: "builder" },
      h("div", { class: "row" },
        h("input", { class: "input grow", placeholder: "Workout name (e.g. Leg day)", maxlength: 60, value: st.title,
          oninput: e => { st.title = e.target.value; } }),
        unitSel),
      list,
      h("div", { class: "row wrap" },
        h("button", { type: "button", class: "btn ghost", onclick: () => { st.exercises.push(blankExercise()); drawList(); list.lastChild.querySelector("input").focus(); } },
          icon("plus", 18), "Add exercise"),
        h("button", { type: "button", class: "btn ghost", onclick: () => fileIn.click(), title: "Fitness Quest → Options → Save backup" },
          icon("upload", 18), "Import from Fitness Quest"),
        fileIn));
  }

  function exerciseBlock(ex, i, redraw) {
    const typeSel = h("select", { class: "input", "aria-label": "Exercise type",
      onchange: e => { ex.type = e.target.value; redraw(); } },
      h("option", { value: "strength", selected: ex.type === "strength" }, "Sets × reps"),
      h("option", { value: "cardio", selected: ex.type === "cardio" }, "Cardio"));
    const name = h("input", { class: "input grow", list: "ex-names", placeholder: "Exercise", maxlength: 60, value: ex.name,
      "aria-label": "Exercise name",
      oninput: e => { ex.name = e.target.value; },
      onchange: e => { if (CARDIO_WORDS.test(e.target.value) && ex.type !== "cardio" && !ex.sets.some(s => s.reps || s.weight)) { ex.type = "cardio"; redraw(); } } });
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

  // Import a day from a Fitness Quest backup file (Options → Save backup)
  function importFQ(file, redraw, input) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      input.value = "";
      let data;
      try { data = JSON.parse(reader.result); } catch { return toast("That file isn't a Fitness Quest backup", "error"); }
      const days = data && data.workouts ? Object.keys(data.workouts).filter(k => (data.workouts[k].entries || []).length).sort().reverse() : [];
      if (!days.length) return toast("No workouts found in that file", "error");
      const custom = data.customExercises || [];
      const nameOf = id => {
        const c = custom.find(x => x.id === id);
        if (c) return c.name;
        return id.split("-").slice(1).join(" ").replace(/\b\w/g, ch => ch.toUpperCase()) || id;
      };
      const close = modal("Pick a workout to share", h("div", { class: "pick-list" }, days.slice(0, 60).map(k => {
        const entries = data.workouts[k].entries;
        return h("button", { class: "pick-item", type: "button", onclick: () => {
          if (data.settings && data.settings.unit) st.unit = data.settings.unit;
          if (data.settings && data.settings.dist) st.distUnit = data.settings.dist;
          st.title = st.title || "Workout · " + fmtDate(k);
          st.exercises = entries.map(en => en.cardio
            ? { name: nameOf(en.exerciseId), type: "cardio", sets: [], cardio: { minutes: en.cardio.minutes ?? "", distance: en.cardio.distance ?? "" } }
            : { name: nameOf(en.exerciseId), type: "strength", cardio: { minutes: "", distance: "" },
                sets: (en.sets || []).filter(s => s.reps || s.weight).map(s => ({ reps: s.reps ?? "", weight: s.weight ?? "" })) });
          st.exercises.forEach(ex => { if (ex.type === "strength" && !ex.sets.length) ex.sets.push({ reps: "", weight: "" }); });
          if (!body.value && data.workouts[k].notes) body.value = String(data.workouts[k].notes).slice(0, 2000);
          close();
          drawKind();
          toast("Workout imported. Check it over, then post!");
        } },
          h("b", null, fmtDate(k)),
          h("span", { class: "muted small" }, entries.map(en => nameOf(en.exerciseId)).join(", ")));
      })));
    };
    reader.readAsText(file);
  }

  // ---- PR builder ----
  function prBuilder() {
    const est = h("div", { class: "pr-est muted" });
    const upd = () => {
      const w = Number(st.pr.weight), r = Number(st.pr.reps);
      est.textContent = w > 0 && r > 1 ? `Estimated 1-rep max: ${fmtNum(Math.round(e1rm(w, r)))} ${st.unit}` : "";
    };
    upd();
    return h("div", { class: "builder" },
      h("label", { class: "field" }, h("span", null, "Exercise"),
        h("input", { class: "input", list: "ex-names", maxlength: 60, value: st.pr.exercise, placeholder: "e.g. Deadlift", oninput: e => { st.pr.exercise = e.target.value; } })),
      h("div", { class: "row" },
        h("label", { class: "mini grow" }, h("span", null, "Weight (blank = bodyweight)"),
          h("input", { class: "input", type: "number", min: 0, step: 0.5, inputmode: "decimal", value: st.pr.weight, oninput: e => { st.pr.weight = e.target.value; upd(); } })),
        h("label", { class: "mini" }, h("span", null, "Unit"),
          h("select", { class: "input", onchange: e => { st.unit = e.target.value; localStorage.setItem("fc.unit", st.unit); upd(); } },
            h("option", { value: "lb", selected: st.unit === "lb" }, "lb"), h("option", { value: "kg", selected: st.unit === "kg" }, "kg"))),
        h("label", { class: "mini" }, h("span", null, "Reps"),
          h("input", { class: "input", type: "number", min: 1, step: 1, inputmode: "numeric", value: st.pr.reps, oninput: e => { st.pr.reps = e.target.value; upd(); } }))),
      est);
  }

  // ---- destination: group / challenge ----
  const dest = h("div", { class: "dest" });
  let groupsCache = null, challengesCache = null;
  async function drawDest() {
    try {
      if (!groupsCache) [groupsCache, challengesCache] = await Promise.all([api.myGroups(), api.myActiveChallenges()]);
    } catch { groupsCache = groupsCache || []; challengesCache = challengesCache || []; }
    const gSel = h("select", { class: "input", onchange: e => { st.groupId = e.target.value; } },
      h("option", { value: "" }, "Everyone"),
      groupsCache.map(g => h("option", { value: g.id, selected: st.groupId === g.id }, "Group: " + g.name)));
    const parts = [h("label", { class: "mini grow" }, h("span", null, "Post to"), gSel)];
    if (st.kind === "workout" && challengesCache.length) {
      parts.push(h("label", { class: "mini grow" }, h("span", null, "Counts toward challenge"),
        h("select", { class: "input", onchange: e => { st.challengeId = e.target.value; } },
          h("option", { value: "" }, "None"),
          challengesCache.map(c => h("option", { value: c.id, selected: st.challengeId === c.id }, c.title)))));
    }
    dest.replaceChildren(h("div", { class: "row wrap" }, parts));
  }

  // ---- submit ----
  const submit = h("button", { class: "btn primary block", type: "submit" }, "Post");
  const form = h("form", {
    class: "card composer",
    onsubmit: async e => {
      e.preventDefault();
      const post = { kind: st.kind, body: body.value.trim(), group_id: st.groupId || null, challenge_id: null };
      if (st.kind === "text") {
        if (!post.body) return toast("Write something first", "error");
      } else if (st.kind === "workout") {
        const exercises = st.exercises.map(ex => {
          const name = ex.name.trim();
          if (ex.type === "cardio") {
            const m = Number(ex.cardio.minutes) || null, d = Number(ex.cardio.distance) || null;
            return (name || m || d) ? { name: name || "Cardio", cardio: { minutes: m, distance: d, distUnit: st.distUnit } } : null;
          }
          const sets = ex.sets.map(s => ({ reps: Math.max(0, Math.round(Number(s.reps) || 0)), weight: Math.max(0, Number(s.weight) || 0) }))
            .filter(s => s.reps || s.weight).slice(0, 30);
          return (name || sets.length) ? { name: name || "Exercise", sets } : null;
        }).filter(Boolean).slice(0, 30);
        if (!exercises.length) return toast("Add at least one exercise", "error");
        post.workout = { title: st.title.trim().slice(0, 60) || null, unit: st.unit, distUnit: st.distUnit, exercises };
        post.challenge_id = st.challengeId || null;
      } else {
        const w = Number(st.pr.weight) || 0, r = Math.round(Number(st.pr.reps) || 0);
        if (!st.pr.exercise.trim()) return toast("Which exercise was the PR?", "error");
        if (r < 1) return toast("Enter how many reps", "error");
        post.pr = { exercise: st.pr.exercise.trim().slice(0, 60), weight: w || null, reps: r, unit: st.unit, e1rm: w ? Math.round(e1rm(w, r) * 10) / 10 : null };
      }
      submit.disabled = true; submit.textContent = "Posting…";
      try {
        const { id } = await api.createPost(post);
        toast("Posted! 🎉");
        navigate("/post/" + id, { replace: true });
      } catch (err) {
        toast(errMsg(err), "error");
        submit.disabled = false; submit.textContent = "Post";
      }
    }
  }, seg, kindArea, h("label", { class: "field" }, body, counter), dest, submit);

  drawSeg(); drawKind(); drawDest();
  return h("div", { class: "page" },
    h("div", { class: "page-head" },
      h("button", { class: "icon-btn", type: "button", "aria-label": "Back", onclick: () => history.back() }, icon("back")),
      h("h1", null, "New post")),
    datalist, form);
}
