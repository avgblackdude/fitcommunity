// The "Exercise list" popup, shared by Training (Start new workout / Add exercise)
// and Tracking (Choose a lift). Built-in exercises plus the person's own, grouped by
// body part. With allowAdd (Training), typing a new name saves it to "Mine" (with a
// body part) and ✕ removes one of yours; otherwise it's pick-only.
import { h, icon, toast, errMsg, modal } from "./ui.js";
import { session } from "./auth.js";
import * as api from "./api.js";
import { CATEGORIES, catColor, allExercises, myExercises, loadMyExercises, rememberMyExercise, forgetMyExercise, onMyExercisesChange } from "./exercises.js";
import { ALL_CATS, catTag } from "./personal.js";

// onPick(name, category) runs after the popup closes.
// note(e) = small text on the right of a row. current = lowercase name to highlight.
// extra = more { name, category } to list (e.g. logged names not in the library).
// excludeCats = body parts to leave out.
export function exercisePicker({ onPick, allowAdd = false, note = () => "", current = null, extra = [], excludeCats = [] }) {
  const cats = CATEGORIES.filter(c => !excludeCats.includes(c));
  let cat = "All", term = "", busy = false, confirming = null, choosing = false;
  const list = h("div", { class: "picker-list" });
  const chips = h("div", { class: "picker-chips", role: "tablist" });
  const search = h("input", { class: "input", type: "search", placeholder: allowAdd ? "Search or add an exercise" : "Search exercises",
    "aria-label": "Search exercises", maxlength: 60, oninput: e => { term = e.target.value; confirming = null; choosing = false; draw(); } });
  let close = null;
  const pick = (name, category) => { close(); onPick(name, category); };

  // Library + your own + extra, one per name, minus excluded body parts
  function pool() {
    const seen = new Set(), out = [];
    for (const e of [...allExercises(), ...extra]) {
      const k = (e.name || "").toLowerCase();
      if (!k || seen.has(k) || excludeCats.includes(e.category)) continue;
      seen.add(k); out.push(e);
    }
    return out;
  }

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
    const on = current && e.name.toLowerCase() === current;
    const btn = h("button", { type: "button", class: "picker-item" + (on ? " on" : ""), disabled: busy, "aria-current": on ? "true" : null,
      onclick: () => pick(e.name, e.category) },
      h("span", null, e.name, e.custom ? h("span", { class: "mine-tag" }, "Yours") : null),
      h("span", { class: "muted small" }, note(e)));
    if (!allowAdd || !e.custom) return btn;
    if (confirming === e.id) return h("div", { class: "picker-row confirm" },
      h("span", { class: "grow" }, `Remove “${e.name}” from your exercises? Workouts you logged with it stay.`),
      h("button", { type: "button", class: "btn ghost small", disabled: busy, onclick: () => { confirming = null; draw(); } }, "Keep"),
      h("button", { type: "button", class: "btn danger small", disabled: busy, onclick: () => remove(e) }, "Remove"));
    return h("div", { class: "picker-row" }, btn,
      h("button", { type: "button", class: "icon-btn small", disabled: busy, "aria-label": `Remove ${e.name} from your exercises`, title: "Remove from your exercises",
        onclick: () => { confirming = e.id; draw(); } }, icon("close", 16)));
  }

  function draw() {
    chips.replaceChildren(...["All", "Mine", ...cats].map(c => h("button", {
      type: "button", class: "picker-chip" + (cat === c ? " on" : ""), role: "tab", "aria-selected": String(cat === c),
      style: c === "All" || c === "Mine" ? null : { "--cat": catColor(c) }, onclick: () => { cat = c; confirming = null; draw(); }
    }, c)));
    const t = term.trim().toLowerCase();
    const all = pool();
    const matches = all.filter(e => (cat === "All" || (cat === "Mine" ? e.custom : e.category === cat)) && (!t || e.name.toLowerCase().includes(t)));
    const groups = ALL_CATS.map(c => [c, matches.filter(e => (ALL_CATS.includes(e.category) ? e.category : "Other") === c)]).filter(([, l]) => l.length);
    const kids = groups.map(([c, l]) => h("div", { class: "picker-group" },
      cat === "All" || cat === "Mine" ? h("h3", null, catTag(c)) : null,
      l.map(item)));

    const name = term.trim().replace(/\s+/g, " ").slice(0, 60);
    if (allowAdd && t && !all.some(e => e.name.toLowerCase() === name.toLowerCase())) {
      if (CATEGORIES.includes(cat)) {
        kids.push(h("button", { type: "button", class: "picker-item picker-custom", disabled: busy, onclick: () => create(name, cat) },
          h("span", null, icon("plus", 16), ` Add “${name}” to your exercises`), catTag(cat)));
      } else if (kids.length && !choosing) {
        // Other exercises match: offer it as a small button so the matches stay in view
        kids.push(h("button", { type: "button", class: "picker-item picker-custom", disabled: busy, onclick: () => { choosing = true; draw(); } },
          h("span", null, icon("plus", 16), ` Add “${name}” as a new exercise`)));
      } else {
        // Ask which body part it trains, so it lands in the right group
        kids.push(h("div", { class: "picker-new" },
          h("p", null, `Add “${name}” to your exercises. Which body part?`),
          h("div", { class: "picker-chips wrap" }, ALL_CATS.map(c => h("button", {
            type: "button", class: "picker-chip", disabled: busy, style: { "--cat": catColor(c) }, onclick: () => create(name, c)
          }, c)))));
      }
    }
    if (!kids.length) kids.push(h("p", { class: "muted center" }, !allowAdd
      ? (cat === "Mine" ? "You haven't added any exercises yet." : "No exercises match.")
      : cat === "Mine" ? "You haven't added any exercises yet. Type a name above to add your own."
      : "Type a name to add your own exercise."));
    list.replaceChildren(...kids);
  }
  draw();
  close = modal("Exercise list", [search, chips, list], { wide: true });
  // Your exercises may still be loading (e.g. right after logging in)
  if (!myExercises().length) loadMyExercises(session.user && session.user.id, api.myExercises,
    { logged: api.loggedExercises, addMany: api.addMyExercises }).then(() => { if (list.isConnected) draw(); });
  // ...and the ones from past workouts may arrive a moment later
  const off = onMyExercisesChange(() => { if (list.isConnected) draw(); else off(); });
  setTimeout(() => search.focus(), 40);
  return close;
}
