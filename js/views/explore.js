// Explore: find workouts other people have shared, by body part.
// Pick one or more body parts; a workout shows up when it trained ALL of them.
// Sort by newest or most liked. Choices live in the URL (#/explore?parts=Chest,Back&sort=likes)
// so Back returns to the same results.
import { h, empty, errMsg } from "../ui.js";
import { currentQuery, navigate } from "../router.js";
import * as api from "../api.js";
import { postCard } from "../components.js";
import { CATEGORIES, entryCategory } from "../exercises.js";

const SHOW = 20;                      // cards per "Show more"
const likesOf = p => Object.values(p.reaction_counts || {}).reduce((a, b) => a + (+b || 0), 0);
const partsOf = p => new Set(((p.workout && p.workout.exercises) || []).filter(ex => ex && ex.name).map(entryCategory));

// Recent shared workouts by other people, loaded once per visit and filtered here
// (body parts come from each exercise's name, which the app works out in the browser)
let pool = null, poolAt = 0;
async function loadPool() {
  if (pool && Date.now() - poolAt < 60_000) return pool;
  pool = await api.exploreWorkouts(); poolAt = Date.now();
  return pool;
}

export function exploreView() {
  const q = currentQuery();
  const parts = (q.get("parts") || "").split(",").filter(c => CATEGORIES.includes(c));
  const sort = q.get("sort") === "likes" ? "likes" : "new";
  const go = (nextParts, nextSort) => {
    const qs = new URLSearchParams();
    if (nextParts.length) qs.set("parts", nextParts.join(","));
    if (nextSort === "likes") qs.set("sort", "likes");
    navigate("/explore" + (qs.toString() ? "?" + qs : ""), { replace: true });
  };

  const chips = h("div", { class: "picker-chips explore-parts", role: "group", "aria-label": "Body parts" },
    CATEGORIES.map(c => {
      const on = parts.includes(c);
      return h("button", { type: "button", class: "picker-chip" + (on ? " on" : ""), "aria-pressed": String(on),
        onclick: () => go(on ? parts.filter(x => x !== c) : [...parts, c], sort) }, c);
    }),
    parts.length ? h("button", { type: "button", class: "btn ghost small explore-clear", onclick: () => go([], sort) }, "Clear") : null);

  const sortSeg = h("div", { class: "seg", role: "tablist", "aria-label": "Sort" },
    [["new", "Newest"], ["likes", "Most liked"]].map(([k, label]) => h("button", {
      type: "button", class: "seg-btn" + (sort === k ? " on" : ""), role: "tab", "aria-selected": String(sort === k),
      onclick: () => sort !== k && go(parts, k)
    }, label)));

  const results = h("div", { class: "explore-results" });
  const page = h("div", { class: "page" },
    h("div", { class: "page-head" }, h("h1", null, "Explore"), sortSeg),
    h("p", { class: "muted" }, "Pick body parts to find workouts others have shared that trained all of them."),
    chips, results);

  if (!parts.length) {
    results.append(empty("Pick a body part", "Choose one or more above, like Chest + Back, to see matching workouts."));
    return page;
  }

  results.append(h("div", { class: "spinner", role: "status", "aria-label": "Loading" }));
  loadPool().then(rows => {
    let matches = rows.filter(p => { const got = partsOf(p); return parts.every(c => got.has(c)); });
    matches = sort === "likes"
      ? matches.sort((a, b) => likesOf(b) - likesOf(a) || (b.created_at > a.created_at ? 1 : -1))
      : matches.sort((a, b) => (b.created_at > a.created_at ? 1 : -1));
    if (!matches.length) {
      results.replaceChildren(empty("No matching workouts yet",
        parts.length > 1 ? "Nobody has shared a workout that trained all of these. Try fewer body parts." : "Nobody has shared a workout for this body part yet."));
      return;
    }
    const list = h("div", { class: "post-list" });
    const count = h("p", { class: "muted small explore-count" },
      `${matches.length} workout${matches.length === 1 ? "" : "s"} trained ${parts.join(" + ")}`);
    const more = h("button", { class: "btn ghost block load-more" }, "Show more");
    let shown = 0;
    const showMore = () => {
      matches.slice(shown, shown + SHOW).forEach(p => list.append(postCard(p)));
      shown = Math.min(matches.length, shown + SHOW);
      more.hidden = shown >= matches.length;
    };
    more.addEventListener("click", showMore);
    results.replaceChildren(count, list, more);
    showMore();
  }).catch(e => results.replaceChildren(h("p", { class: "error-text" }, errMsg(e))));
  return page;
}
